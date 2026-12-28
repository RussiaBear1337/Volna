package com.volna.music;

import android.content.*;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.*;
import java.util.function.IntConsumer;

/** Publish a complete video only after both FFprobe validation and copying have succeeded. */
final class MovieStore {
    private static final String DIR = Environment.DIRECTORY_MOVIES + "/Volna";
    private static final String MIME = "video/x-matroska";

    private static void write(File input, OutputStream output, IntConsumer progress)
            throws IOException {
        if (output == null) throw new IOException("Нет доступа к Movies/Volna");
        try (OutputStream out = output;
                InputStream in = new FileInputStream(input)) {
            long length = input.length(), written = 0;
            byte[] buf = new byte[128 * 1024];
            int n, prev = 90;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                written += n;
                int percent = 90 + (int) (9 * written / length);
                if (prev != percent) {
                    prev = percent;
                    progress.accept(percent);
                }
            }
            if (written == 0 || written != length)
                throw new IOException("Видео записано не полностью");
        }
    }

    static Uri publish(Context context, File input, String title, IntConsumer progress)
            throws IOException {
        String name = title.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim();
        if (name.isEmpty() || name.startsWith(".")) name = "Volna " + name;
        name =
                name.substring(
                        0,
                        name.offsetByCodePoints(
                                0, Math.min(58, name.codePointCount(0, name.length()))));
        if (Build.VERSION.SDK_INT < 29) return legacy(context, input, name, progress);
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Video.Media.DISPLAY_NAME, name + ".mkv");
        values.put(MediaStore.Video.Media.MIME_TYPE, MIME);
        values.put(MediaStore.Video.Media.RELATIVE_PATH, DIR + "/");
        values.put(MediaStore.Video.Media.IS_PENDING, 1);
        Uri uri =
                resolver.insert(
                        MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                        values);
        if (uri == null) throw new IOException("Не удалось создать видео в Movies/Volna");
        try {
            write(input, resolver.openOutputStream(uri, "w"), progress);
            values.clear();
            values.put(MediaStore.Video.Media.IS_PENDING, 0);
            if (resolver.update(uri, values, null, null) != 1)
                throw new IOException("Не удалось опубликовать видео");
            progress.accept(100);
            return uri;
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
    }

    @SuppressWarnings("deprecation")
    private static Uri legacy(Context c, File input, String name, IntConsumer progress)
            throws IOException {
        File dir = new File(Environment.getExternalStorageDirectory(), DIR);
        if (!dir.mkdirs() && !dir.isDirectory())
            throw new IOException("Нет доступа к Movies/Volna");
        File out = new File(dir, name + ".mkv");
        for (int i = 2; !out.createNewFile(); i++) out = new File(dir, name + " (" + i + ").mkv");
        try {
            write(input, new FileOutputStream(out), progress);
        } catch (IOException | RuntimeException e) {
            out.delete();
            throw e;
        }
        MediaScannerConnection.scanFile(
                c, new String[] {out.getAbsolutePath()}, new String[] {MIME}, null);
        progress.accept(100);
        return Uri.fromFile(out);
    }
}
