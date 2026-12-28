package com.volna.music;

import android.Manifest;
import android.os.Build;

import com.getcapacitor.*;
import com.getcapacitor.annotation.*;

/** A single request hands off a whole album. No audio buffers cross the bridge. */
@CapacitorPlugin(
        name = "VolnaTransfers",
        permissions = {
            @Permission(
                    alias = "notifications",
                    strings = {Manifest.permission.POST_NOTIFICATIONS})
        })
public final class VolnaTransfers extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33
                && getPermissionState("notifications") == PermissionState.PROMPT) {
            requestPermissionForAlias("notifications", call, "begin");
        } else begin(call);
    }

    @PermissionCallback
    private void begin(PluginCall call) {
        // The system can still run a foreground service when notification access is declined.
        try {
            TransferJob job = new TransferJob(call.getData());
            TransferService.enqueue(getContext(), job);
            call.resolve(job.snapshot());
        } catch (Exception e) {
            call.reject(
                    e instanceof java.io.IOException
                            ? e.getMessage()
                            : "Не удалось запустить загрузку. Откройте Volna и повторите.");
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(TransferService.status(getContext()));
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        TransferService.cancel(call.getString("id", ""));
        call.resolve();
    }
}
