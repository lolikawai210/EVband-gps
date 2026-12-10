package com.motoband.gps;

import android.graphics.Color;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

/** Android system bars and back button, wired to the web UI in src/main.js. */
class EdgeToEdgeShell {

    private volatile String insetsJson = "{\"top\":0,\"bottom\":0}";

    static void attach(BridgeActivity activity, WebView webView) {
        EdgeToEdgeShell shell = new EdgeToEdgeShell();
        shell.drawBehindSystemBars(activity, webView);
        handleBack(activity, webView);
    }

    private void drawBehindSystemBars(BridgeActivity activity, WebView webView) {
        Window window = activity.getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        // The app UI is light whatever the system theme is
        WindowCompat.getInsetsController(window, window.getDecorView()).setAppearanceLightStatusBars(true);

        webView.addJavascriptInterface(this, "EVShell");
        ViewCompat.setOnApplyWindowInsetsListener(webView, (view, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            int keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
            if (lp.bottomMargin != keyboard) {
                lp.bottomMargin = keyboard;
                view.setLayoutParams(lp);
            }
            float density = view.getResources().getDisplayMetrics().density;
            int bottom = keyboard > 0 ? 0 : Math.round(bars.bottom / density);
            insetsJson = "{\"top\":" + Math.round(bars.top / density) + ",\"bottom\":" + bottom + "}";
            webView.evaluateJavascript("window.__evInsets && window.__evInsets(" + insetsJson + ")", null);
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .build();
        });
        ViewCompat.requestApplyInsets(webView);
    }

    /** Back closes the top page; on the home screen it minimises instead of ending the ride. */
    private static void handleBack(BridgeActivity activity, WebView webView) {
        activity.getOnBackPressedDispatcher().addCallback(activity, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                webView.evaluateJavascript("!!(window.__evBack && window.__evBack())", handled -> {
                    if (!"true".equals(handled)) activity.moveTaskToBack(true);
                });
            }
        });
    }

    @JavascriptInterface
    public String getInsets() {
        return insetsJson;
    }
}
