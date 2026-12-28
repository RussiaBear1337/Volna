package com.volna.music;

import static org.junit.Assert.*;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import java.io.*;
import java.net.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class OfflineTest {
    private static String evaluate(ActivityScenario<MainActivity> app,String script) throws Exception {
        CompletableFuture<String> answer=new CompletableFuture<>();
        app.onActivity(a -> a.getBridge().getWebView().evaluateJavascript(script,answer::complete));
        return String.valueOf(new JSONTokener(answer.get(10,TimeUnit.SECONDS)).nextValue());
    }

    private static void waitForPage(ActivityScenario<MainActivity> app,String expression) throws Exception {
        long end=SystemClock.elapsedRealtime()+30000;
        while(!evaluate(app, "!!("+expression+")").equals("true")){
            assertTrue("Volna WebView timed out waiting for "+expression,SystemClock.elapsedRealtime()<end);
            SystemClock.sleep(250);
        }
    }

    @Test public void shortCodecLabels() {
        assertEquals("FLAC", AudioService.codecTag("FLAC (Free Lossless Audio Codec)"));
        assertEquals("ALAC", AudioService.codecTag("Apple Lossless Audio Codec"));
        assertEquals("MP3", AudioService.codecTag("MPEG Audio Layer III (mpga)"));
        assertEquals("", AudioService.codecTag("Unknown verbose audio format"));
    }

    @Test public void saveLike() throws Exception {
        try (ActivityScenario<MainActivity> app=ActivityScenario.launch(MainActivity.class)) {
            waitForPage(app,"document.querySelector('nav')");
            evaluate(app,"document.querySelector('nav button:last-child').click();true");
            waitForPage(app,"document.querySelector('.settings .mode-toggle')");
            evaluate(app,"document.querySelector('.settings .mode-toggle').click();true");
            waitForPage(app,"document.querySelector('.settings [aria-checked=true]')");
            evaluate(app,"document.querySelector('.settings .primary').click();true");
            waitForPage(app,"document.querySelector('.card .like:enabled')");
            evaluate(app,"document.querySelector('.card .like').click();true");
            waitForPage(app,"document.querySelector('.card .like.on')");
            evaluate(app,"indexedDB.open('volna-collection').onsuccess=e=>{e.target.result.transaction('releases').objectStore('releases').count().onsuccess=q=>window.savedCount=q.target.result};true");
            waitForPage(app,"window.savedCount===1");
        }
    }

    @Test public void collectionSurvivedUpgrade() throws Exception {
        try (ActivityScenario<MainActivity> app=ActivityScenario.launch(MainActivity.class)) {
            waitForPage(app,"document.querySelector('nav')");
            evaluate(app,"document.querySelector('nav button:nth-child(4)').click();true");
            waitForPage(app,"document.querySelector('.saved-card h2')?.textContent==='Tidal'");
        }
    }

    @Test public void saveDemoThroughFilesystemAndPlayLocalCopy() throws Exception {
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        String temp="volna-test-"+System.currentTimeMillis()+".part";
        Uri saved=null;
        try (ActivityScenario<MainActivity> app=ActivityScenario.launch(MainActivity.class)) {
            long deadline=SystemClock.elapsedRealtime()+30000;
            while(!evaluate(app,"!!(window.Capacitor?.nativePromise && document.querySelector('nav'))").equals("true")){
                assertTrue("Volna WebView did not load", SystemClock.elapsedRealtime()<deadline);
                SystemClock.sleep(300);
            }
            // Serve only the packaged original sample. The server closes before playback.
            try(ServerSocket server=new ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))){
                server.setSoTimeout(20000);
                String url="http://127.0.0.1:"+server.getLocalPort()+"/sample.mp3";
                evaluate(app, "window.testDownload='waiting';window.Capacitor.nativePromise('Filesystem','downloadFile',"
                    + "{directory:'CACHE',path:'"+temp+"',url:'"+url+"'})"
                    + ".then(()=>window.testDownload='ok').catch(e=>window.testDownload=String(e));true");
                try(Socket client=server.accept(); InputStream data=context.getAssets().open("public/demo/0.mp3")){
                    client.setSoTimeout(5000);
                    BufferedReader lines=new BufferedReader(new InputStreamReader(client.getInputStream()));
                    String line;
                    while ((line=lines.readLine())!=null&&!line.isEmpty()) {}
                    OutputStream out=client.getOutputStream();
                    out.write(("HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: 721964\r\nConnection: close\r\n\r\n").getBytes());
                    byte[] buf=new byte[16384];
                    int n;
                    while ((n=data.read(buf))!=-1) out.write(buf,0,n);
                    out.flush();
                }
            }
            deadline=SystemClock.elapsedRealtime()+10000;
            String result;
            while((result=evaluate(app,"window.testDownload")).equals("waiting") && SystemClock.elapsedRealtime()<deadline)
                SystemClock.sleep(100);
            assertEquals("ok",result);
            saved=MusicStore.publish(context,temp,"Volna Offline Test","sample.mp3",721964);
            try(ParcelFileDescriptor fd=MusicStore.open(context,saved.toString())){
                assertEquals(721964L,fd.getStatSize());
            }
            JSONArray tracks=new JSONArray().put(new JSObject().put("name","Offline").put("bytes",721964)
                .put("url","http://127.0.0.1:1/unreachable").put("local",saved.toString()));
            JSObject album=new JSObject().put("name","Test").put("tracks",tracks);
            app.onActivity(a->{
                AudioService.pending=new JSObject().put("token","offline").put("album",album).put("volume",0);
                ContextCompat.startForegroundService(a,new Intent(a,AudioService.class).setAction("load"));
            });
            deadline=SystemClock.elapsedRealtime()+20000;
            AtomicReference<JSObject> status=new AtomicReference<>();
            while(SystemClock.elapsedRealtime()<deadline){
                app.onActivity(a->{if(AudioService.active!=null)status.set(AudioService.active.status("offline"));});
                if(status.get()!=null&&status.get().optDouble("position")>0.25&&status.get().optDouble("duration")>17)return;
                SystemClock.sleep(250);
            }
            fail("Local playback failed "+status.get());
        } finally {
            context.stopService(new Intent(context,AudioService.class));
            new File(context.getCacheDir(),temp).delete();
            if(saved!=null) context.getContentResolver().delete(saved,null,null);
        }
    }
}
