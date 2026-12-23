package ni.reddemanos.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioAttributes;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;

/** Avisos para quien no oye: vibración, linterna y notificación. Nunca sonido solo. */
final class Avisos {

    static final String CANAL_MALLA = "malla";
    private static final String CANAL_ALERTAS = "alertas";
    private static final int NOTA_ALERTA = 2;

    private static final long[] EMERGENCIA = {0, 700, 250, 700, 250, 700, 250, 700, 250, 700};
    private static final long[] MENSAJE = {0, 250, 150, 250};
    private static final long[] LLAMADA = {0, 900, 600};
    /** Un destello por segundo: llama la atención sin riesgo para quien tiene epilepsia. */
    private static final long DESTELLO_MS = 500;

    private final Context c;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Vibrator vibrador;
    private final CameraManager camaras;
    private int destellos;
    private boolean luz;

    Avisos(Context c) {
        this.c = c;
        vibrador = c.getSystemService(Vibrator.class);
        camaras = c.getSystemService(CameraManager.class);
        crearCanales(c);
    }

    static void crearCanales(Context c) {
        NotificationManager n = c.getSystemService(NotificationManager.class);
        n.createNotificationChannel(new NotificationChannel(CANAL_MALLA, c.getString(R.string.canal_malla), NotificationManager.IMPORTANCE_LOW));
        NotificationChannel a = new NotificationChannel(CANAL_ALERTAS, c.getString(R.string.canal_alertas), NotificationManager.IMPORTANCE_HIGH);
        // La vibración la maneja esta clase, para que sea distinta en cada caso.
        a.enableVibration(false);
        a.enableLights(true);
        n.createNotificationChannel(a);
    }

    /** @param tipo emergencia, mensaje, llamada, o vacío para detener lo que esté en curso */
    void avisar(String tipo, boolean oculta) {
        parar();
        switch (tipo) {
            case "emergencia": vibrar(EMERGENCIA, -1); destellar(6); break;
            case "mensaje": vibrar(MENSAJE, -1); break;
            case "llamada": vibrar(LLAMADA, 1); destellar(45); break;
            default: quitarNotificaciones(); return;
        }
        if (oculta) notificar(tipo);
    }

    private void vibrar(long[] patron, int repetir) {
        if (vibrador == null || !vibrador.hasVibrator()) return;
        // Como una alarma: también vibra con la app oculta o el teléfono en silencio.
        AudioAttributes uso = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build();
        vibrador.vibrate(VibrationEffect.createWaveform(patron, repetir), uso);
    }

    private void parar() {
        if (vibrador != null) vibrador.cancel();
        ui.removeCallbacks(destello);
        destellos = 0;
        if (luz) linterna(false);
    }

    private void destellar(int veces) { destellos = veces * 2; ui.post(destello); }

    private final Runnable destello = new Runnable() {
        @Override public void run() {
            if (destellos-- <= 0) { if (luz) linterna(false); return; }
            linterna(!luz);
            ui.postDelayed(this, DESTELLO_MS);
        }
    };

    private void linterna(boolean si) {
        luz = si;
        try {
            for (String id : camaras.getCameraIdList()) {
                CameraCharacteristics k = camaras.getCameraCharacteristics(id);
                Integer lado = k.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(k.get(CameraCharacteristics.FLASH_INFO_AVAILABLE)) && lado != null && lado == CameraCharacteristics.LENS_FACING_BACK) { camaras.setTorchMode(id, si); return; }
            }
        } catch (CameraAccessException | RuntimeException e) {
            // La cámara está en uso o no hay linterna: quedan la vibración y la pantalla.
            Log.d("RedDeManos", "Sin linterna: " + e.getMessage());
            destellos = 0;
            luz = false;
        }
    }

    private void notificar(String tipo) {
        int texto = tipo.equals("emergencia") ? R.string.aviso_emergencia : tipo.equals("llamada") ? R.string.aviso_llamada : R.string.aviso_mensaje;
        Notification.Builder n = new Notification.Builder(c, CANAL_ALERTAS)
                .setSmallIcon(R.drawable.ic_mano).setContentTitle(c.getString(texto))
                .setColor(c.getColor(tipo.equals("emergencia") ? R.color.alerta : R.color.telon))
                .setCategory(tipo.equals("llamada") ? Notification.CATEGORY_CALL : tipo.equals("emergencia") ? Notification.CATEGORY_ALARM : Notification.CATEGORY_MESSAGE)
                .setVisibility(Notification.VISIBILITY_PUBLIC).setAutoCancel(true).setContentIntent(abrir(c));
        c.getSystemService(NotificationManager.class).notify(NOTA_ALERTA, n.build());
    }

    void quitarNotificaciones() { c.getSystemService(NotificationManager.class).cancel(NOTA_ALERTA); }

    static PendingIntent abrir(Context c) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
