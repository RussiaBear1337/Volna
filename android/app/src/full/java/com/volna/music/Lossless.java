package com.volna.music;

import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;

import com.antonkarpenko.ffmpegkit.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;

import org.json.JSONObject;

import java.io.*;
import java.net.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.IntConsumer;

/** Only included in the Full source set. */
@CapacitorPlugin(name = "Lossless")
public final class Lossless extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private final ExecutorService probes = Executors.newFixedThreadPool(2);

    @PluginMethod
    public void convert(PluginCall call) {
        if (!busy.compareAndSet(false, true)) {
            call.reject("Экспорт уже идёт");
            return;
        }
        run(call);
    }

    // Only the audio stream is inspected. A container bitrate can include video and is not an audio
    // measurement.
    @PluginMethod
    public void inspect(PluginCall call) {
        probes.execute(
                () -> {
                    try {
                        URL url = new URL(call.getString("url", ""));
                        String demux = call.getString("demux", "");
                        call.resolve(probeStream(url, demux));
                    } catch (Exception | LinkageError e) {
                        call.reject("Профиль потока не определён");
                    }
                });
    }

    static JSObject probeStream(URL url, String demux) throws Exception {
        if (!url.getProtocol().matches("https?")
                || !url.getPath().contains("/stream/")
                || !demux.matches("mov|matroska|truehd|mlp|dts|eac3")) throw new IOException();
        FFprobeSession session =
                FFprobeKit.executeWithArguments(
                        new String[] {
                            "-v",
                            "error",
                            "-rw_timeout",
                            "4000000",
                            "-probesize",
                            "524288",
                            "-analyzeduration",
                            "1000000",
                            "-protocol_whitelist",
                            "http,https,tcp,tls",
                            "-f",
                            demux,
                            "-select_streams",
                            "a:0",
                            "-show_entries",
                            "stream=codec_name,profile,sample_rate,channels,bit_rate,bits_per_raw_sample:format=duration",
                            "-of",
                            "json",
                            "-i",
                            url.toString()
                        });
        if (!ReturnCode.isSuccess(session.getReturnCode())) throw new IOException();
        JSONObject json = new JSONObject(session.getOutput());
        JSONObject audio = json.getJSONArray("streams").getJSONObject(0);
        JSObject result = new JSObject();
        result.put("codec", audio.optString("codec_name"));
        result.put("profile", audio.optString("profile"));
        result.put("channels", audio.optInt("channels"));
        result.put("hz", audio.optInt("sample_rate"));
        result.put("bits", audio.optInt("bits_per_raw_sample"));
        result.put("kbps", audio.optLong("bit_rate") / 1000d);
        if (json.has("format"))
            result.put("duration", json.getJSONObject("format").optDouble("duration", 0));
        return result;
    }

    private void progress(int value) {
        notifyListeners("progress", new JSObject().put("percent", value));
    }

    private void run(PluginCall call) {
        worker.execute(
                () -> {
                    File source = null, cover = null, mkv = null;

                    try {
                        source = File.createTempFile("vin-", ".audio", getContext().getCacheDir());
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
                        Uri target =
                                MovieStore.publish(
                                        getContext(),
                                        mkv,
                                        call.getString("name", "Volna"),
                                        this::progress);
                        busy.set(false);
                        call.resolve(new JSObject().put("uri", target.toString()));
                    } catch (Exception | LinkageError e) {
                        busy.set(false);
                        call.reject(
                                e instanceof IOException
                                        ? e.getMessage()
                                        : "Ошибка экспорта MKV. Проверьте файл и свободное место.");
                    } finally {
                        for (File file : new File[] {source, cover, mkv})
                            if (file != null) file.delete();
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
            int magic = in.readInt();
            if (magic != 0x664c6143
                    && magic != 0x52494646
                    && magic != 0x464f524d
                    && in.readInt() != 0x66747970)
                throw new IOException("Нужен FLAC, ALAC или PCM (WAV, AIFF) 5.1");
        }
        MediaInformation info = metadata(source);
        StreamInformation input = audio(info);
        JSONObject fields = input.getAllProperties();
        String layout = input.getChannelLayout();
        if (!input.getCodec().matches("flac|alac|pcm_s(16|24)(le|be)")
                || fields.optInt("channels") != 6
                || !("5.1".equals(layout) || "5.1(side)".equals(layout)))
            throw new IOException(
                    "Нужен FLAC, ALAC или PCM 5.1. Стерео, 7.1 и объектный звук не преобразуются.");
        int precision = fields.optInt("bits_per_raw_sample", fields.optInt("bits_per_sample"));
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
            "-protocol_whitelist",
            "file",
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
            throw new IOException(
                    "FFmpeg не смог создать MKV. Проверьте исходный файл и свободное место.");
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
        probes.shutdownNow();
    }
}
