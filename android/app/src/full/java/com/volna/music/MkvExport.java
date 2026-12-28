package com.volna.music;

import android.content.*;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import com.antonkarpenko.ffmpegkit.*;

import org.json.JSONObject;

import java.io.*;

/** No rendered frames or additional output copy. Only a verified MKV becomes public. */
final class MkvExport {
    private static final String DIR = Environment.DIRECTORY_DOWNLOADS + "/Volna";
    private static final String MIME = "video/x-matroska";

    static Uri write(Context context, File input, String title, TransferJob job) throws Exception {
        String name = title.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim();
        if (name.isEmpty() || name.startsWith(".")) name = "Volna " + name;
        name =
                name.substring(
                        0,
                        name.offsetByCodePoints(
                                0, Math.min(58, name.codePointCount(0, name.length()))));
        if (Build.VERSION.SDK_INT < 29) return legacy(context, input, name, job);
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, name + ".mkv");
        values.put(MediaStore.Downloads.MIME_TYPE, MIME);
        values.put(MediaStore.Downloads.RELATIVE_PATH, DIR + "/");
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri uri =
                resolver.insert(
                        MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                        values);
        if (uri == null) throw new IOException("Не удалось создать файл в Download/Volna");
        boolean published = false;
        try {
            String rate = encode(input, FFmpegKitConfig.getSafParameterForWrite(context, uri), job);
            verify(FFmpegKitConfig.getSafParameterForRead(context, uri), rate);
            job.check();
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            if (resolver.update(uri, values, null, null) != 1)
                throw new IOException("Не удалось опубликовать файл MKV");
            published = true;
            return uri;
        } finally {
            if (!published) resolver.delete(uri, null, null);
        }
    }

    @SuppressWarnings("deprecation")
    private static Uri legacy(Context c, File input, String name, TransferJob job)
            throws Exception {
        File dir = new File(Environment.getExternalStorageDirectory(), DIR);
        if (!dir.mkdirs() && !dir.isDirectory())
            throw new IOException("Нет доступа к Download/Volna");
        File out = new File(dir, name + ".mkv");
        for (int i = 2; !out.createNewFile(); i++) out = new File(dir, name + " (" + i + ").mkv");
        boolean complete = false;
        try {
            String rate = encode(input, out.getAbsolutePath(), job);
            verify(out.getAbsolutePath(), rate);
            job.check();
            complete = true;
        } finally {
            if (!complete) out.delete();
        }
        MediaScannerConnection.scanFile(
                c, new String[] {out.getAbsolutePath()}, new String[] {MIME}, null);
        return Uri.fromFile(out);
    }

    static MediaInformation metadata(String file) throws IOException {
        MediaInformation info = FFprobeKit.getMediaInformation(file).getMediaInformation();
        if (info == null) throw new IOException("FFprobe не распознал файл");
        return info;
    }

    static StreamInformation audio(MediaInformation info) throws IOException {
        for (StreamInformation stream : info.getStreams())
            if ("audio".equals(stream.getType())) return stream;
        throw new IOException("Аудиодорожка не найдена");
    }

    private static String encode(File source, String output, TransferJob job) throws Exception {
        job.check();
        try (DataInputStream in = new DataInputStream(new FileInputStream(source))) {
            int magic = in.readInt();
            if (magic != 0x664c6143
                    && magic != 0x52494646
                    && magic != 0x464f524d
                    && in.readInt() != 0x66747970)
                throw new IOException("Нужен FLAC, ALAC или PCM (WAV, AIFF) 5.1");
        }
        MediaInformation info = metadata(source.getAbsolutePath());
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

        String[] args = {
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-xerror",
            "-y",
            "-threads",
            "0",
            "-protocol_whitelist",
            "file",
            "-i",
            source.getPath(),
            "-map",
            "0:a:0",
            "-vn",
            "-sn",
            "-dn",
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-threads",
            "0",
            "-c:a",
            "pcm_s24le",
            "-f",
            "matroska",
            output
        };
        FFmpegSession session =
                FFmpegSession.create(
                        args,
                        null,
                        null,
                        stats -> job.encoding(stats.getTime() / (duration * 1000)));
        job.onCancel(session::cancel);
        try {
            job.check();
            FFmpegKitConfig.ffmpegExecute(session);
        } finally {
            job.onCancel(null);
        }
        job.check();
        if (!ReturnCode.isSuccess(session.getReturnCode()))
            throw new IOException("Не удалось собрать MKV. Проверьте исходник и свободное место.");
        job.encoding(1);
        return input.getSampleRate();
    }

    private static void verify(String input, String rate) throws IOException {
        MediaInformation result = metadata(input);
        StreamInformation pcm = audio(result);
        if (result.getStreams().size() != 1
                || !"pcm_s24le".equals(pcm.getCodec())
                || pcm.getAllProperties().optInt("channels") != 6
                || !rate.equals(pcm.getSampleRate()))
            throw new IOException("Не удалось подтвердить PCM 5.1 или исходную частоту.");
    }
}
