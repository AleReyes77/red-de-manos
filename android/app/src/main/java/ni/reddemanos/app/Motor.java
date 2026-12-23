package ni.reddemanos.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.MutableContextWrapper;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Une la página (pantallas, códec, malla) con el Bluetooth. Vive mientras viva
 * el proceso, no la pantalla: así el teléfono sigue pasando mensajes de otros
 * aunque la app no esté a la vista.
 */
final class Motor implements BleMesh.Oyente {

    private static final String TAG = "RedDeManos";
    /** Dirección inventada: «.invalid» está reservado y nunca existe en internet. */
    private static final String SITIO = "red-de-manos.invalid";
    private static final int WEBVIEW_MINIMA = 94;

    @SuppressLint("StaticFieldLeak") // Guarda el contexto de la aplicación, no el de una pantalla.
    private static Motor unico;

    private final Context app;
    private final MutableContextWrapper contexto;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Avisos avisos;
    private final StringBuilder porDecir = new StringBuilder();

    private WebView web;
    private MainActivity pantalla;
    /** La escribe el hilo principal; el de la página la lee para enviar. */
    private volatile BleMesh malla;
    private String yo;
    private PermissionRequest camaraPedida;
    private boolean apagadoPorPersona;

    /** Solo desde el hilo principal. */
    static Motor de(Context c) {
        if (unico == null) unico = new Motor(c.getApplicationContext());
        return unico;
    }

    private Motor(Context app) {
        this.app = app;
        contexto = new MutableContextWrapper(app);
        avisos = new Avisos(app);
        IntentFilter f = new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED);
        f.addAction(LocationManager.MODE_CHANGED_ACTION);
        BroadcastReceiver cambios = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                if (malla != null && !BleMesh.bluetoothEncendido(app)) malla.apagar();
                encenderSiSePuede();
            }
        };
        if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(cambios, f, Context.RECEIVER_NOT_EXPORTED);
        else app.registerReceiver(cambios, f);
        if (webViewSirve()) abrirPagina();
        ui.post(this::tic);
    }

    /* ---------- la página ---------- */

    static boolean webViewSirve() {
        PackageInfo p = WebView.getCurrentWebViewPackage();
        try { return p != null && p.versionName != null && Integer.parseInt(p.versionName.split("\\.")[0]) >= WEBVIEW_MINIMA; } catch (NumberFormatException e) { return true; }
    }

    @SuppressLint("SetJavaScriptEnabled") // La página es parte de la app y no carga nada de fuera.
    private void abrirPagina() {
        if ((app.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(contexto);
        web.setBackgroundColor(Color.rgb(0x0b, 0x3b, 0x50));
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        web.setWebViewClient(new Archivos());
        web.setWebChromeClient(new Permisos());
        web.addJavascriptInterface(new Puente(), "Android");
        web.loadUrl("https://" + SITIO + "/app.html");
    }

    /** Sirve los archivos incluidos en la app; todo lo demás no existe. */
    private final class Archivos extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            String ruta = u.getPath();
            if (SITIO.equals(u.getHost()) && ruta != null && ruta.length() > 1 && !ruta.contains("..")) {
                try {
                    WebResourceResponse x = new WebResourceResponse(tipo(ruta), null, app.getAssets().open(ruta.substring(1)));
                    // Los hilos de captura no heredan los límites de la página: se les ponen aquí.
                    x.setResponseHeaders(ruta.endsWith(".html")
                        ? Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff")
                        : Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff", "Content-Security-Policy", "connect-src 'self'"));
                    return x;
                } catch (IOException e) { Log.w(TAG, "No está en la app: " + ruta); }
            }
            return new WebResourceResponse("text/plain", null, 404, "No existe", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !SITIO.equals(r.getUrl().getHost()); }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            Log.w(TAG, "La página se cerró; se abre otra vez");
            soltarMalla();
            synchronized (porDecir) { porDecir.setLength(0); }
            MainActivity a = pantalla;
            if (a != null) soltar(a);
            v.destroy();
            web = null;
            ui.postDelayed(() -> { abrirPagina(); if (a != null && !a.isDestroyed()) adjuntar(a, a.caja()); }, 500);
            return true;
        }
    }

    private static String tipo(String ruta) {
        switch (ruta.substring(ruta.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": case "mjs": return "text/javascript";
            case "css": return "text/css";
            case "svg": return "image/svg+xml";
            case "wasm": return "application/wasm";
            default: return "application/octet-stream";
        }
    }

    private final class Permisos extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest r) {
            // Solo la cámara, y solo para la página propia. El micrófono, nunca.
            if (!SITIO.equals(r.getOrigin().getHost()) || !Arrays.equals(r.getResources(), new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE})) { r.deny(); return; }
            if (tiene(Manifest.permission.CAMERA)) r.grant(r.getResources());
            else if (pantalla == null) r.deny();
            else { camaraPedida = r; pantalla.pedirCamara(); }
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest r) { if (r == camaraPedida) camaraPedida = null; }

        @Override public boolean onConsoleMessage(ConsoleMessage m) {
            if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR || m.messageLevel() == ConsoleMessage.MessageLevel.WARNING) Log.w(TAG, m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
            return true;
        }
    }

    /** Ejecuta una línea en la página. Las que llegan juntas viajan juntas. Desde cualquier hilo. */
    private void decir(String linea) {
        synchronized (porDecir) {
            boolean vacio = porDecir.length() == 0;
            porDecir.append(linea).append(';');
            if (vacio) ui.post(this::vaciar);
        }
    }

    private void vaciar() {
        String x;
        synchronized (porDecir) { x = porDecir.toString(); porDecir.setLength(0); }
        if (web != null && !x.isEmpty()) web.evaluateJavascript("if(self.RDM){" + x + "}", null);
    }

    /** Marca el paso de la malla. La página no puede: Android frena sus relojes al ocultarse. */
    private void tic() {
        // También sin Bluetooth: puede haber enlaces por internet.
        if (yo != null && !apagadoPorPersona) decir("RDM.tic()");
        ui.postDelayed(this::tic, 500);
    }

    /* ---------- pantalla ---------- */

    void adjuntar(MainActivity a, ViewGroup caja) {
        pantalla = a;
        if (web == null) return;
        contexto.setBaseContext(a);
        if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
        caja.addView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    void soltar(MainActivity a) {
        if (pantalla != a) return;
        pantalla = null;
        if (web != null && web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
        contexto.setBaseContext(app);
    }

    void aLaVista(boolean si) {
        if (malla != null) malla.enPrimerPlano(si);
        if (si) { avisos.quitarNotificaciones(); apagadoPorPersona = false; decir("RDM.pausa(false)"); encenderSiSePuede(); }
    }

    /** El botón «atrás»: la página decide; si ya está en el inicio, la app se minimiza. */
    void atras(Runnable siNoHay) {
        if (web == null) { siNoHay.run(); return; }
        web.evaluateJavascript("self.rdmAtras?rdmAtras():false", r -> { if (!"true".equals(r)) siNoHay.run(); });
    }

    void respuestaCamara() {
        PermissionRequest r = camaraPedida;
        camaraPedida = null;
        if (r != null) { if (tiene(Manifest.permission.CAMERA)) r.grant(r.getResources()); else r.deny(); }
    }

    /* ---------- encender la malla ---------- */

    private boolean tiene(String permiso) { return app.checkSelfPermission(permiso) == PackageManager.PERMISSION_GRANTED; }

    static String[] permisosBluetooth() {
        if (Build.VERSION.SDK_INT >= 31) return new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT};
        return new String[]{Manifest.permission.ACCESS_FINE_LOCATION};
    }

    boolean conPermisos() {
        for (String p : permisosBluetooth()) if (!tiene(p)) return false;
        return true;
    }

    /** Android 10 y 11 no dejan buscar por Bluetooth con la ubicación apagada. */
    boolean faltaUbicacion() {
        if (Build.VERSION.SDK_INT >= 31) return false;
        LocationManager l = app.getSystemService(LocationManager.class);
        return l != null && !l.isLocationEnabled();
    }

    void encenderSiSePuede() {
        if (yo == null) return;
        boolean permisos = conPermisos(), radio = BleMesh.bluetoothEncendido(app) && !faltaUbicacion() && !apagadoPorPersona;
        decir("RDM.estado(" + radio + "," + permisos + ")");
        if (!permisos || !radio) return;
        if (malla == null) malla = new BleMesh(app, yo, this);
        malla.encender();
        try { app.startForegroundService(new Intent(app, MallaService.class)); } catch (IllegalStateException e) { Log.w(TAG, "El servicio arrancará al abrir la app", e); }
    }

    private void soltarMalla() {
        BleMesh m = malla;
        malla = null;
        if (m != null) m.desechar();
    }

    /** La persona tocó «Apagar» en la notificación. */
    void apagar() {
        apagadoPorPersona = true;
        if (malla != null) malla.apagar();
        decir("RDM.pausa(true);RDM.estado(false,true)");
    }

    int enlaces() { return malla == null ? 0 : malla.enlaces(); }

    /* ---------- de Bluetooth a la página (cualquier hilo) ---------- */

    @Override public void abierto(int e, boolean iniciado) { decir("RDM.abierto(" + e + "," + iniciado + ")"); }
    @Override public void recibido(int e, byte[] t) { decir("RDM.recibido(" + e + ",'" + Base64.encodeToString(t, Base64.NO_WRAP) + "')"); }
    @Override public void salio(int e, int n) { decir("RDM.salio(" + e + "," + n + ")"); }
    @Override public void cerrado(int e) { decir("RDM.cerrado(" + e + ")"); }

    /* ---------- de la página a Android (hilo propio de la vista web) ---------- */

    private final class Puente {
        @JavascriptInterface public void iniciar(String id) {
            if (!id.matches("[0-9a-f]{16}")) return;
            ui.post(() -> {
                // Una página recién abierta no conoce los enlaces de la anterior.
                soltarMalla();
                yo = id;
                encenderSiSePuede();
            });
        }

        @JavascriptInterface public void enviar(int enlace, String datos) {
            BleMesh m = malla;
            if (m != null) m.enviar(enlace, Base64.decode(datos, Base64.NO_WRAP));
        }

        @JavascriptInterface public void cerrar(int enlace) { ui.post(() -> { if (malla != null) malla.cerrar(enlace); }); }

        @JavascriptInterface public void vecinos(String ids) {
            Set<String> s = new HashSet<>();
            for (String x : ids.split(",")) if (!x.isEmpty()) s.add(x);
            ui.post(() -> { if (malla != null) malla.vecinos(s); MallaService.contar(app, s.size()); });
        }

        /** Milisegundos desde que se encendió el teléfono, contando el tiempo dormido. */
        @JavascriptInterface public double reloj() { return SystemClock.elapsedRealtime(); }

        @JavascriptInterface public void avisar(String tipo, boolean oculta) { ui.post(() -> avisos.avisar(tipo, oculta)); }

        @JavascriptInterface public void despierta(boolean si) { ui.post(() -> { if (web != null) web.setKeepScreenOn(si); }); }

        @JavascriptInterface public void pedir() { ui.post(() -> { if (pantalla != null) pantalla.pedirBluetooth(); }); }
    }

    /** Permisos que conviene pedir junto con el Bluetooth. */
    static String[] permisosParaPedir() {
        List<String> r = new ArrayList<>(Arrays.asList(permisosBluetooth()));
        if (Build.VERSION.SDK_INT < 31) r.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (Build.VERSION.SDK_INT >= 33) r.add(Manifest.permission.POST_NOTIFICATIONS);
        return r.toArray(new String[0]);
    }
}
