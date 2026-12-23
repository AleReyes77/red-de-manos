package ni.reddemanos.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

/**
 * Mantiene la malla encendida con la pantalla apagada, para que este teléfono
 * siga llevando mensajes de otras personas. Android exige una notificación
 * visible, que además permite apagarla.
 */
public final class MallaService extends Service {

    private static final int NOTA = 1;
    private static final String APAGAR = "apagar";
    /** Por si el proceso falla sin soltarlo; mientras haya enlaces se renueva. */
    private static final long VIGILIA_MS = 10 * 60_000;

    private static MallaService actual;
    private static int cerca;

    private PowerManager.WakeLock vigilia;

    @Override public void onCreate() {
        super.onCreate();
        actual = this;
        Avisos.crearCanales(this);
        vigilia = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RedDeManos:malla");
        vigilia.setReferenceCounted(false);
    }

    @Override public int onStartCommand(Intent i, int banderas, int id) {
        try {
            int tipo = Build.VERSION.SDK_INT >= 31 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE : ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
            startForeground(NOTA, nota(this), tipo);
        } catch (RuntimeException e) {
            // Android puede negarlo si reinicia el servicio con la app oculta.
            Log.w("RedDeManos", "Sin permiso para seguir en segundo plano", e);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (i != null && APAGAR.equals(i.getAction())) {
            Motor.de(this).apagar();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        // Si Android cerró el proceso y lo vuelve a abrir, esto levanta la malla sin pantalla.
        Motor.de(this);
        return START_STICKY;
    }

    @Override public void onDestroy() {
        if (vigilia.isHeld()) vigilia.release();
        actual = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent i) { return null; }

    /** Actualiza cuántos teléfonos hay cerca. Con alguien conectado, el procesador no se duerme. */
    static void contar(Context c, int n) {
        cerca = n;
        MallaService s = actual;
        if (s == null) return;
        s.getSystemService(NotificationManager.class).notify(NOTA, nota(c));
        s.ui.removeCallbacks(s.renovar);
        s.renovar.run();
    }

    private final android.os.Handler ui = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable renovar = new Runnable() {
        @Override public void run() {
            if (cerca > 0 && actual != null) { vigilia.acquire(VIGILIA_MS); ui.postDelayed(this, VIGILIA_MS / 2); }
            else if (vigilia.isHeld()) vigilia.release();
        }
    };

    private static Notification nota(Context c) {
        PendingIntent apagar = PendingIntent.getService(c, 1, new Intent(c, MallaService.class).setAction(APAGAR), PendingIntent.FLAG_IMMUTABLE);
        String texto = cerca == 0 ? c.getString(R.string.malla_buscando) : c.getResources().getQuantityString(R.plurals.malla_cerca, cerca, cerca);
        return new Notification.Builder(c, Avisos.CANAL_MALLA)
                .setSmallIcon(R.drawable.ic_mano).setContentTitle(texto).setColor(c.getColor(R.color.telon))
                .setOngoing(true).setShowWhen(false).setContentIntent(Avisos.abrir(c))
                .addAction(new Notification.Action.Builder(Icon.createWithResource(c, R.drawable.ic_mano), c.getString(R.string.apagar), apagar).build())
                .build();
    }
}
