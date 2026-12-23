package ni.reddemanos.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;

/** La pantalla. Muestra la página del {@link Motor} y pide los permisos que solo una pantalla puede pedir. */
public final class MainActivity extends Activity {

    private static final int BLUETOOTH = 1, CAMARA = 2;

    private FrameLayout caja;
    private Motor motor;

    @Override protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        caja = new FrameLayout(this);
        caja.setBackgroundResource(R.color.telon_hondo);
        // Deja libres las barras del sistema, la muesca de la cámara y el teclado.
        caja.setOnApplyWindowInsetsListener((v, i) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets x = i.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(x.left, x.top, x.right, x.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(), i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom());
            return i.consumeSystemWindowInsets();
        });
        setContentView(caja);

        if (!Motor.webViewSirve()) {
            TextView t = new TextView(this);
            t.setText(R.string.webview_viejo);
            t.setTextSize(20);
            t.setGravity(Gravity.CENTER);
            t.setPadding(60, 60, 60, 60);
            caja.addView(t);
            return;
        }
        motor = Motor.de(this);
        motor.adjuntar(this, caja);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::atras);
    }

    FrameLayout caja() { return caja; }

    private void atras() {
        if (motor == null) finish();
        else motor.atras(() -> moveTaskToBack(true));
    }

    /** Android 10 a 12; los demás usan el aviso registrado en onCreate. */
    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { atras(); }

    @Override protected void onStart() { super.onStart(); if (motor != null) motor.aLaVista(true); }
    @Override protected void onStop() { if (motor != null) motor.aLaVista(false); super.onStop(); }
    @Override protected void onDestroy() { if (motor != null) motor.soltar(this); super.onDestroy(); }

    /* ---------- permisos ---------- */

    void pedirCamara() { requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMARA); }

    /** Da el siguiente paso que falte: permisos, Bluetooth o ubicación (Android 10 y 11). */
    void pedirBluetooth() {
        if (!motor.conPermisos()) requestPermissions(Motor.permisosParaPedir(), BLUETOOTH);
        else if (!BleMesh.bluetoothEncendido(this)) abrir(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE));
        else if (motor.faltaUbicacion()) abrir(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
        else motor.aLaVista(true);
    }

    private void abrir(Intent i) {
        try { startActivity(i); } catch (ActivityNotFoundException | SecurityException e) { Log.w("RedDeManos", "No se pudo abrir", e); }
    }

    @Override public void onRequestPermissionsResult(int codigo, String[] permisos, int[] respuestas) {
        super.onRequestPermissionsResult(codigo, permisos, respuestas);
        if (motor == null || permisos.length == 0) return;
        if (codigo == CAMARA) { motor.respuestaCamara(); return; }
        motor.encenderSiSePuede();
        if (motor.conPermisos()) { if (!BleMesh.bluetoothEncendido(this) || motor.faltaUbicacion()) pedirBluetooth(); return; }
        // Android deja de preguntar tras dos negativas: queda abrir los ajustes de la app.
        for (String p : Motor.permisosBluetooth()) if (shouldShowRequestPermissionRationale(p)) return;
        abrir(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
    }
}
