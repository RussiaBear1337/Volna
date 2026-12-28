package com.volna.music;

import android.app.Activity;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.antonkarpenko.ffmpegkit.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;

import org.json.JSONObject;

import java.io.*;
import java.net.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.IntConsumer;

/** Only included in the Full source set. The user grants access to Music/Volna once. */
@CapacitorPlugin(name = "Lossless")
public final class Lossless extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private static final String DIR = "musicTree";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("export", Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void convert(PluginCall call) {
        if (!busy.compareAndSet(false, true)) {
            call.reject("Экспорт уже идёт");
            return;
        }
        String saved = prefs().getString(DIR, "");
        for (UriPermission p : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (p.isWritePermission() && saved.equals(p.getUri().toString())) {
                run(call, p.getUri());
                return;
            }
        }
        try {
            Intent intent =
                    new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                            .addFlags(
                                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                                            | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                                            | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
            if (android.os.Build.VERSION.SDK_INT >= 26)
                intent.putExtra(
                        DocumentsContract.EXTRA_INITIAL_URI,
                        DocumentsContract.buildDocumentUri(
                                "com.android.externalstorage.documents", "primary:Music/Volna"));
            startActivityForResult(call, intent, "directory");
        } catch (Exception e) {
            busy.set(false);
            call.reject("Не удалось открыть выбор папки");
        }
    }

    @ActivityCallback
    private void directory(PluginCall call, ActivityResult result) {
        if (call == null) {
            busy.set(false);
            return;
        }
        try {
            if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null)
                throw new IOException("Экспорт отменён");
            Uri tree = result.getData().getData();
            String id = DocumentsContract.getTreeDocumentId(tree);
            if (!"com.android.externalstorage.documents".equals(tree.getAuthority())
                    || !id.matches("[^:]+:Music/Volna/?"))
                throw new IOException(
                        "Выберите именно папку Music/Volna. Создайте её, если она отсутствует.");
            getContext()
                    .getContentResolver()
                    .takePersistableUriPermission(
                            tree,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                                    | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            prefs().edit().putString(DIR, tree.toString()).apply();
            run(call, tree);
        } catch (Exception e) {
            busy.set(false);
            call.reject(e.getMessage(), e);
        }
    }

    private void progress(int value) {
        notifyListeners("progress", new JSObject().put("percent", value));
    }

    private void run(PluginCall call, Uri tree) {
        worker.execute(
                () -> {
                    File source = null, cover = null, mkv = null;
                    Uri target = null;
                    ContentResolver resolver = getContext().getContentResolver();
                    try {
                        source = File.createTempFile("vin-", ".flac", getContext().getCacheDir());
                        cover = File.createTempFile("vart-", ".jpg", getContext().getCacheDir());
                        mkv = File.createTempFile("vout-", ".mkv", getContext().getCacheDir());
                        fetch(call, source);
                        String art = call.getString("cover", "");
                        byte[] bytes =
                                Base64.decode(art.substring(art.indexOf(',') + 1), Base64.DEFAULT);
                        Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                        if (bitmap == null) throw new IOException("Не удалось прочитать обложку");
                        try (FileOutputStream file = new FileOutputStream(cover)) {
                            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 96, file))
                                throw new IOException("Ошибка обложки");
                        } finally {
                            bitmap.recycle();
                        }
                        encode(source, cover, mkv, this::progress);
                        String name =
                                call.getString("name", "Volna")
                                        .replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", " ")
                                        .trim();
                        name =
                                name.substring(
                                        0,
                                        name.offsetByCodePoints(
                                                0,
                                                Math.min(
                                                        58,
                                                        name.codePointCount(0, name.length()))));
                        Uri folder =
                                DocumentsContract.buildDocumentUriUsingTree(
                                        tree, DocumentsContract.getTreeDocumentId(tree));
                        target =
                                DocumentsContract.createDocument(
                                        resolver, folder, "video/x-matroska", name + ".mkv");
                        if (target == null) throw new IOException("Не удалось создать файл");
                        try (InputStream in = new FileInputStream(mkv);
                                OutputStream out = resolver.openOutputStream(target, "w")) {
                            if (out == null) throw new IOException("Нет доступа к Music/Volna");
                            copy(in, out, mkv.length(), 90, 10);
                        }
                        call.resolve(new JSObject().put("uri", target.toString()));
                    } catch (Exception | LinkageError e) {
                        if (target != null)
                            try {
                                DocumentsContract.deleteDocument(resolver, target);
                            } catch (Exception ignored) {
                            }
                        call.reject(
                                e instanceof IOException
                                        ? e.getMessage()
                                        : "Ошибка экспорта MKV. Проверьте файл и свободное место.");
                    } finally {
                        for (File file : new File[] {source, cover, mkv})
                            if (file != null) file.delete();
                        busy.set(false);
                    }
                });
    }

    private void fetch(PluginCall call, File dest) throws IOException {
        String local = call.getString("local", "");
        long length = call.getData().optLong("bytes");
        if (length <= 0) throw new IOException("Нет размера исходного трека");
        try (OutputStream out = new FileOutputStream(dest)) {
            if (!local.isEmpty()) {
                try (InputStream in =
                        new ParcelFileDescriptor.AutoCloseInputStream(
                                MusicStore.open(getContext(), local))) {
                    copy(in, out, length, 0, 35);
                }
            } else {
                URL url = new URL(call.getString("url", ""));
                if (!url.getProtocol().matches("https?") || !url.getPath().contains("/stream/"))
                    throw new IOException("Ожидается поток TorrServe");
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(60000);
                try (InputStream in = conn.getInputStream()) {
                    copy(in, out, length, 0, 35);
                } finally {
                    conn.disconnect();
                }
            }
        }
    }

    private void copy(InputStream in, OutputStream out, long size, int start, int span)
            throws IOException {
        long total = 0;
        int n, previous = -1;
        byte[] buffer = new byte[128 * 1024];
        while ((n = in.read(buffer)) != -1) {
            total += n;
            if (total > size) throw new IOException("Неверный размер файла");
            out.write(buffer, 0, n);
            int next = start + (int) (total * span / size);
            if (previous != next) {
                progress(next);
                previous = next;
            }
        }
        if (total != size) throw new IOException("Файл получен не полностью");
    }

    static MediaInformation metadata(File file) throws IOException {
        MediaInformation info =
                FFprobeKit.getMediaInformation(file.getAbsolutePath()).getMediaInformation();
        if (info == null) throw new IOException("FFprobe не распознал файл");
        return info;
    }

    static StreamInformation audio(MediaInformation info) throws IOException {
        for (StreamInformation stream : info.getStreams())
            if ("audio".equals(stream.getType())) return stream;
        throw new IOException("Аудиодорожка не найдена");
    }

    static void encode(File source, File cover, File mkv, IntConsumer progress) throws Exception {
        try (DataInputStream in = new DataInputStream(new FileInputStream(source))) {
            if (in.readInt() != 0x664c6143) throw new IOException("Требуется исходный FLAC");
        }
        MediaInformation info = metadata(source);
        StreamInformation input = audio(info);
        JSONObject fields = input.getAllProperties();
        String layout = input.getChannelLayout();
        if (!"flac".equals(input.getCodec())
                || fields.optInt("channels") != 6
                || !("5.1".equals(layout) || "5.1(side)".equals(layout)))
            throw new IOException(
                    "Нужен FLAC с шестью каналами 5.1. Стерео и 7.1 не преобразуются.");
        int precision = fields.optInt("bits_per_raw_sample");
        if (precision < 16 || precision > 24)
            throw new IOException("Для PCM 24 нужны подтверждённые 16–24 бит на отсчёт");
        double duration = Double.parseDouble(info.getDuration());
        if (!Double.isFinite(duration) || duration <= 0)
            throw new IOException("Нет длительности трека");
        // No -ac, -ar, resampling, gain or downmix. Only the still image is encoded as video.
        String[] args = {
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-xerror",
            "-y",
            "-f",
            "flac",
            "-i",
            source.getPath(),
            "-loop",
            "1",
            "-framerate",
            "1",
            "-t",
            Long.toString((long) Math.ceil(duration)),
            "-i",
            cover.getPath(),
            "-map",
            "1:v:0",
            "-map",
            "0:a:0",
            "-map_metadata",
            "-1",
            "-vf",
            "scale=600:600:force_original_aspect_ratio=decrease,pad=960:600:(ow-iw)/2:(oh-ih)/2,setsar=1",
            "-c:v",
            "mpeg4",
            "-pix_fmt",
            "yuv420p",
            "-q:v",
            "2",
            "-r",
            "1",
            "-threads:v",
            "2",
            "-c:a",
            "pcm_s24le",
            "-f",
            "matroska",
            mkv.getPath()
        };
        CompletableFuture<FFmpegSession> future = new CompletableFuture<>();
        FFmpegKit.executeWithArgumentsAsync(
                args,
                future::complete,
                null,
                stats ->
                        progress.accept(
                                35 + (int) Math.min(54, stats.getTime() * 55 / (1000 * duration))));
        FFmpegSession session = future.get();
        if (!ReturnCode.isSuccess(session.getReturnCode()))
            throw new IOException("FFmpeg не смог создать MKV. Проверьте FLAC и свободное место.");
        MediaInformation result = metadata(mkv);
        StreamInformation pcm = audio(result);
        if (!"pcm_s24le".equals(pcm.getCodec())
                || pcm.getAllProperties().optInt("channels") != 6
                || !input.getSampleRate().equals(pcm.getSampleRate())
                || result.getStreams().stream().noneMatch(s -> "video".equals(s.getType())))
            throw new IOException("Проверка каналов, частоты или видеодорожки MKV не пройдена");
        progress.accept(90);
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
    }
}
