package ni.reddemanos.app;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.util.Log;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Encuentra teléfonos cercanos por Bluetooth LE y abre un canal de bytes con
 * cada uno. No entiende los mensajes: solo entrega tramas completas.
 *
 * <p>Cada teléfono se anuncia con su identificador y el número de su canal
 * L2CAP. De cada pareja se conecta el de identificador menor, para no abrir dos
 * enlaces; si tarda demasiado, lo intenta también el otro.
 *
 * <p>Salvo donde se indica, todo corre en el hilo principal.
 */
@SuppressLint("MissingPermission") // Motor comprueba los permisos antes de llamar a encender().
final class BleMesh {

    interface Oyente {
        void abierto(int enlace, boolean iniciado);
        void recibido(int enlace, byte[] trama);
        void salio(int enlace, int bytes);
        void cerrado(int enlace);
    }

    private static final String TAG = "RedDeManos";
    private static final ParcelUuid SERVICIO = new ParcelUuid(UUID.fromString("7d3a5c10-5e4e-4b1e-9c0a-52644d0001a1"));

    /** Más enlaces a la vez hacen inestable el Bluetooth de muchos teléfonos. */
    private static final int MAX_ENLACES = 6;
    /** Debe superar la trama más grande que arma el motor de la malla. */
    private static final int MAX_TRAMA = 70_000;
    private static final long CONECTAR_MS = 12_000;
    /** Cuánto espera el teléfono de identificador mayor antes de conectarse él. */
    private static final long CEDER_MS = 20_000;
    /** Android degrada una búsqueda de más de 30 minutos: se reinicia antes. */
    private static final long RENOVAR_MS = 20 * 60_000;
    private static final long[] ESPERAS_MS = {1_500, 4_000, 10_000, 30_000};

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Oyente oyente;
    private final BluetoothAdapter adaptador;
    private final String yo;

    private final Map<Integer, Canal> canales = new ConcurrentHashMap<>();
    private final AtomicInteger siguiente = new AtomicInteger(1);
    /** De a uno: Android no atiende bien varias conexiones LE a la vez. */
    private final ExecutorService conectores = Executors.newSingleThreadExecutor();

    private Set<String> vecinos = Collections.emptySet();
    private final Map<String, Vista> vistas = new HashMap<>();
    private String conectando;

    private boolean encendida;
    private boolean cerca = true;
    private BluetoothServerSocket servidor;
    private BluetoothLeAdvertiser anunciador;
    private BluetoothLeScanner buscador;

    /** Lo que se sabe de un teléfono visto al buscar. */
    private static final class Vista {
        final long primera = SystemClock.elapsedRealtime();
        long proximo;
        int fallos;
    }

    BleMesh(Context c, String yo, Oyente oyente) {
        this.yo = yo;
        this.oyente = oyente;
        BluetoothManager m = c.getSystemService(BluetoothManager.class);
        adaptador = m == null ? null : m.getAdapter();
    }

    static boolean bluetoothEncendido(Context c) {
        BluetoothManager m = c.getSystemService(BluetoothManager.class);
        return m != null && m.getAdapter() != null && m.getAdapter().isEnabled();
    }

    int enlaces() { return canales.size(); }

    /* ---------- encender y apagar ---------- */

    void encender() {
        if (encendida || adaptador == null || !adaptador.isEnabled()) return;
        encendida = true;
        escuchar();
        buscar();
        ui.postDelayed(renovar, RENOVAR_MS);
    }

    void apagar() {
        if (!encendida) return;
        encendida = false;
        ui.removeCallbacks(renovar);
        dejarDeBuscar();
        dejarDeAnunciar();
        cerrarServidor();
        for (int id : canales.keySet()) cerrar(id);
        vistas.clear();
        conectando = null;
    }

    /** Apaga para siempre. */
    void desechar() { apagar(); conectores.shutdown(); }

    /** Con la pantalla encendida se busca sin pausa; apagada, se ahorra batería. */
    void enPrimerPlano(boolean si) {
        if (cerca == si) return;
        cerca = si;
        if (encendida) { dejarDeBuscar(); buscar(); }
    }

    /** Teléfonos con los que la malla ya tiene enlace. */
    void vecinos(Set<String> ids) {
        vecinos = ids;
        for (String id : ids) vistas.remove(id);
    }

    private final Runnable renovar = new Runnable() {
        @Override public void run() {
            if (!encendida) return;
            dejarDeBuscar();
            buscar();
            ui.postDelayed(this, RENOVAR_MS);
        }
    };

    /* ---------- recibir conexiones ---------- */

    private void escuchar() {
        if (!encendida) return;
        final BluetoothServerSocket s;
        try {
            // Sin emparejar: la malla cifra y firma por su cuenta.
            s = adaptador.listenUsingInsecureL2capChannel();
        } catch (IOException e) {
            Log.w(TAG, "No se pudo abrir el canal", e);
            ui.postDelayed(this::escuchar, 3_000);
            return;
        }
        servidor = s;
        anunciar(s.getPsm());
        new Thread(() -> {
            try {
                while (true) {
                    BluetoothSocket x = s.accept();
                    ui.post(() -> { if (encendida && canales.size() < MAX_ENLACES) agregar(x, false); else cerrarSocket(x); });
                }
            } catch (IOException e) {
                ui.post(() -> {
                    if (servidor != s) return;
                    // Se cayó sin que lo pidiéramos: se vuelve a abrir.
                    cerrarServidor();
                    dejarDeAnunciar();
                    ui.postDelayed(this::escuchar, 1_000);
                });
            }
        }, "malla-acepta").start();
    }

    private void cerrarServidor() {
        BluetoothServerSocket s = servidor;
        servidor = null;
        if (s != null) try { s.close(); } catch (IOException ignorado) { /* ya estaba cerrado */ }
    }

    /* ---------- anunciarse ---------- */

    private final AdvertiseCallback alAnunciar = new AdvertiseCallback() {
        @Override public void onStartFailure(int error) { Log.w(TAG, "No se pudo anunciar: " + error); }
    };

    private void anunciar(int psm) {
        anunciador = adaptador.getBluetoothLeAdvertiser();
        if (anunciador == null) { Log.w(TAG, "Este teléfono no puede anunciarse; solo se conectará a otros"); return; }
        AdvertiseSettings como = new AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
                .setConnectable(true).setTimeout(0).build();
        byte[] datos = new byte[10];
        for (int i = 0; i < 8; i++) datos[i] = (byte) Integer.parseInt(yo.substring(i * 2, i * 2 + 2), 16);
        datos[8] = (byte) (psm >> 8);
        datos[9] = (byte) psm;
        AdvertiseData aviso = new AdvertiseData.Builder().addServiceUuid(SERVICIO).build();
        AdvertiseData respuesta = new AdvertiseData.Builder().addServiceData(SERVICIO, datos).build();
        try { anunciador.startAdvertising(como, aviso, respuesta, alAnunciar); } catch (RuntimeException e) { Log.w(TAG, "Anuncio", e); }
    }

    private void dejarDeAnunciar() {
        BluetoothLeAdvertiser a = anunciador;
        anunciador = null;
        if (a != null) try { a.stopAdvertising(alAnunciar); } catch (RuntimeException e) { Log.d(TAG, "Anuncio ya detenido"); }
    }

    /* ---------- buscar ---------- */

    private final ScanCallback alVer = new ScanCallback() {
        @Override public void onScanResult(int tipo, ScanResult r) { visto(r); }
        @Override public void onBatchScanResults(List<ScanResult> rs) { for (ScanResult r : rs) visto(r); }
        @Override public void onScanFailed(int error) {
            Log.w(TAG, "Falló la búsqueda: " + error);
            // Android limita cuántas veces se empieza a buscar: se espera antes de insistir.
            if (error != SCAN_FAILED_ALREADY_STARTED) ui.postDelayed(() -> { if (encendida) { dejarDeBuscar(); buscar(); } }, 35_000);
        }
    };

    private void buscar() {
        buscador = adaptador.getBluetoothLeScanner();
        if (buscador == null) return;
        ScanSettings como = new ScanSettings.Builder()
                .setScanMode(cerca ? ScanSettings.SCAN_MODE_LOW_LATENCY : ScanSettings.SCAN_MODE_BALANCED).build();
        List<ScanFilter> solo = Collections.singletonList(new ScanFilter.Builder().setServiceUuid(SERVICIO).build());
        try { buscador.startScan(solo, como, alVer); } catch (RuntimeException e) { Log.w(TAG, "Búsqueda", e); }
    }

    private void dejarDeBuscar() {
        BluetoothLeScanner b = buscador;
        buscador = null;
        if (b != null) try { b.stopScan(alVer); } catch (RuntimeException e) { Log.d(TAG, "Búsqueda ya detenida"); }
    }

    private void visto(ScanResult r) {
        ScanRecord s = r.getScanRecord();
        byte[] d = s == null ? null : s.getServiceData(SERVICIO);
        if (!encendida || d == null || d.length < 10) return;
        StringBuilder b = new StringBuilder(16);
        for (int i = 0; i < 8; i++) b.append(Character.forDigit((d[i] >> 4) & 15, 16)).append(Character.forDigit(d[i] & 15, 16));
        String id = b.toString();
        int psm = ((d[8] & 255) << 8) | (d[9] & 255);
        if (id.equals(yo) || vecinos.contains(id) || conectando != null || canales.size() >= MAX_ENLACES) return;

        if (vistas.size() > 200) vistas.clear();
        Vista v = vistas.computeIfAbsent(id, k -> new Vista());
        long t = SystemClock.elapsedRealtime();
        if (t < v.proximo || (yo.compareTo(id) > 0 && t - v.primera < CEDER_MS)) return;
        conectar(r.getDevice(), id, psm, v);
    }

    /* ---------- conectarse ---------- */

    private void conectar(BluetoothDevice otro, String id, int psm, Vista v) {
        conectando = id;
        conectores.execute(() -> {
            BluetoothSocket s = null;
            Runnable limite = null;
            boolean bien = false;
            try {
                s = otro.createInsecureL2capChannel(psm);
                final BluetoothSocket x = s;
                limite = () -> cerrarSocket(x);
                ui.postDelayed(limite, CONECTAR_MS);
                s.connect();
                bien = true;
            } catch (IOException | RuntimeException e) {
                Log.i(TAG, "No se pudo conectar: " + e.getMessage());
                if (s != null) cerrarSocket(s);
            }
            if (limite != null) ui.removeCallbacks(limite);
            final BluetoothSocket listo = bien ? s : null;
            ui.post(() -> {
                conectando = null;
                long t = SystemClock.elapsedRealtime();
                if (listo == null) { v.proximo = t + ESPERAS_MS[Math.min(v.fallos++, ESPERAS_MS.length - 1)]; return; }
                v.fallos = 0;
                // Mientras se saludan todavía no figura entre los vecinos.
                v.proximo = t + 8_000;
                if (encendida) agregar(listo, true); else cerrarSocket(listo);
            });
        });
    }

    /* ---------- canales ---------- */

    private void agregar(BluetoothSocket s, boolean iniciado) {
        final Canal c;
        try { c = new Canal(siguiente.getAndIncrement(), s); } catch (IOException e) { cerrarSocket(s); return; }
        canales.put(c.id, c);
        Log.i(TAG, "Enlace " + c.id + (iniciado ? " abierto" : " aceptado"));
        oyente.abierto(c.id, iniciado);
        c.empezar();
    }

    /** Se puede llamar desde cualquier hilo. */
    void enviar(int enlace, byte[] trama) {
        Canal c = canales.get(enlace);
        if (c != null && trama.length <= MAX_TRAMA) c.salida.add(trama);
    }

    /** Se puede llamar desde cualquier hilo. */
    void cerrar(int enlace) {
        Canal c = canales.get(enlace);
        if (c != null) c.cerrar();
    }

    private static void cerrarSocket(BluetoothSocket s) {
        try { s.close(); } catch (IOException ignorado) { /* ya estaba cerrado */ }
    }

    /** Un enlace abierto: un hilo lee y otro escribe. Cada trama lleva su largo delante. */
    private final class Canal {
        final int id;
        final BluetoothSocket socket;
        final DataInputStream entrada;
        final OutputStream salidaBt;
        final LinkedBlockingQueue<byte[]> salida = new LinkedBlockingQueue<>();
        final AtomicBoolean cerrado = new AtomicBoolean();
        final Thread lee = new Thread(this::leer, "malla-lee"), escribe = new Thread(this::escribir, "malla-escribe");

        Canal(int id, BluetoothSocket s) throws IOException {
            this.id = id;
            socket = s;
            entrada = new DataInputStream(s.getInputStream());
            salidaBt = s.getOutputStream();
        }

        void empezar() { lee.start(); escribe.start(); }

        private void leer() {
            try {
                while (!cerrado.get()) {
                    int n = entrada.readInt();
                    if (n <= 0 || n > MAX_TRAMA) throw new IOException("Largo no válido: " + n);
                    byte[] b = new byte[n];
                    entrada.readFully(b);
                    oyente.recibido(id, b);
                }
            } catch (IOException e) { if (!cerrado.get()) Log.i(TAG, "Enlace " + id + ": " + e.getMessage()); }
            cerrar();
        }

        private void escribir() {
            try {
                while (!cerrado.get()) {
                    byte[] t = salida.take(), b = new byte[t.length + 4];
                    b[0] = (byte) (t.length >> 24); b[1] = (byte) (t.length >> 16); b[2] = (byte) (t.length >> 8); b[3] = (byte) t.length;
                    System.arraycopy(t, 0, b, 4, t.length);
                    salidaBt.write(b);
                    salidaBt.flush();
                    oyente.salio(id, t.length);
                }
            } catch (IOException e) { if (!cerrado.get()) Log.i(TAG, "Enlace " + id + ": " + e.getMessage()); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            cerrar();
        }

        void cerrar() {
            if (!cerrado.compareAndSet(false, true)) return;
            canales.remove(id);
            cerrarSocket(socket);
            escribe.interrupt();
            Log.i(TAG, "Enlace " + id + " cerrado");
            oyente.cerrado(id);
        }
    }
}
