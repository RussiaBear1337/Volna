package com.volna.music;

import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Bundle;

import androidx.activity.BackEventCompat;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends BridgeActivity {
    private static final String TORRSERVE = "ru.yourok.torrserve";
    private boolean triedStart;

    @Override
    public void onCreate(Bundle state) {
        registerPlugin(VolnaAudio.class);
        registerPlugin(VolnaTransfers.class);
        registerPlugin(VolnaDevice.class);
        registerPlugin(VolnaCast.class);
        if ("full".equals(BuildConfig.FLAVOR)) {
            try {
                registerPlugin(Class.forName("com.volna.music.Lossless").asSubclass(Plugin.class));
            } catch (ClassNotFoundException e) {
                throw new IllegalStateException(e);
            }
        }
        super.onCreate(state);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            android.view.Display display = getDisplay();
            if (display != null) {
                android.view.Display.Mode current = display.getMode();
                float rate = 0;
                for (android.view.Display.Mode mode : display.getSupportedModes()) {
                    if (mode.getPhysicalWidth() == current.getPhysicalWidth()
                            && mode.getPhysicalHeight() == current.getPhysicalHeight()
                            && mode.getRefreshRate() <= 121)
                        rate = Math.max(rate, mode.getRefreshRate());
                }
                if (rate > 60.5f) {
                    android.view.WindowManager.LayoutParams params = getWindow().getAttributes();
                    params.preferredRefreshRate = rate;
                    getWindow().setAttributes(params);
                }
            }
        }
        if (android.os.Build.VERSION.SDK_INT >= 29)
            getWindow().setNavigationBarContrastEnforced(false);
        getOnBackPressedDispatcher()
                .addCallback(
                        this,
                        new OnBackPressedCallback(true) {
                            private void emit(String action, float progress, int edge) {
                                if (bridge == null) return;
                                bridge.getWebView()
                                        .evaluateJavascript(
                                                "window.dispatchEvent(new"
                                                    + " CustomEvent('volnaBack',{detail:{action:'"
                                                        + action
                                                        + "',progress:"
                                                        + progress
                                                        + ",edge:"
                                                        + edge
                                                        + "}}))",
                                                null);
                            }

                            @Override
                            public void handleOnBackStarted(@NonNull BackEventCompat event) {
                                emit("start", event.getProgress(), event.getSwipeEdge());
                            }

                            @Override
                            public void handleOnBackProgressed(@NonNull BackEventCompat event) {
                                emit("progress", event.getProgress(), event.getSwipeEdge());
                            }

                            @Override
                            public void handleOnBackCancelled() {
                                emit("cancel", 0, 0);
                            }

                            @Override
                            public void handleOnBackPressed() {
                                emit("commit", 1, 0);
                            }
                        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.getBooleanExtra("downloads", false) && bridge != null)
            bridge.getWebView()
                    .evaluateJavascript("window.dispatchEvent(new Event('volnaDownloads'))", null);
    }

    // Called once after the WebView restores its settings, only for local, non-demo playback.
    void ensureLocalServer() {
        if (triedStart) return;
        triedStart = true;
        new Thread(
                        () -> {
                            HttpURLConnection probe = null;
                            try {
                                probe =
                                        (HttpURLConnection)
                                                new URL("http://127.0.0.1:8090/echo")
                                                        .openConnection();
                                probe.setConnectTimeout(750);
                                probe.setReadTimeout(1000);
                                if (probe.getResponseCode() > 0) return;
                            } catch (Exception ignored) {
                                // No local HTTP listener.
                            } finally {
                                if (probe != null) probe.disconnect();
                            }
                            runOnUiThread(this::launchTorrServe);
                        },
                        "Volna-server-check")
                .start();
    }

    @SuppressWarnings("deprecation")
    private void launchTorrServe() {
        if (isFinishing()
                || isDestroyed()
                || !getLifecycle()
                        .getCurrentState()
                        .isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return;
        try {
            ServiceInfo[] services =
                    getPackageManager()
                            .getPackageInfo(
                                    TORRSERVE, android.content.pm.PackageManager.GET_SERVICES)
                            .services;
            if (services != null)
                for (ServiceInfo service : services) {
                    if (service.name.equals(TORRSERVE + ".server.local.TorrService")
                            && service.enabled
                            && service.exported
                            && service.permission == null) {
                        ContextCompat.startForegroundService(
                                this, new Intent().setClassName(TORRSERVE, service.name));
                        return;
                    }
                }
            // Current TorrServe exposes only its launcher. Ask Android to bring Volna back on top.
            Intent launch = getPackageManager().getLaunchIntentForPackage(TORRSERVE);
            if (launch == null) return;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
            Intent back =
                    new Intent(this, MainActivity.class)
                            .addFlags(
                                    Intent.FLAG_ACTIVITY_NEW_TASK
                                            | Intent.FLAG_ACTIVITY_SINGLE_TOP
                                            | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                                            | Intent.FLAG_ACTIVITY_NO_ANIMATION);
            startActivities(new Intent[] {launch, back});
        } catch (Exception ignored) {
            // TorrServe is optional. Its absence must not prevent browsing or offline playback.
        }
    }
}
