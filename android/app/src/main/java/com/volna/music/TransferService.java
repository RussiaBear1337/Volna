package com.volna.music;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;

import java.io.*;
import java.util.concurrent.*;

public final class TransferService extends Service {
    private static final String CHANNEL = "volna_transfers", CANCEL = "volna.cancel";
    private static final int NOTICE = 142;
    private static volatile TransferJob active;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private TransferJob running;
    private final Runnable ticker =
            new Runnable() {
                public void run() {
                    if (running == null) return;
                    getSystemService(NotificationManager.class)
                            .notify(NOTICE, notification(running.snapshot()));
                    ui.postDelayed(this, 1000);
                }
            };

    static synchronized void enqueue(Context context, TransferJob job) throws IOException {
        if (active != null) throw new IOException("Одна загрузка уже выполняется");
        active = job;
        try {
            ContextCompat.startForegroundService(
                    context, new Intent(context, TransferService.class).putExtra("id", job.id));
        } catch (RuntimeException e) {
            active = null;
            throw e;
        }
    }

    static void cancel(String id) {
        TransferJob job = active;
        if (job != null && job.id.equals(id)) job.cancel();
    }

    static JSObject status(Context context) {
        TransferJob job = active;
        if (job != null) return job.snapshot();
        try {
            JSObject last =
                    new JSObject(
                            context.getSharedPreferences(CHANNEL, MODE_PRIVATE)
                                    .getString("last", "{}"));
            if (last.has("id") && !last.getString("phase").matches("done|cancelled|error")) {
                last.put("phase", "error")
                        .put("speed", 0)
                        .put("message", "Android прервал задачу. Запустите её повторно.");
            }
            return last;
        } catch (Exception e) {
            return new JSObject();
        }
    }

    private void save(TransferJob job) {
        getSharedPreferences(CHANNEL, MODE_PRIVATE)
                .edit()
                .putString("last", job.snapshot().toString())
                .apply();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel =
                    new NotificationChannel(
                            CHANNEL, "Загрузки", NotificationManager.IMPORTANCE_LOW);
            channel.setSound(null, null);
            channel.enableVibration(false);
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    private Notification notification(JSObject info) {
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open =
                PendingIntent.getActivity(
                        this,
                        NOTICE,
                        new Intent(this, MainActivity.class)
                                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                                .putExtra("downloads", true),
                        flags);
        PendingIntent cancel =
                PendingIntent.getService(
                        this,
                        NOTICE,
                        new Intent(this, TransferService.class)
                                .setAction(CANCEL)
                                .putExtra("id", info.optString("id")),
                        flags);
        int percent = info.optInt("percent");
        String label =
                switch (info.optString("phase")) {
                    case "encode" -> "Сборка MKV";
                    case "saving" -> "Сохранение";
                    case "preload" -> "Подготовка TorrServe";
                    case "local" -> "Чтение файла";
                    default -> "Загрузка";
                };
        return new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.wave)
                .setContentTitle(info.optString("title"))
                .setSilent(true)
                .setOnlyAlertOnce(true)
                .setContentText(
                        label
                                + " · "
                                + percent
                                + "% · "
                                + (info.optInt("index") + 1)
                                + " из "
                                + info.optInt("count"))
                .setProgress(100, percent, false)
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(open)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Отменить", cancel)
                .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && CANCEL.equals(intent.getAction())) {
            cancel(intent.getStringExtra("id"));
            if (running == null) stopSelf();
            return START_NOT_STICKY;
        }
        TransferJob job = active;
        if (job == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (running != null) return START_NOT_STICKY;
        running = job;
        try {
            Notification n = notification(job.snapshot());
            if (Build.VERSION.SDK_INT >= 29)
                startForeground(NOTICE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(NOTICE, n);
            save(job);
            ui.postDelayed(ticker, 750);
            worker.execute(() -> runJob(job));
        } catch (RuntimeException e) {
            job.finish(
                    "error",
                    "Android не разрешил фоновую загрузку. Откройте приложение и повторите.");
            stopJob(job);
        }
        return START_NOT_STICKY;
    }

    private void runJob(TransferJob job) {
        PowerManager.WakeLock awake =
                getSystemService(PowerManager.class)
                        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Volna:transfer");
        try {
            try {
                android.os.Process.setThreadPriority(
                        android.os.Process.THREAD_PRIORITY_MORE_FAVORABLE);
            } catch (SecurityException ignored) {
                /* The OS may restrict negative nice values. */
            }
            awake.acquire(60 * 60 * 1000L);
            job.execute(this, () -> save(job));
            job.finish("done", "");
        } catch (Exception | LinkageError e) {
            if (job.isCancelled()) job.finish("cancelled", "");
            else {
                String message = e.getMessage();
                job.finish(
                        "error",
                        message != null && message.matches("(?s).*[а-яА-Я].*")
                                ? message
                                : "Проверьте доступность TorrServe и свободное место на"
                                        + " устройстве.");
            }
        } finally {
            if (awake.isHeld()) awake.release();
            ui.post(() -> stopJob(job));
        }
    }

    private void stopJob(TransferJob job) {
        if (running != job) return;
        save(job);
        ui.removeCallbacks(ticker);
        running = null;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        if (active == job) active = null;
    }

    @Override
    public void onTimeout(int startId, int type) {
        if (running != null) {
            running.cancel();
            running.finish("error", "Исчерпано время фоновой работы Android.");
            stopJob(running);
        } else stopSelf();
    }

    @Override
    public void onDestroy() {
        ui.removeCallbacks(ticker);
        if (running != null) {
            running.cancel();
            running.finish("cancelled", "");
            save(running);
            if (active == running) active = null;
            running = null;
        }
        worker.shutdown();
        super.onDestroy();
    }
}
