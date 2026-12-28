package com.volna.music;

import static org.junit.Assert.*;

import android.content.Context;
import android.net.Uri;
import android.os.SystemClock;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.antonkarpenko.ffmpegkit.*;

import fi.iki.elonen.NanoHTTPD;

import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.*;
import java.net.URL;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class ExportTest {
    @Test
    public void sixChannelsRemainBitExact() throws Exception {
        Context c = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir = c.getCacheDir(),
                mkv = new File(dir, "test.mkv"),
                raw = new File(dir, "test.raw");
        byte[] source;
        try (InputStream in =
                InstrumentationRegistry.getInstrumentation()
                        .getContext()
                        .getAssets()
                        .open("channel-test.flac")) {
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) data.write(buf, 0, n);
            source = data.toByteArray();
        }
        List<String> queries = Collections.synchronizedList(new ArrayList<>());
        AtomicReference<TransferJob> cancelOnRead = new AtomicReference<>();
        NanoHTTPD stream =
                new NanoHTTPD("127.0.0.1", 0) {
                    @Override
                    public Response serve(IHTTPSession request) {
                        if (request.getUri().endsWith("test.mkv")) {
                            try {
                                return newFixedLengthResponse(
                                        Response.Status.OK,
                                        "video/x-matroska",
                                        new FileInputStream(mkv),
                                        mkv.length());
                            } catch (IOException e) {
                                return newFixedLengthResponse(
                                        Response.Status.NOT_FOUND, "text/plain", "missing");
                            }
                        }
                        queries.add(request.getQueryParameterString());
                        if (request.getParameters().containsKey("preload"))
                            return newFixedLengthResponse("{}");
                        TransferJob interrupted = cancelOnRead.getAndSet(null);
                        if (interrupted != null) interrupted.cancel();
                        return newFixedLengthResponse(
                                Response.Status.OK,
                                "audio/flac",
                                new ByteArrayInputStream(source),
                                source.length);
                    }
                };
        stream.start();
        String base = "http://127.0.0.1:" + stream.getListeningPort() + "/stream/";
        Uri saved = null;
        try (ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class)) {
            JSONObject track =
                    new JSONObject()
                            .put("url", base + "01%20test.flac?link=abc&index=27&play")
                            .put("name", "Volna test")
                            .put("file", "01 test.flac")
                            .put("bytes", source.length);
            JSONObject args =
                    new JSONObject()
                            .put("id", "test-export")
                            .put("title", "Volna test")
                            .put("mkv", true)
                            .put("tracks", new JSONArray().put(track));
            TransferJob job = new TransferJob(args);
            TransferService.enqueue(c, job);
            long deadline = SystemClock.elapsedRealtime() + 50000;
            JSONObject status;
            do {
                SystemClock.sleep(80);
                status = job.snapshot();
                if (status.getString("phase").matches("done|cancelled|error")) break;
            } while (SystemClock.elapsedRealtime() < deadline);
            assertEquals(status.toString(), "done", status.getString("phase"));
            saved = Uri.parse(status.getJSONArray("saved").getString(0));
            System.out.println(
                    "Volna export ms: preload+fetch="
                            + status.getLong("fetchMs")
                            + ", PCM+verify="
                            + status.getLong("encodeMs"));
            assertEquals(100, status.getInt("percent"));
            assertEquals(
                    Arrays.asList("link=abc&index=27&preload&stat", "link=abc&index=27&play"),
                    queries);
            try (android.database.Cursor row =
                    c.getContentResolver()
                            .query(
                                    saved,
                                    new String[] {
                                        "relative_path", "_size", "is_pending", "_display_name"
                                    },
                                    null,
                                    null,
                                    null)) {
                assertNotNull(row);
                assertTrue(row.moveToFirst());
                assertEquals("Download/Volna/", row.getString(0));
                assertTrue(row.getLong(1) >= 96000 * 6 * 3);
                assertEquals(0, row.getInt(2));
                assertTrue(row.getString(3), row.getString(3).endsWith(".mkv"));
            }
            try (InputStream data = c.getContentResolver().openInputStream(saved)) {
                Files.copy(data, mkv.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            }
            MediaInformation info = MkvExport.metadata(mkv.getAbsolutePath());
            assertEquals(1, info.getStreams().size());
            assertEquals("96000", MkvExport.audio(info).getSampleRate());
            JSONObject fields =
                    Lossless.probeStream(new URL(base + "test.mkv?index=1&play"), "matroska");
            assertEquals(6, fields.getInt("channels"));
            assertEquals(96000, fields.getInt("hz"));
            assertEquals("pcm_s24le", fields.getString("codec"));
            FFmpegSession decoded =
                    FFmpegKit.executeWithArguments(
                            new String[] {
                                "-y",
                                "-i",
                                mkv.getPath(),
                                "-map",
                                "0:a:0",
                                "-c:a",
                                "pcm_s24le",
                                "-f",
                                "s24le",
                                raw.getPath()
                            });
            assertTrue(ReturnCode.isSuccess(decoded.getReturnCode()));
            // The test fixture has different signed impulses on each of the six channels.
            byte[] expected = new byte[96000 * 6 * 3];
            for (int ch = 0; ch < 6; ch++)
                for (int i = 0; i < 5; i++) {
                    int k = ((100 + i * 16000 + ch * 185) * 6 + ch) * 3;
                    int value = (ch + 1) * 897329 * (i % 2 == 0 ? 1 : -1);
                    for (int byteNo = 0; byteNo < 3; byteNo++)
                        expected[k + byteNo] = (byte) (value >> (8 * byteNo));
                }
            assertArrayEquals(expected, Files.readAllBytes(raw.toPath()));

            // Cancel during the stream request, after the temporary file was created.
            TransferJob aborted = new TransferJob(args);
            cancelOnRead.set(aborted);
            try {
                aborted.execute(c, () -> fail("Cancelled export was published"));
                fail("Expected cancellation");
            } catch (java.util.concurrent.CancellationException | IOException expectedCancel) {
                assertTrue(aborted.isCancelled());
                assertNull(cancelOnRead.get());
                assertEquals(0, aborted.snapshot().getJSONArray("saved").length());
            }
            assertEquals(
                    0,
                    dir.listFiles(
                                    file ->
                                            file.getName().startsWith("volna-")
                                                    && file.getName().endsWith(".part"))
                            .length);
        } finally {
            if (saved != null) c.getContentResolver().delete(saved, null, null);
            mkv.delete();
            raw.delete();
            stream.stop();
        }
    }
}
