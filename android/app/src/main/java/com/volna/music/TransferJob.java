package com.volna.music;

import android.content.Context;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;

import com.getcapacitor.JSObject;

import org.json.*;

import java.io.*;
import java.net.*;
import java.util.concurrent.CancellationException;

/** One sequential batch. The worker owns file I/O, the UI only reads snapshots. */
final class TransferJob {
    static final int BUFFER_BYTES = 4 * 1024 * 1024;
    final String id, title;
    final boolean mkv;
    final JSONArray tracks;
    private final JSONArray saved = new JSONArray();
    private volatile boolean cancelled;
    private volatile Runnable interrupt;
    private String phase = "waiting", name = "", message = "";
    private int index;
    private long size, received, lastRead, speed;
    private double fraction;
    private long stepStarted;
    private long fetchMs, encodeMs;

    TransferJob(JSONObject args) throws IOException {
        id = args.optString("id", "");
        title = args.optString("title", "Volna");
        mkv = args.optBoolean("mkv");
        tracks = args.optJSONArray("tracks");
        if (!id.matches("[\\w-]{1,80}") || tracks == null || tracks.length() == 0)
            throw new IOException("Нет файлов для загрузки");
        if (mkv && !"full".equals(BuildConfig.FLAVOR))
            throw new IOException("Для MKV нужна Volna Full");
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject row = tracks.optJSONObject(i);
            if (row == null || row.optLong("bytes") <= 0)
                throw new IOException("Нет размера исходного трека");
            if (!mkv || row.optString("local", "").isEmpty()) stream(row);
        }
    }

    private static URL stream(JSONObject item) throws IOException {
        URL url = new URL(item.optString("url"));
        if (!url.getProtocol().matches("https?")
                || url.getUserInfo() != null
                || !url.getPath().contains("/stream/")
                || url.getQuery() == null
                || !url.getQuery().matches("(?s)(?:.*&)?index=[1-9][0-9]*(?:&.*)?"))
            throw new IOException("Ожидается ссылка TorrServe с индексом трека");
        return url;
    }

    synchronized JSObject snapshot() {
        JSObject out = new JSObject();
        out.put("id", id);
        out.put("title", title);
        out.put("name", name);
        out.put("mkv", mkv);
        out.put("phase", phase);
        out.put("index", index);
        out.put("count", tracks.length());
        out.put("bytes", received);
        out.put("size", size);
        out.put("speed", SystemClock.elapsedRealtime() - lastRead > 1800 ? 0 : speed);
        out.put(
                "percent",
                phase.equals("done")
                        ? 100
                        : Math.min(
                                99.9,
                                Math.floor((index + fraction) * 1000 / tracks.length()) / 10));
        out.put("partPercent", Math.floor(fraction * 1000) / 10);
        JSONArray copy = new JSONArray();
        for (int i = 0; i < saved.length(); i++) copy.put(saved.optString(i));
        out.put("saved", copy);
        out.put("message", message);
        out.put("fetchMs", fetchMs);
        out.put("encodeMs", encodeMs);
        return out;
    }

    synchronized void finish(String state, String error) {
        phase = state;
        speed = 0;
        message = error;
        if (state.equals("done")) fraction = 1;
    }

    synchronized void cancel() {
        if (cancelled) return;
        cancelled = true;
        Runnable action = interrupt;
        if (action != null) new Thread(action, "Volna-cancel").start();
    }

    void check() {
        if (cancelled) throw new CancellationException();
    }

    boolean isCancelled() {
        return cancelled;
    }

    void onCancel(Runnable action) {
        interrupt = action;
    }

    synchronized void encoding(double portion) {
        if (!phase.equals("encode")) return;
        fraction = Math.max(fraction, .85 + .14 * Math.max(0, Math.min(1, portion)));
    }

    private synchronized void startTrack(int position, JSONObject row) {
        index = position;
        name = row.optString("name", title);
        phase = mkv && !row.optString("local", "").isEmpty() ? "local" : "preload";
        received = speed = 0;
        size = row.optLong("bytes");
        fraction = 0;
        stepStarted = SystemClock.elapsedRealtime();
    }

    private synchronized void ready() {
        fetchMs += SystemClock.elapsedRealtime() - stepStarted;
        stepStarted = SystemClock.elapsedRealtime();
        phase = mkv ? "encode" : "saving";
        speed = 0;
        fraction = mkv ? .85 : .98;
    }

    void execute(Context context, Runnable checkpoint) throws Exception {
        byte[] buffer = new byte[BUFFER_BYTES];
        for (int i = 0; i < tracks.length(); i++) {
            check();
            JSONObject row = tracks.getJSONObject(i);
            startTrack(i, row);
            File input = File.createTempFile("volna-", ".part", context.getCacheDir());
            try {
                fetch(context, row, input, buffer);
                check();
                ready();
                String fileName = row.optString("title", name);
                Uri uri =
                        mkv
                                ? MkvExport.write(context, input, fileName, this)
                                : MusicStore.publish(
                                        context,
                                        input.getName(),
                                        fileName,
                                        row.getString("file"),
                                        size,
                                        this::check);
                synchronized (this) {
                    if (mkv) encodeMs += SystemClock.elapsedRealtime() - stepStarted;
                    saved.put(uri.toString());
                    fraction = 1;
                }
            } finally {
                interrupt = null;
                input.delete();
            }
            checkpoint.run();
        }
    }

    static URL preloadUrl(URL source) throws IOException {
        String raw = source.toExternalForm();
        return new URL(
                raw.substring(0, raw.indexOf('?') + 1)
                        + source.getQuery()
                                .replaceAll("(^|&)play(?:=[^&]*)?(?=&|$)", "")
                                .replaceFirst("^&", "")
                        + "&preload&stat");
    }

    private void preload(URL source) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) preloadUrl(source).openConnection();
        conn.setConnectTimeout(1100);
        conn.setReadTimeout(800);
        conn.setInstanceFollowRedirects(false);
        interrupt = conn::disconnect;
        try {
            check();
            conn.getResponseCode();
        } catch (IOException ignored) {
            // A missing preload endpoint must not block a working stream.
        } finally {
            interrupt = null;
            conn.disconnect();
        }
    }

    private void fetch(Context context, JSONObject row, File input, byte[] buffer)
            throws IOException {
        String local = row.optString("local", "");
        if (mkv && !local.isEmpty()) {
            try (InputStream in =
                    new ParcelFileDescriptor.AutoCloseInputStream(
                            MusicStore.open(context, local))) {
                copy(in, input, buffer);
            }
            return;
        }
        URL url = stream(row);
        preload(url);
        check();
        synchronized (this) {
            phase = "download";
        }
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        interrupt = conn::disconnect;
        conn.setConnectTimeout(12000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("Accept-Encoding", "identity");
        conn.setInstanceFollowRedirects(false);
        try {
            check();
            int code = conn.getResponseCode();
            if (code != 200 && code != 206) throw new IOException("TorrServe вернул HTTP " + code);
            try (InputStream in = conn.getInputStream()) {
                copy(in, input, buffer);
            }
        } finally {
            interrupt = null;
            conn.disconnect();
        }
    }

    private void copy(InputStream in, File file, byte[] buffer) throws IOException {
        long total = 0, base = 0, last = SystemClock.elapsedRealtime();
        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(file), 256 * 1024)) {
            int n;
            while ((n = in.read(buffer)) != -1) {
                check();
                total += n;
                if (total > size) throw new IOException("Получено больше данных, чем заявлено");
                out.write(buffer, 0, n);
                long now = SystemClock.elapsedRealtime();
                if (now - last >= 200 || total == size) {
                    synchronized (this) {
                        received = total;
                        lastRead = now;
                        speed = (total - base) * 1000 / Math.max(1, now - last);
                        fraction = (mkv ? .85 : .98) * total / size;
                    }
                    last = now;
                    base = total;
                }
            }
        }
        if (total != size)
            throw new IOException("Поток прервался. Проверьте TorrServe и повторите загрузку.");
    }
}
