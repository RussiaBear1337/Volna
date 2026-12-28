package com.volna.music;

import android.content.Context;
import android.net.*;
import android.net.wifi.WifiManager;
import android.util.Xml;

import org.xmlpull.v1.XmlPullParser;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;

final class Renderer {
    final String name, service;
    final URL control;

    private Renderer(String name, String service, URL control) {
        this.name = name;
        this.service = service;
        this.control = control;
    }

    static InetAddress wifi(Context c) throws IOException {
        ConnectivityManager manager = c.getSystemService(ConnectivityManager.class);
        for (Network network : manager.getAllNetworks()) {
            NetworkCapabilities caps = manager.getNetworkCapabilities(network);
            LinkProperties props = manager.getLinkProperties(network);
            if (caps == null
                    || props == null
                    || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue;
            for (LinkAddress link : props.getLinkAddresses()) {
                InetAddress addr = link.getAddress();
                if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) return addr;
            }
        }
        throw new IOException("Подключите телефон и приёмник к одной сети Wi-Fi");
    }

    static Map<String, Renderer> discover(Context context) throws Exception {
        InetAddress local = wifi(context);
        WifiManager wifi = context.getApplicationContext().getSystemService(WifiManager.class);
        WifiManager.MulticastLock lock = wifi.createMulticastLock("Volna.MediaRenderer");
        Map<URL, InetAddress> descriptions = new LinkedHashMap<>();
        lock.acquire();
        try (MulticastSocket socket = new MulticastSocket(new InetSocketAddress(local, 0))) {
            socket.setNetworkInterface(NetworkInterface.getByInetAddress(local));
            socket.setTimeToLive(2);
            socket.setSoTimeout(250);
            for (String type : new String[] {"device:MediaRenderer:1", "service:AVTransport:1"}) {
                byte[] query =
                        ("M-SEARCH * HTTP/1.1\r\n"
                             + "HOST: 239.255.255.250:1900\r\n"
                             + "MAN: \"ssdp:discover\"\r\n"
                             + "MX: 1\r\n"
                             + "ST: urn:schemas-upnp-org:"
                                        + type
                                        + "\r\n\r\n")
                                .getBytes(StandardCharsets.US_ASCII);
                socket.send(
                        new DatagramPacket(
                                query,
                                query.length,
                                InetAddress.getByName("239.255.255.250"),
                                1900));
            }
            long deadline = android.os.SystemClock.elapsedRealtime() + 1850;
            Pattern location = Pattern.compile("(?im)^location:\\s*(https?://[^\\s]+)");
            while (android.os.SystemClock.elapsedRealtime() < deadline
                    && descriptions.size() < 24) {
                DatagramPacket p = new DatagramPacket(new byte[8192], 8192);
                try {
                    socket.receive(p);
                } catch (SocketTimeoutException timeout) {
                    continue;
                }
                String reply = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                Matcher m = location.matcher(reply);
                if (!m.find() || !p.getAddress().isSiteLocalAddress()) continue;
                try {
                    URL u = new URL(m.group(1));
                    if (p.getAddress().getHostAddress().equals(u.getHost())
                            && u.getUserInfo() == null) descriptions.put(u, p.getAddress());
                } catch (MalformedURLException ignored) {
                }
            }
        } finally {
            lock.release();
        }
        Map<String, Renderer> devices = new ConcurrentHashMap<>();
        ExecutorService workers = Executors.newFixedThreadPool(5);
        for (URL location : descriptions.keySet())
            workers.submit(
                    () -> {
                        try {
                            Renderer r = describe(location);
                            if (r != null) devices.put(r.control.toString(), r);
                        } catch (Exception ignored) {
                            /* A device without AVTransport cannot play this URL. */
                        }
                    });
        workers.shutdown();
        workers.awaitTermination(2500, TimeUnit.MILLISECONDS);
        workers.shutdownNow();
        return new LinkedHashMap<>(devices);
    }

    static Renderer describe(URL location) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) location.openConnection();
        conn.setConnectTimeout(1200);
        conn.setReadTimeout(1500);
        conn.setInstanceFollowRedirects(false);
        try (InputStream in = conn.getInputStream()) {
            XmlPullParser xml = Xml.newPullParser();
            xml.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false);
            xml.setInput(in, null);
            String name = location.getHost(), type = "", path = "";
            URL base = location;
            for (int event = xml.next(); event != XmlPullParser.END_DOCUMENT; event = xml.next()) {
                if (event == XmlPullParser.START_TAG) {
                    switch (xml.getName()) {
                        case "friendlyName":
                            name = xml.nextText().trim();
                            break;
                        case "URLBase":
                            base = new URL(location, xml.nextText().trim());
                            break;
                        case "service":
                            type = "";
                            path = "";
                            break;
                        case "serviceType":
                            type = xml.nextText().trim();
                            break;
                        case "controlURL":
                            path = xml.nextText().trim();
                            break;
                    }
                } else if (event == XmlPullParser.END_TAG
                        && "service".equals(xml.getName())
                        && type.matches("urn:schemas-upnp-org:service:AVTransport:[0-9]+")
                        && !path.isEmpty()) {
                    URL url = new URL(base, path);
                    if (location.getHost().equals(url.getHost())
                            && url.getProtocol().matches("https?")
                            && url.getUserInfo() == null) return new Renderer(name, type, url);
                }
            }
        } finally {
            conn.disconnect();
        }
        return null;
    }

    private static String esc(String s) {
        return android.text.TextUtils.htmlEncode(s);
    }

    private void send(String action, String body) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) control.openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(3000);
        conn.setReadTimeout(5000);
        conn.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
        conn.setRequestProperty("SOAPACTION", "\"" + service + "#" + action + "\"");
        String text =
                "<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope"
                    + " xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\""
                    + " s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><u:"
                        + action
                        + " xmlns:u=\""
                        + service
                        + "\"><InstanceID>0</InstanceID>"
                        + body
                        + "</u:"
                        + action
                        + "></s:Body></s:Envelope>";
        byte[] xml = text.getBytes(StandardCharsets.UTF_8);
        conn.setFixedLengthStreamingMode(xml.length);
        try {
            try (OutputStream out = conn.getOutputStream()) {
                out.write(xml);
            }
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300)
                throw new IOException(name + " не принял " + action + " (HTTP " + status + ")");
        } finally {
            conn.disconnect();
        }
    }

    void command(String action) throws IOException {
        if (!action.matches("Play|Pause|Stop")) throw new IOException("Неизвестная команда");
        send(action, "Play".equals(action) ? "<Speed>1</Speed>" : "");
    }

    void load(String url, String mime, String title, String artist, String image)
            throws IOException {
        String meta =
                "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\""
                    + " xmlns:dc=\"http://purl.org/dc/elements/1.1/\""
                    + " xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\"><item id=\"1\""
                    + " parentID=\"0\" restricted=\"1\"><dc:title>"
                        + esc(title)
                        + "</dc:title><upnp:artist>"
                        + esc(artist)
                        + "</upnp:artist><upnp:class>object.item.audioItem.musicTrack</upnp:class><upnp:albumArtURI>"
                        + esc(image)
                        + "</upnp:albumArtURI><res protocolInfo=\"http-get:*:"
                        + esc(mime)
                        + ":*\">"
                        + esc(url)
                        + "</res></item></DIDL-Lite>";
        String uri = "<CurrentURI>" + esc(url) + "</CurrentURI>";
        try {
            send(
                    "SetAVTransportURI",
                    uri + "<CurrentURIMetaData>" + esc(meta) + "</CurrentURIMetaData>");
        } catch (IOException unsupported) {
            send("SetAVTransportURI", uri + "<CurrentURIMetaData/>");
        }
        command("Play");
    }
}
