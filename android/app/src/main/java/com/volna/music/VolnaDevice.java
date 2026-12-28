package com.volna.music;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.net.Uri;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.*;
import com.getcapacitor.annotation.*;

import java.io.*;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "VolnaDevice")
public final class VolnaDevice extends Plugin {
    static boolean largeMemory(android.content.Context context) {
        android.app.ActivityManager manager =
                context.getSystemService(android.app.ActivityManager.class);
        android.app.ActivityManager.MemoryInfo info = new android.app.ActivityManager.MemoryInfo();
        manager.getMemoryInfo(info);
        return !manager.isLowRamDevice() && info.totalMem >= 10L * 1024 * 1024 * 1024;
    }

    @PluginMethod
    public void edition(PluginCall call) {
        call.resolve(
                new JSObject()
                        .put("full", "full".equals(BuildConfig.FLAVOR))
                        .put("largeMemory", largeMemory(getContext()))
                        .put(
                                "downloads",
                                getActivity().getIntent().getBooleanExtra("downloads", false))
                        .put("version", BuildConfig.VERSION_NAME));
    }

    @PluginMethod
    public void copy(PluginCall call) {
        getActivity()
                .runOnUiThread(
                        () -> {
                            try {
                                ClipboardManager clipboard =
                                        getContext().getSystemService(ClipboardManager.class);
                                clipboard.setPrimaryClip(
                                        ClipData.newPlainText("Volna", call.getString("text", "")));
                                call.resolve();
                            } catch (Exception e) {
                                call.reject("Не удалось скопировать ссылку");
                            }
                        });
    }

    @PluginMethod
    public void open(PluginCall call) {
        Uri uri = Uri.parse(call.getString("url", ""));
        Intent intent = new Intent(Intent.ACTION_VIEW);
        if ("magnet".equals(uri.getScheme())) intent.setData(uri);
        else if ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
            intent.setDataAndType(uri, "audio/*");
        else {
            call.reject("Некорректная ссылка");
            return;
        }
        try {
            getActivity().startActivity(Intent.createChooser(intent, "Открыть в приложении"));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Нет подходящего приложения");
        }
    }

    @PluginMethod
    public void backup(PluginCall call) {
        boolean save = call.hasOption("json");
        Intent intent =
                new Intent(save ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(save ? "application/json" : "*/*");
        if (save)
            intent.putExtra(Intent.EXTRA_TITLE, "Volna-" + System.currentTimeMillis() + ".json");
        startActivityForResult(call, intent, "document");
    }

    @ActivityCallback
    private void document(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent intent = result.getData();
        Uri file = intent == null ? null : intent.getData();
        if (file == null || result.getResultCode() != Activity.RESULT_OK) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        getBridge()
                .execute(
                        () -> {
                            try {
                                if (call.hasOption("json")) {
                                    try (OutputStream out =
                                            getContext()
                                                    .getContentResolver()
                                                    .openOutputStream(file, "wt")) {
                                        if (out == null) throw new IOException();
                                        out.write(
                                                call.getString("json", "")
                                                        .getBytes(StandardCharsets.UTF_8));
                                    }
                                    call.resolve();
                                } else {
                                    try (InputStream in =
                                                    getContext()
                                                            .getContentResolver()
                                                            .openInputStream(file);
                                            ByteArrayOutputStream data =
                                                    new ByteArrayOutputStream()) {
                                        if (in == null) throw new IOException();
                                        int n;
                                        byte[] bytes = new byte[32768];
                                        while ((n = in.read(bytes)) != -1) {
                                            if (data.size() + n > 32 * 1024 * 1024)
                                                throw new IOException();
                                            data.write(bytes, 0, n);
                                        }
                                        call.resolve(
                                                new JSObject().put("json", data.toString("UTF-8")));
                                    }
                                }
                            } catch (Exception e) {
                                call.reject(
                                        "Ошибка файла резервной копии. Лимит импорта 32 МБ.", e);
                            }
                        });
    }
}
