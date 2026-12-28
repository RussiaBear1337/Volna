package com.volna.music;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.*;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.json.JSONObject;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.interfaces.IMedia;

import java.io.*;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class AudioService extends Service {
    static volatile JSObject pending;
    static AudioService active;
    private static final String CHANNEL = "volna_playback";
    private static final int NOTICE = 17;
    private final ExecutorService preload = Executors.newSingleThreadExecutor();
    private ParcelFileDescriptor localTrack;
    private void closeLocal() {
        if (localTrack == null) return;
        try { localTrack.close(); } catch(IOException ignored) {}
        localTrack = null;
    }
    private LibVLC vlc;
    private MediaPlayer player;
    private MediaSession session;
    private AudioManager manager;
    private AudioFocusRequest focus;
    private PowerManager.WakeLock wake;
    private PendingIntent showApp;
    private JSONObject album;
    private JSONArray tracks;
    private Bitmap art;
    private int index, volume = 100;
    private boolean playing, loading, ended, interrupted;
    private long startOffset;
    private String token = "", error = "";
    private String warmed = "";
    private final Handler timer = new Handler(Looper.getMainLooper());
    private long lastMove, lastPosition;
    private static final long STALL_MS = 12000;
    private final Runnable watchdog =
            new Runnable() {
                public void run() {
                    if (active != AudioService.this || tracks == null || !(playing || loading))
                        return;
                    long time = player.getTime();
                    long now = SystemClock.elapsedRealtime();
                    if (time > 0 && time != lastPosition) {
                        lastPosition = time;
                        lastMove = now;
                    }
                    if (now - lastMove >= STALL_MS) {
                        fail(
                                "TorrServe не отвечает 12 секунд. Проверьте сеть и нажмите"
                                    + " воспроизведение ещё раз.");
                        player.stop();
                        return;
                    }
                    timer.postDelayed(this, Math.min(500, STALL_MS - (now - lastMove)));
                }
            };

    private void watch() {
        timer.removeCallbacks(watchdog);
        if (track().optString("local").isEmpty() && track().optString("url").startsWith("http")) {
            lastPosition = player.getTime();
            lastMove = SystemClock.elapsedRealtime();
            timer.postDelayed(watchdog, 500);
        }
    }

    private final BroadcastReceiver unplugged = new BroadcastReceiver() {
        @Override public void onReceive(Context ctx, Intent intent) { command("pause", 0); }
    };

    private final AudioManager.OnAudioFocusChangeListener listener = change -> {
        if (change == AudioManager.AUDIOFOCUS_GAIN) {
            if (interrupted) command("play", 0);
        } else {
            boolean resume = change != AudioManager.AUDIOFOCUS_LOSS && (playing || loading);
            pause();
            interrupted = resume;
        }
    };

    @Override public void onCreate() {
        super.onCreate();
        active = this;
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Музыка", NotificationManager.IMPORTANCE_LOW));
        }
        manager = getSystemService(AudioManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                .setOnAudioFocusChangeListener(listener).build();
        }
        wake =
                getSystemService(PowerManager.class)
                        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Volna:playback");
        ContextCompat.registerReceiver(this, unplugged, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED);
        showApp = PendingIntent.getActivity(this, 1, new Intent(this, MainActivity.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        session = new MediaSession(this, "Volna");
        session.setSessionActivity(showApp);
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { command("play",0); }
            @Override public void onPause() { command("pause",0); }
            @Override public void onSkipToNext() { command("next",0); }
            @Override public void onSkipToPrevious() { command("prev",0); }
            @Override public void onSeekTo(long ms) { command("seek",ms / 1000d); }
            @Override public void onStop() { stopSelf(); }
        });
        session.setActive(true);
        vlc =
                new LibVLC(
                        this,
                        new java.util.ArrayList<>(
                                Arrays.asList("--no-video","--network-caching=900",
                                    VolnaDevice.largeMemory(this) ? "--file-caching=1000" : "--file-caching=300")));
        player = new MediaPlayer(vlc);
        player.setEventListener(this::onEvent);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? "" : intent.getAction();
        if ("load".equals(action)) {
            JSObject args = pending;
            pending = null;
            if (args != null) {
                album = args.optJSONObject("album");
                token = args.optString("token");
                tracks = album.optJSONArray("tracks");
                volume = (int)Math.round(args.optDouble("volume", 1) * 100);
                art = cover(album.optString("cover"));
                open(args.optInt("index"));
                startOffset = (long)(1000 * args.optDouble("offset",0));
            }
        } else if (tracks != null) command(action,0);
        if (tracks == null) stopSelf();
        return START_NOT_STICKY;
    }

    private Bitmap cover(String source) {
        try {
            if (source.matches("/demo/[0-9]\\.webp")) {
                try (InputStream stream = getAssets().open("public" + source)) {
                    return BitmapFactory.decodeStream(stream); }
            }
            if (source.startsWith("data:image/")) {
                byte[] bytes = Base64.decode(source.substring(source.indexOf(',')+1), Base64.DEFAULT);
                return BitmapFactory.decodeByteArray(bytes,0,bytes.length);
            }
        } catch (Exception ignored) { /* Artwork is optional. */ }
        return null;
    }

    private JSONObject track() { return tracks.optJSONObject(index); }

    private void open(int position) {
        timer.removeCallbacks(watchdog);
        index = position;
        if(album.optBoolean("playlist")) art=cover(track().optString("art"));
        startOffset = 0;
        error = "";
        ended = interrupted = playing = false;
        loading = true;
        publish();
        player.stop();
        closeLocal();
        String url = track().optString("url");
        try {
            String saved = track().optString("local");
            if (!saved.isEmpty()) {
                localTrack = MusicStore.open(this, saved);
                Media media = new Media(vlc, localTrack.getFileDescriptor());
                player.setMedia(media);
                media.release();
                resume();
                return;
            }
            Uri uri;
            if (url.matches("/demo/[0-2]\\.mp3")) {
                File local = new File(getCacheDir(), Uri.parse(url).getLastPathSegment());
                if (local.length() != track().optLong("bytes")) {
                    try (InputStream in = getAssets().open("public" + url);
                            FileOutputStream out = new FileOutputStream(local)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) out.write(buf,0,n);
                    }
                }
                uri = Uri.fromFile(local);
            } else if (url.startsWith("http://") || url.startsWith("https://"))
                uri = Uri.parse(url);
            else throw new IOException("Invalid stream");
            Media media = new Media(vlc, uri);
            player.setMedia(media);
            media.release();
            resume();
        } catch (Exception e) { fail("Не удалось открыть аудиофайл"); }
    }

    private void resume() {
        interrupted = false;
        int granted = Build.VERSION.SDK_INT >= 26 ? manager.requestAudioFocus(focus)
            : manager.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        if (granted != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            fail("Другое приложение использует звук");
            return;
        }
        if (!wake.isHeld()) wake.acquire();
        loading = true;
        watch();
        player.play();
        publish();
    }

    private void releaseWake() {
        timer.removeCallbacks(watchdog);
        if (wake.isHeld()) wake.release();
    }

    private void pause() {
        if (tracks == null) return;
        if (playing || loading) player.pause();
        playing = loading = false;
        releaseWake();
        publish();
    }

    private void fail(String message) {
        error = message;
        loading = playing = false;
        releaseWake();
        publish();
    }

    void command(String action, double value) {
        if (tracks == null) return;
        interrupted = false;
        switch (action) {
            case "play":
                if (ended || !error.isEmpty()) open(index); else if (!playing && !loading) resume(); break;
            case "pause": pause(); break;
            case "next": open((index+1) % tracks.length()); break;
            case "prev": open((index+tracks.length()-1) % tracks.length()); break;
            case "seek": player.setTime((long)(value*1000)); publish(); break;
            case "volume": volume = (int)Math.round(value*100); player.setVolume(volume); break;
            case "stop": stopSelf(); break;
        }
    }

    private void onEvent(MediaPlayer.Event event) {
        if (active != this || tracks == null || !error.isEmpty()) return;
        switch (event.type) {
            case MediaPlayer.Event.Playing:
                playing = true;
                loading = false;
                player.setVolume(volume);
                if (startOffset > 0) {
                    player.setTime(startOffset);
                    startOffset = 0;
                }
                publish();
                if (index+1 < tracks.length()) {
                    String next = tracks.optJSONObject(index+1).optString("url");
                    if (tracks.optJSONObject(index + 1).optString("local").isEmpty()
                            && next.startsWith("http")
                            && !next.equals(warmed)) {
                        warmed = next;
                        preload.execute(
                                () -> {
                                    try {
                                        VolnaAudio.readRange(
                                                next.replace("&play", "&preload&stat"), 0, 4096);
                                    } catch (IOException ignored) {
                                        /* A cold start is still possible. */
                                    }
                                });
                    }
                }
                break;
            case MediaPlayer.Event.Paused: playing = loading = false; releaseWake(); publish(); break;
            case MediaPlayer.Event.LengthChanged: publish(); break;
            case MediaPlayer.Event.EndReached:
                if (track().optString("local").isEmpty()
                        && track().optString("url").startsWith("http")
                        && player.getLength() > Math.max(player.getTime(), lastPosition) + 3000
                        && Math.max(player.getTime(), lastPosition) > 0) {
                    fail("Поток TorrServe оборвался. Проверьте соединение и повторите запуск.");
                    break;
                }
                if (index+1 < tracks.length()) open(index+1);
                else { ended = true; playing = loading = false; releaseWake(); publish(); }
                break;
            case MediaPlayer.Event.EncounteredError:
                fail("Ошибка декодера или потока TorrServe");
                break;
        }
    }

    // Only send compact codec identifiers to the WebView, never a localized VLC description.
    static String codecTag(String raw) {
        String tag = raw.trim().toUpperCase(java.util.Locale.ROOT);
        if (tag.contains("TRUEHD") || tag.equals("TRHD")) return "TrueHD";
        if (tag.contains("DTS-HD")) return "DTS-HD";
        if (tag.contains("DTS")) return "DTS";
        if (tag.contains("E-AC-3") || tag.contains("EAC3") || tag.contains("EC-3")) return "EAC3";
        if (tag.contains("FLAC") || tag.contains("FREE LOSSLESS") || tag.contains("FREE KOSSLESS"))
            return "FLAC";
        if (tag.contains("ALAC") || tag.contains("APPLE LOSSLESS")) return "ALAC";
        if (tag.contains("MP3")
                || tag.contains("MPGA")
                || tag.contains("LAYER III")
                || tag.contains("LAYER 3")) return "MP3";
        if (tag.contains("AAC") || tag.contains("MP4A") || tag.contains("ADVANCED AUDIO CODING"))
            return "AAC";
        if (tag.contains("DSD")
                || tag.contains("DSF")
                || tag.contains("DFF")
                || tag.contains("DIRECT STREAM DIGITAL")) return "DSD";
        if (tag.contains("VORBIS") || tag.contains("OGG")) return "OGG";
        if (tag.contains("OPUS")) return "OPUS";
        if (tag.contains("WAVPACK")) return "WV";
        if (tag.contains("AIFF")) return "AIFF";
        if (tag.contains("WAV") || tag.contains("ARAW") || tag.contains("PCM")) return "WAV";
        return tag.matches("[A-Z0-9]{2,5}") ? tag : "";
    }

    JSObject status(String knownToken) {
        JSObject out = new JSObject();
        if (tracks == null) return out;
        out.put("token",token);
        if (!token.equals(knownToken)) out.put("album",album);
        out.put("index",index);
        out.put("playing",playing);
        out.put("loading",loading);
        out.put("error",error);
        out.put("position",ended ? 0 : Math.max(0,player.getTime()) / 1000d);
        long length = player.getLength();
        out.put("duration",Math.max(0,length) / 1000d);
        IMedia media = loading ? null : player.getMedia();
        if (media != null) {
            try {
                for (int i=0;i<media.getTrackCount();i++) {
                    if (media.getTrack(i) instanceof IMedia.AudioTrack audio) {
                        if (audio.channels > 0) out.put("channels",audio.channels);
                        if (audio.rate > 0) out.put("hz",audio.rate);
                        if (audio.codec != null) out.put("codec",codecTag(audio.codec));
                        if (audio.bitrate > 0) out.put("kbps",audio.bitrate / 1000d);
                        break;
                    }
                }
            } finally { media.release(); }
        }
        if (!out.has("kbps") && length>0 && track().optLong("bytes")>0)
            out.put("kbps",track().optLong("bytes")*8d / length);
        return out;
    }

    private PendingIntent button(String action) {
        return PendingIntent.getService(this,0,new Intent(this,AudioService.class).setAction(action),PendingIntent.FLAG_IMMUTABLE);
    }

    private void publish() {
        String name = track().optString("name");
        String artist = track().optString("artist",album.optString("artist"));
        boolean busy = loading || playing;
        int state = loading ? PlaybackState.STATE_BUFFERING : playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        session.setMetadata(
                new MediaMetadata.Builder()
                        .putString(MediaMetadata.METADATA_KEY_TITLE, name)
                        .putString(
                                MediaMetadata.METADATA_KEY_ALBUM,
                                track().optString("albumName", album.optString("name")))
                        .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                        .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art)
                        .putLong(
                                MediaMetadata.METADATA_KEY_DURATION,
                                Math.max(0, player.getLength()))
                        .build());
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE |
                PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_STOP)
            .setState(state,ended ? 0 : Math.max(0,player.getTime()),playing ? 1f : 0f).build());
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ?
            new Notification.Builder(this,CHANNEL) : new Notification.Builder(this);
        Notification notification = builder.setSmallIcon(R.drawable.wave).setLargeIcon(art)
            .setContentTitle(name).setContentText(artist).setContentIntent(showApp)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(true).setOngoing(busy)
            .setDeleteIntent(button("stop"))
            .addAction(android.R.drawable.ic_media_previous,"Назад",button("prev"))
            .addAction(busy ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                busy ? "Пауза" : "Играть",button(busy ? "pause" : "play"))
            .addAction(android.R.drawable.ic_media_next,"Далее",button("next"))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2))
            .build();
        startForeground(NOTICE,notification);
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onDestroy() {
        active = null;
        unregisterReceiver(unplugged);
        releaseWake();
        if (Build.VERSION.SDK_INT >= 26) manager.abandonAudioFocusRequest(focus);
        else manager.abandonAudioFocus(listener);
        session.release();
        preload.shutdownNow();
        player.setEventListener(null);
        player.stop();
        player.release();
        closeLocal();
        vlc.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
