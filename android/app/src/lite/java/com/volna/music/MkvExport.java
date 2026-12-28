package com.volna.music;

import android.content.Context;
import android.net.Uri;

import java.io.File;
import java.io.IOException;

/** Lite has no FFmpeg dependencies. Guard direct bridge calls as well as the UI. */
final class MkvExport {
    static Uri write(Context context, File input, String title, TransferJob job)
            throws IOException {
        throw new IOException("Экспорт MKV доступен в Volna Full");
    }
}
