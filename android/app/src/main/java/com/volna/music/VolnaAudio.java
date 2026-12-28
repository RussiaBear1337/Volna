package com.volna.music;

import android.content.Intent;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "VolnaAudio")
public class VolnaAudio extends Plugin {
    private final ExecutorService readers = Executors.newFixedThreadPool(3);

    @PluginMethod public void tap(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            call.resolve();
        });
    }

    @PluginMethod public void loadQueue(PluginCall call) {
        JSObject album = call.getObject("album");
        int index = call.getInt("index", 0);
        if (album == null || album.optJSONArray("tracks") == null ||
                index < 0 || index >= album.optJSONArray("tracks").length()) {
            call.reject("Некорректная очередь");
            return;
        }
        // Keep artwork and long playlists out of the system Binder transaction.
        AudioService.pending = call.getData();
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AudioService.class).setAction("load"));
            call.resolve();
        } catch (Exception e) {
            AudioService.pending = null;
            call.reject("Не удалось запустить фоновый плеер", e);
        }
    }

    @PluginMethod public void command(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            AudioService service = AudioService.active;
            if (service != null) service.command(call.getString("action", ""), call.getDouble("value", 0d));
            call.resolve();
        });
    }

    @PluginMethod public void status(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            AudioService service = AudioService.active;
            call.resolve(service == null ? new JSObject() : service.status(call.getString("token", "")));
        });
    }

    static byte[] readRange(String url, long offset, int size) throws IOException {
        if (!url.startsWith("http://") && !url.startsWith("https://")) throw new IOException("Invalid URL");
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestProperty("Range", "bytes=" + offset + "-" + (offset+size-1));
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(12000);
        try (InputStream input = conn.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            if (offset > 0 && conn.getResponseCode() != 206) throw new IOException("Missing range");
            byte[] buf = new byte[8192];
            while (out.size() < size) {
                int n = input.read(buf, 0, Math.min(buf.length, size - out.size()));
                if (n < 0) break;
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        } finally { conn.disconnect(); }
    }

    @PluginMethod public void read(PluginCall call) {
        readers.execute(() -> {
            try {
                byte[] data = readRange(call.getString("url", ""), call.getData().optLong("offset"), 65536);
                call.resolve(new JSObject().put("base64", Base64.encodeToString(data, Base64.NO_WRAP)));
            } catch (IOException e) { call.reject("Не удалось получить заголовок трека"); }
        });
    }

    @Override protected void handleOnDestroy() { readers.shutdownNow(); }
}
