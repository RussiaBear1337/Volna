package com.volna.music;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;

import java.io.*;
import java.util.Locale;

final class MusicStore {
    private static final String FOLDER = Environment.DIRECTORY_MUSIC + "/Volna";

    private static void copy(File source, OutputStream output, Runnable check) throws IOException {
        if (output == null) throw new IOException("Хранилище недоступно");
        try (OutputStream out = output;
                InputStream in = new FileInputStream(source)) {
            byte[] buffer = new byte[128 * 1024];
            long total = 0;
            int n;
            while ((n = in.read(buffer)) != -1) {
                check.run();
                out.write(buffer, 0, n);
                total += n;
            }
            if (total != source.length()) throw new IOException("Файл загружен не полностью");
        }
    }

    static Uri publish(Context context, String temp, String title, String file, long expected)
            throws IOException {
        return publish(context, temp, title, file, expected, () -> {});
    }

    static Uri publish(
            Context context, String temp, String title, String file, long expected, Runnable check)
            throws IOException {
        if (!temp.matches("volna-[a-zA-Z0-9-]+\\.part")) throw new IOException("Неверный путь");
        File source = new File(context.getCacheDir(), temp);
        if (!source.isFile() || source.length() != expected || expected <= 0)
            throw new IOException("Размер трека не совпал. Повторите загрузку.");
        String ext = file.substring(file.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        if (!ext.matches(
                "mka|mkv|mp4|ec3|flac|mp3|alac|m4a|aac|wav|dff|dsf|wv|ape|ogg|opus|aiff|aif|dts|dtshd|ac3|eac3|mlp|thd|truehd"))
            throw new IOException("Неизвестный формат трека");
        String base = title.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim();
        if (base.isEmpty()) base = "Volna";
        base =
                base.substring(
                        0,
                        base.offsetByCodePoints(
                                0, Math.min(70, base.codePointCount(0, base.length()))));
        String name = base + "." + ext;
        if (Build.VERSION.SDK_INT < 29) return legacy(source, base, ext, context, check);
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Audio.Media.DISPLAY_NAME, name);
        values.put(
                MediaStore.Audio.Media.MIME_TYPE,
                mime != null && mime.startsWith("audio/") ? mime : "audio/x-" + ext);
        values.put(MediaStore.Audio.Media.RELATIVE_PATH, FOLDER + "/");
        values.put(MediaStore.Audio.Media.IS_PENDING, 1);
        Uri uri =
                resolver.insert(
                        MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                        values);
        if (uri == null) throw new IOException("Не удалось создать файл в Music/Volna");
        try {
            copy(source, resolver.openOutputStream(uri), check);
            check.run();
            values.clear();
            values.put(MediaStore.Audio.Media.IS_PENDING, 0);
            if (resolver.update(uri, values, null, null) != 1)
                throw new IOException("Не удалось сохранить трек");
            return uri;
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
    }

    @SuppressWarnings("deprecation")
    private static Uri legacy(File source, String base, String ext, Context context, Runnable check)
            throws IOException {
        File folder = new File(Environment.getExternalStorageDirectory(), FOLDER);
        if (!folder.mkdirs() && !folder.isDirectory())
            throw new IOException("Нет доступа к Music/Volna");
        File dest = new File(folder, base + "." + ext);
        for (int i = 2; !dest.createNewFile(); i++)
            dest = new File(folder, base + " (" + i + ")." + ext);
        try {
            copy(source, new FileOutputStream(dest), check);
            check.run();
        } catch (IOException | RuntimeException e) {
            dest.delete();
            throw e;
        }
        MediaScannerConnection.scanFile(context, new String[] {dest.getPath()}, null, null);
        return Uri.fromFile(dest);
    }

    @SuppressWarnings("deprecation")
    static ParcelFileDescriptor open(Context context, String value) throws IOException {
        Uri uri = Uri.parse(value);
        if ("content".equals(uri.getScheme())
                && "media".equals(uri.getAuthority())
                && uri.getPath() != null
                && uri.getPath().matches("/external(_primary)?/audio/media/[0-9]+")) {
            ParcelFileDescriptor fd = context.getContentResolver().openFileDescriptor(uri, "r");
            if (fd != null) return fd;
        } else if (Build.VERSION.SDK_INT < 29
                && "file".equals(uri.getScheme())
                && uri.getPath() != null) {
            File file = new File(uri.getPath()).getCanonicalFile();
            File folder =
                    new File(Environment.getExternalStorageDirectory(), FOLDER).getCanonicalFile();
            if (folder.equals(file.getParentFile()))
                return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
        }
        throw new FileNotFoundException("Трек отсутствует в Music/Volna");
    }
}
