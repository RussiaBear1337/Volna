package com.volna.music;

import android.content.Context;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;

import com.getcapacitor.PluginCall;

import fi.iki.elonen.NanoHTTPD;

import java.io.*;
import java.util.UUID;
import java.util.regex.*;

/** The only routes are the current artwork and, for offline playback, one selected track. */
final class CastSource extends NanoHTTPD {
    final String token = "/" + UUID.randomUUID();
    final Context context;
    final String mime, local, original;
    final byte[] art;
    final long length;
    String url, image;

    static String networkUrl(String original, String host) throws IOException {
        Uri uri = Uri.parse(original);
        String name = uri.getHost();
        if (name == null
                || uri.getScheme() == null
                || !uri.getScheme().matches("https?")
                || uri.getUserInfo() != null) throw new IOException("Нет ссылки на поток");
        if (name.matches("127\\.0\\.0\\.1|localhost|0\\.0\\.0\\.0|\\[::1\\]"))
            return uri.buildUpon()
                    .encodedAuthority(host + (uri.getPort() == -1 ? "" : ":" + uri.getPort()))
                    .build()
                    .toString();
        return original;
    }

    CastSource(Context c, PluginCall call, String host) throws IOException {
        super(host, 0);
        context = c;
        mime = call.getString("mime", "audio/flac");
        local = call.getString("local", "");
        original = call.getString("url", "");
        length = call.getData().optLong("bytes");
        if (!mime.matches("audio/[a-zA-Z0-9.+-]+")) throw new IOException("Некорректный формат");
        String cover = call.getString("cover", "");
        art = Base64.decode(cover.substring(cover.indexOf(',') + 1), Base64.DEFAULT);
        boolean file = !local.isEmpty() || original.matches("/demo/[0-2]\\.mp3");
        if (!file) {
            url = networkUrl(original, host);
            if ("url".equals(call.getString("mode"))) return;
        }
        start(10000, true);
        String root = "http://" + host + ":" + getListeningPort() + token;
        image = root + "/cover.jpg";
        if (file) url = root + "/audio";
    }

    @Override
    public Response serve(IHTTPSession request) {
        try {
            if (request.getMethod() != Method.GET && request.getMethod() != Method.HEAD)
                return missing();
            String path = request.getUri();
            Response response;
            if ((token + "/cover.jpg").equals(path)) {
                response =
                        newFixedLengthResponse(
                                Response.Status.OK,
                                "image/jpeg",
                                new ByteArrayInputStream(art),
                                art.length);
            } else if ((token + "/audio").equals(path)
                    && length > 0
                    && (!local.isEmpty() || original.matches("/demo/[0-2]\\.mp3"))) {
                long begin = 0, end = length - 1;
                String range = request.getHeaders().get("range");
                if (range != null) {
                    Matcher m = Pattern.compile("bytes=(\\d+)-(\\d*)").matcher(range);
                    if (!m.matches()) return missing();
                    begin = Long.parseLong(m.group(1));
                    if (!m.group(2).isEmpty()) end = Math.min(end, Long.parseLong(m.group(2)));
                    if (begin > end)
                        return newFixedLengthResponse(
                                Response.Status.RANGE_NOT_SATISFIABLE, "text/plain", "");
                }
                InputStream in =
                        local.isEmpty()
                                ? context.getAssets().open("public" + original)
                                : new ParcelFileDescriptor.AutoCloseInputStream(
                                        MusicStore.open(context, local));
                for (long left = begin; left > 0; ) {
                    long n = in.skip(left);
                    if (n <= 0) {
                        in.close();
                        return missing();
                    }
                    left -= n;
                }
                response =
                        newFixedLengthResponse(
                                range == null
                                        ? Response.Status.OK
                                        : Response.Status.PARTIAL_CONTENT,
                                mime,
                                in,
                                end - begin + 1);
                response.addHeader("Accept-Ranges", "bytes");
                if (range != null)
                    response.addHeader(
                            "Content-Range", "bytes " + begin + "-" + end + "/" + length);
            } else return missing();
            response.addHeader("Access-Control-Allow-Origin", "*");
            return response;
        } catch (Exception e) {
            return missing();
        }
    }

    private Response missing() {
        return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "");
    }
}
