package com.volna.music;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import androidx.mediarouter.app.MediaRouteChooserDialog;

import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.cast.*;
import com.google.android.gms.cast.framework.*;
import com.google.android.gms.cast.framework.media.RemoteMediaClient;
import com.google.android.gms.common.images.WebImage;

import org.json.JSONArray;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;

@CapacitorPlugin(name = "VolnaCast")
public final class VolnaCast extends Plugin implements SessionManagerListener<CastSession> {
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, Renderer> devices = new ConcurrentHashMap<>();
    private CastContext cast;
    private PluginCall pending;
    private volatile CastSource source, shared;
    private final Runnable closeShared =
            () -> {
                if (shared != null) shared.stop();
            };
    private volatile Renderer renderer;
    private final Runnable expire = () -> fail("Время соединения с Chromecast истекло");
    private final Runnable closeSource =
            () -> {
                if (source != null) source.stop();
            };

    @PluginMethod
    public void discover(PluginCall call) {
        pool.execute(
                () -> {
                    try {
                        JSONArray found = new JSONArray();
                        devices.clear();
                        for (Renderer r : Renderer.discover(getContext()).values()) {
                            String id = UUID.randomUUID().toString();
                            devices.put(id, r);
                            found.put(new JSObject().put("id", id).put("name", r.name));
                        }
                        call.resolve(new JSObject().put("devices", found));
                    } catch (Exception e) {
                        call.reject("Не удалось найти DLNA. Проверьте подключение к Wi-Fi.");
                    }
                });
    }

    @PluginMethod
    public void send(PluginCall call) {
        pool.execute(
                () -> {
                    try {
                        String host = Renderer.wifi(getContext()).getHostAddress();
                        CastSource next = new CastSource(getContext(), call, host);
                        String mode = call.getString("mode", "");
                        if (mode.equals("url")) {
                            // A copied URL must not interrupt an active Cast session.
                            if (next.image != null) {
                                closeShared.run();
                                shared = next;
                                main.removeCallbacks(closeShared);
                                main.postDelayed(closeShared, 4 * 60 * 60 * 1000L);
                            }
                            call.resolve(new JSObject().put("url", next.url));
                            return;
                        }
                        if (source != null) source.stop();
                        source = next;
                        main.removeCallbacks(closeSource);
                        main.postDelayed(closeSource, 4 * 60 * 60 * 1000L);

                        if (mode.equals("google")) {
                            main.post(() -> choose(call));
                            return;
                        }
                        Renderer device = devices.get(call.getString("id", ""));
                        if (device == null) throw new IOException("Повторите поиск устройств");
                        device.load(
                                next.url,
                                next.mime,
                                call.getString("title", ""),
                                call.getString("artist", ""),
                                next.image);
                        renderer = device;
                        call.resolve(new JSObject().put("name", device.name));
                    } catch (Exception e) {
                        call.reject(
                                e.getMessage() == null
                                        ? "Не удалось передать поток"
                                        : e.getMessage());
                    }
                });
    }

    private void choose(PluginCall call) {
        pending = call;
        main.postDelayed(expire, 60000);
        try {
            CastContext.getSharedInstance(getContext(), pool)
                    .addOnFailureListener(
                            e -> fail("Google Cast недоступен. Проверьте сервисы Google Play."))
                    .addOnSuccessListener(
                            ctx -> {
                                if (pending != call) return;
                                try {
                                    if (cast == null) {
                                        cast = ctx;
                                        cast.getSessionManager()
                                                .addSessionManagerListener(this, CastSession.class);
                                    }
                                    CastSession session =
                                            cast.getSessionManager().getCurrentCastSession();
                                    if (session != null && session.isConnected()) {
                                        loadMedia(session);
                                        return;
                                    }
                                    MediaRouteChooserDialog dialog =
                                            new MediaRouteChooserDialog(getActivity());
                                    dialog.setRouteSelector(ctx.getMergedSelector());
                                    dialog.setOnCancelListener(
                                            d -> fail("Выбор устройства отменён"));
                                    dialog.show();
                                } catch (RuntimeException e) {
                                    fail("Не удалось открыть список Chromecast");
                                }
                            });
        } catch (Exception | LinkageError e) {
            fail("Google Cast недоступен на этом устройстве");
        }
    }

    private void fail(String error) {
        main.removeCallbacks(expire);
        if (pending != null) pending.reject(error);
        pending = null;
    }

    private void loadMedia(CastSession session) {
        PluginCall call = pending;
        if (call == null) return;
        RemoteMediaClient client = session.getRemoteMediaClient();
        if (client == null) {
            fail("Приёмник не готов");
            return;
        }
        MediaMetadata meta = new MediaMetadata(MediaMetadata.MEDIA_TYPE_MUSIC_TRACK);
        meta.putString(MediaMetadata.KEY_TITLE, call.getString("title", ""));
        meta.putString(MediaMetadata.KEY_ARTIST, call.getString("artist", ""));
        meta.putString(MediaMetadata.KEY_ALBUM_TITLE, call.getString("album", ""));
        meta.addImage(new WebImage(Uri.parse(source.image)));
        MediaInfo info =
                new MediaInfo.Builder(source.url)
                        .setContentType(source.mime)
                        .setStreamType(MediaInfo.STREAM_TYPE_BUFFERED)
                        .setMetadata(meta)
                        .build();
        MediaLoadRequestData request =
                new MediaLoadRequestData.Builder()
                        .setMediaInfo(info)
                        .setCurrentTime((long) (1000 * call.getDouble("position", 0d)))
                        .setAutoplay(true)
                        .build();
        client.load(request)
                .setResultCallback(
                        result -> {
                            if (pending != call) return;
                            if (result.getStatus().isSuccess()) {
                                main.removeCallbacks(expire);
                                pending = null;
                                renderer = null;
                                call.resolve(
                                        new JSObject()
                                                .put(
                                                        "name",
                                                        session.getCastDevice() == null
                                                                ? "Chromecast"
                                                                : session.getCastDevice()
                                                                        .getFriendlyName()));
                            } else
                                fail(
                                        "Chromecast не открыл поток. Проверьте адрес сервера и"
                                            + " формат.");
                        });
    }

    @PluginMethod
    public void control(PluginCall call) {
        String action = call.getString("action", "");
        Renderer current = renderer;
        if (current != null) {
            pool.execute(
                    () -> {
                        try {
                            current.command(action);
                            if ("Stop".equals(action)) {
                                renderer = null;
                                closeSource.run();
                            }
                            call.resolve();
                        } catch (Exception e) {
                            call.reject("Устройство не приняло команду");
                        }
                    });
        } else
            main.post(
                    () -> {
                        CastSession session =
                                cast == null
                                        ? null
                                        : cast.getSessionManager().getCurrentCastSession();
                        RemoteMediaClient client =
                                session == null ? null : session.getRemoteMediaClient();
                        if (client == null) {
                            call.reject("Нет подключения");
                            return;
                        }
                        if ("Stop".equals(action)) {
                            cast.getSessionManager().endCurrentSession(true);
                            closeSource.run();
                        } else if ("Play".equals(action)) client.play();
                        else client.pause();
                        call.resolve();
                    });
    }

    public void onSessionStarted(CastSession session, String id) {
        loadMedia(session);
    }

    public void onSessionResumed(CastSession session, boolean suspended) {
        loadMedia(session);
    }

    public void onSessionStartFailed(CastSession session, int code) {
        fail("Ошибка подключения к Chromecast");
    }

    public void onSessionResumeFailed(CastSession session, int code) {
        fail("Не удалось продолжить трансляцию");
    }

    public void onSessionEnded(CastSession session, int code) {
        if (renderer == null) notifyListeners("ended", new JSObject());
    }

    public void onSessionSuspended(CastSession session, int code) {
        notifyListeners("suspended", new JSObject());
    }

    public void onSessionStarting(CastSession s) {
        notifyListeners("connecting", new JSObject());
    }

    public void onSessionResuming(CastSession s, String id) {
        onSessionStarting(s);
    }

    public void onSessionEnding(CastSession s) {
        notifyListeners("ending", new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacksAndMessages(null);
        main.post(
                () -> {
                    if (cast != null)
                        cast.getSessionManager()
                                .removeSessionManagerListener(this, CastSession.class);
                });
        closeSource.run();
        closeShared.run();
        pool.shutdownNow();
    }
}
