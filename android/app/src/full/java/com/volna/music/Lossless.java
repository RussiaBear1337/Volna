package com.volna.music;

import com.antonkarpenko.ffmpegkit.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;

import org.json.JSONObject;

import java.io.*;
import java.net.*;
import java.util.concurrent.*;

@CapacitorPlugin(name = "Lossless")
public final class Lossless extends Plugin {
    private final ExecutorService probes = Executors.newFixedThreadPool(2);

    // Only the audio stream is inspected. A container bitrate can include video and is not an audio
    // measurement.
    @PluginMethod
    public void inspect(PluginCall call) {
        probes.execute(
                () -> {
                    try {
                        URL url = new URL(call.getString("url", ""));
                        String demux = call.getString("demux", "");
                        call.resolve(probeStream(url, demux));
                    } catch (Exception | LinkageError e) {
                        call.reject("Профиль потока не определён");
                    }
                });
    }

    static JSObject probeStream(URL url, String demux) throws Exception {
        if (!url.getProtocol().matches("https?")
                || !url.getPath().contains("/stream/")
                || !demux.matches("mov|matroska|truehd|mlp|dts|eac3")) throw new IOException();
        FFprobeSession session =
                FFprobeKit.executeWithArguments(
                        new String[] {
                            "-v",
                            "error",
                            "-rw_timeout",
                            "4000000",
                            "-probesize",
                            "524288",
                            "-analyzeduration",
                            "1000000",
                            "-protocol_whitelist",
                            "http,https,tcp,tls",
                            "-f",
                            demux,
                            "-select_streams",
                            "a:0",
                            "-show_entries",
                            "stream=codec_name,profile,sample_rate,channels,bit_rate,bits_per_raw_sample:format=duration",
                            "-of",
                            "json",
                            "-i",
                            url.toString()
                        });
        if (!ReturnCode.isSuccess(session.getReturnCode())) throw new IOException();
        JSONObject json = new JSONObject(session.getOutput());
        JSONObject audio = json.getJSONArray("streams").getJSONObject(0);
        JSObject result = new JSObject();
        result.put("codec", audio.optString("codec_name"));
        result.put("profile", audio.optString("profile"));
        result.put("channels", audio.optInt("channels"));
        result.put("hz", audio.optInt("sample_rate"));
        result.put("bits", audio.optInt("bits_per_raw_sample"));
        result.put("kbps", audio.optLong("bit_rate") / 1000d);
        if (json.has("format"))
            result.put("duration", json.getJSONObject("format").optDouble("duration", 0));
        return result;
    }

    @Override
    protected void handleOnDestroy() {
        probes.shutdownNow();
    }
}
