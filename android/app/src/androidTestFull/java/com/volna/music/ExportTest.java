package com.volna.music;

import static org.junit.Assert.*;

import android.content.Context;
import android.graphics.*;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.antonkarpenko.ffmpegkit.*;

import fi.iki.elonen.NanoHTTPD;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.*;
import java.net.URL;
import java.nio.file.Files;

@RunWith(AndroidJUnit4.class)
public class ExportTest {
    @Test
    public void sixChannelsRemainBitExact() throws Exception {
        Context c = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir = c.getCacheDir();
        File flac = new File(dir, "test.flac"),
                art = new File(dir, "test.jpg"),
                mkv = new File(dir, "test.mkv");
        File raw = new File(dir, "test.raw");
        try {
            try (InputStream in =
                            InstrumentationRegistry.getInstrumentation()
                                    .getContext()
                                    .getAssets()
                                    .open("channel-test.flac");
                    FileOutputStream out = new FileOutputStream(flac)) {
                byte[] b = new byte[8192];
                int n;
                while ((n = in.read(b)) != -1) out.write(b, 0, n);
            }
            try (FileOutputStream out = new FileOutputStream(art)) {
                Bitmap.createBitmap(320, 320, Bitmap.Config.ARGB_8888)
                        .compress(Bitmap.CompressFormat.JPEG, 90, out);
            }
            Lossless.encode(flac, art, mkv, percent -> assertTrue(percent <= 100));
            assertEquals("96000", Lossless.audio(Lossless.metadata(mkv)).getSampleRate());
            // The same HTTP probe used with TorrServe must select the audio track, not video.
            byte[] video = Files.readAllBytes(mkv.toPath());
            NanoHTTPD stream =
                    new NanoHTTPD("127.0.0.1", 0) {
                        @Override
                        public Response serve(IHTTPSession request) {
                            return newFixedLengthResponse(
                                    Response.Status.OK,
                                    "video/x-matroska",
                                    new ByteArrayInputStream(video),
                                    video.length);
                        }
                    };
            stream.start();
            try {
                org.json.JSONObject fields =
                        Lossless.probeStream(
                                new URL(
                                        "http://127.0.0.1:"
                                                + stream.getListeningPort()
                                                + "/stream/test.mkv?index=1&play"),
                                "matroska");
                assertEquals(6, fields.getInt("channels"));
                assertEquals(96000, fields.getInt("hz"));
                assertEquals("pcm_s24le", fields.getString("codec"));
            } finally {
                stream.stop();
            }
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
            android.net.Uri uri =
                    MovieStore.publish(c, mkv, "Volna test", p -> assertTrue(p <= 100));
            try {
                assertTrue(uri.getPath().contains("/video/media/"));
                try (android.database.Cursor row =
                        c.getContentResolver()
                                .query(
                                        uri,
                                        new String[] {"relative_path", "_size", "is_pending"},
                                        null,
                                        null,
                                        null)) {
                    assertNotNull(row);
                    assertTrue(row.moveToFirst());
                    assertEquals("Movies/Volna/", row.getString(0));
                    assertEquals(mkv.length(), row.getLong(1));
                    assertEquals(0, row.getInt(2));
                }
            } finally {
                c.getContentResolver().delete(uri, null, null);
            }
        } finally {
            for (File f : new File[] {flac, art, mkv, raw}) f.delete();
        }
    }
}
