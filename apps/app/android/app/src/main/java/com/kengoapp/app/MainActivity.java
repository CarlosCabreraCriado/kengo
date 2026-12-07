package com.kengoapp.app;

import android.annotation.TargetApi;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.WebViewListener;
import io.sentry.Sentry;
import io.sentry.SentryLevel;
import java.util.ArrayDeque;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Capacitor rechaza por defecto la pantalla completa de <video>
        // (su onShowCustomView llama a onCustomViewHidden al instante), así que
        // video.requestFullscreen() no hace nada. Extendemos su ChromeClient
        // para conservar permisos, file chooser y consola.
        bridge.getWebView().setWebChromeClient(new FullscreenChromeClient(bridge));
        bridge.addWebViewListener(new RenderProcessGoneListener());

        // Demasiadas caídas seguidas: en vez de volver a cargar la app,
        // mostramos la página de rescate con instrucciones.
        if (getIntent() != null && getIntent().getBooleanExtra(EXTRA_PANTALLA_CAIDAS, false)) {
            getIntent().removeExtra(EXTRA_PANTALLA_CAIDAS);
            bridge.getWebView().loadUrl(bridge.getLocalUrl() + "/webview-antigua.html?motivo=caidas");
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        provocarCaidaSiDebug(intent);
    }

    /**
     * Solo en builds debug: tira el proceso de la WebView para probar
     * RenderProcessGoneListener.
     *   adb shell am start -n com.kengoapp.app/.MainActivity --ez kengo.debug.crashWebView true
     */
    private void provocarCaidaSiDebug(Intent intent) {
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (!debuggable || bridge == null || intent == null || !intent.getBooleanExtra(EXTRA_DEBUG_CRASH, false)) return;
        intent.removeExtra(EXTRA_DEBUG_CRASH);
        Log.w(TAG, "Debug: provocando la caída de la WebView (chrome://crash)");
        bridge.getWebView().loadUrl("chrome://crash");
    }

    private static final String TAG = "KengoWebView";
    private static final String EXTRA_DEBUG_CRASH = "kengo.debug.crashWebView";
    private static final String EXTRA_PANTALLA_CAIDAS = "kengo.pantallaCaidas";
    private static final long VENTANA_CAIDAS_MS = 60_000;
    private static final int MAX_CAIDAS_EN_VENTANA = 2;

    // Estático: sobrevive a recreate() dentro del mismo proceso.
    private static final ArrayDeque<Long> caidasRecientes = new ArrayDeque<>();

    /**
     * Si el proceso de renderizado de la WebView muere (falta de memoria,
     * muy habitual en Huawei, o un fallo de Chromium) y nadie lo gestiona,
     * BridgeWebViewClient devuelve false y Android MATA LA APP entera. Aquí
     * lo gestionamos: se recrea la actividad (WebView nueva; la sesión vive
     * en Preferences/localStorage, así que no se pierde) y devolvemos true.
     * Si se cae más de MAX_CAIDAS_EN_VENTANA veces en VENTANA_CAIDAS_MS,
     * mostramos la página de rescate para no entrar en bucle.
     */
    private class RenderProcessGoneListener extends WebViewListener {

        // Android solo invoca este callback en API 26+ (RenderProcessGoneDetail).
        @Override
        @TargetApi(Build.VERSION_CODES.O)
        public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
            // Todas las WebViews del proceso comparten renderer, así que cada
            // una viva recibe este aviso. Solo la WebView actual de una
            // actividad viva cuenta como caída; el resto solo se limpia.
            if (isFinishing() || isDestroyed() || webView != bridge.getWebView()) {
                desmontar(webView);
                return true;
            }

            boolean didCrash = detail.didCrash();
            int prioridad = detail.rendererPriorityAtExit();
            Log.w(TAG, "Render process gone. didCrash=" + didCrash + " rendererPriorityAtExit=" + prioridad);
            // didCrash=false es que Android mató el renderer por memoria; true,
            // que Chromium falló. Sin DSN configurado, Sentry es un no-op.
            Sentry.captureMessage("WebView render process gone", SentryLevel.WARNING, scope -> {
                scope.setTag("webview.didCrash", String.valueOf(didCrash));
                scope.setTag("webview.rendererPriorityAtExit", String.valueOf(prioridad));
            });

            long ahora = SystemClock.elapsedRealtime();
            while (!caidasRecientes.isEmpty() && ahora - caidasRecientes.peekFirst() > VENTANA_CAIDAS_MS) {
                caidasRecientes.pollFirst();
            }
            caidasRecientes.addLast(ahora);
            boolean enBucle = caidasRecientes.size() > MAX_CAIDAS_EN_VENTANA;

            desmontar(webView);

            if (enBucle) {
                caidasRecientes.clear();
                getIntent().putExtra(EXTRA_PANTALLA_CAIDAS, true);
            }
            recreate();
            return true;
        }

        /**
         * Una WebView cuyo renderer ha muerto no se puede volver a usar: se saca
         * de la jerarquía y se destruye ya. Si no, tras recreate() seguía viva
         * (fuga de memoria) y en la siguiente caída llegaba un aviso más por
         * cada WebView antigua. destroy() es idempotente, así que no choca con
         * el de Capacitor al desmontar la actividad.
         */
        private void desmontar(WebView webView) {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) {
                parent.removeView(webView);
            }
            webView.destroy();
        }
    }

    private class FullscreenChromeClient extends BridgeWebChromeClient {

        private View customView;
        private CustomViewCallback customViewCallback;

        FullscreenChromeClient(Bridge bridge) {
            super(bridge);
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (customView != null) {
                callback.onCustomViewHidden();
                return;
            }
            customView = view;
            customViewCallback = callback;

            view.setBackgroundColor(Color.BLACK);
            ViewGroup decor = (ViewGroup) getWindow().getDecorView();
            decor.addView(
                view,
                new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            );
            bridge.getWebView().setVisibility(View.INVISIBLE);

            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), decor);
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }

        @Override
        public void onHideCustomView() {
            if (customView == null) return;

            ViewGroup decor = (ViewGroup) getWindow().getDecorView();
            decor.removeView(customView);
            WebView webView = bridge.getWebView();
            webView.setVisibility(View.VISIBLE);
            WindowCompat.getInsetsController(getWindow(), decor).show(WindowInsetsCompat.Type.systemBars());

            CustomViewCallback callback = customViewCallback;
            customView = null;
            customViewCallback = null;
            callback.onCustomViewHidden();
        }
    }
}
