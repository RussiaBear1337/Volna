package com.volna.music;

import static org.junit.Assert.*;
import android.content.Intent;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Predicate;
import org.json.JSONArray;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PlaybackTest {
    private JSObject waitFor(Predicate<JSObject> ready) {
        long deadline = SystemClock.elapsedRealtime() + 15000;
        AtomicReference<JSObject> state = new AtomicReference<>();
        do {
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                if (AudioService.active != null) state.set(AudioService.active.status("test"));
            });
            JSObject current = state.get();
            if (current != null) {
                assertEquals("", current.optString("error"));
                if (ready.test(current)) return current;
            }
            SystemClock.sleep(150);
        } while (SystemClock.elapsedRealtime() < deadline);
        throw new AssertionError("Playback timeout " + state.get());
    }

    @Test public void demoContinuesInBackgroundAndAdvances() throws Exception {
        try (ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class)) {
            JSONArray tracks = new JSONArray();
            for (int i = 0; i < 2; i++) {
                tracks.put(new JSObject().put("url","/demo/"+i+".mp3").put("bytes",721964).put("name","Track "+i));
            }
            JSObject album = new JSObject().put("tracks",tracks).put("name","Test").put("cover","/demo/0.webp");
            app.onActivity(activity -> {
                assertEquals("com.volna.music", activity.getPackageName());
                AudioService.pending = new JSObject().put("album",album).put("token","test").put("volume",0);
                ContextCompat.startForegroundService(activity,new Intent(activity,AudioService.class).setAction("load"));
            });
            waitFor(s -> s.optBoolean("playing") && s.optDouble("duration")>17);
            app.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
            waitFor(s -> s.optDouble("position")>.5);
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> AudioService.active.command("seek",17));
            waitFor(s -> s.optInt("index")==1 && s.optBoolean("playing"));
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> AudioService.active.command("pause",0));
            waitFor(s -> !s.optBoolean("playing") && !s.optBoolean("loading"));
        } finally {
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                if (AudioService.active != null) AudioService.active.stopSelf();
            });
        }
    }
}
