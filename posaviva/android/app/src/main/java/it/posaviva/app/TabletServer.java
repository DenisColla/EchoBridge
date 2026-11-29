package it.posaviva.app;

import android.util.Log;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;

/**
 * "Invia al tablet": a tiny HTTP server on the local network (Wi-Fi or the phone's hotspot)
 * that serves the files staged in cache/tablet as a simple page with download links, so a
 * tablet on the same network opens it in any browser (the app shows the URL as a QR code).
 *
 * - Read only, GET only; one short-lived thread per request (at most a few at a time).
 * - Every URL carries a random token: /t/&lt;token&gt;/ (page), /t/&lt;token&gt;/f/&lt;name&gt;
 *   (file, inline) and ?dl=1 (download). Anything else answers 404.
 * - Bound to the LAN address only (never to mobile data interfaces), stopped when the
 *   dialog closes or the activity is destroyed ({@link #stopAll()}).
 */
final class TabletServer {
    private static final String TAG = "PosaViva";
    private static final int PREFERRED_PORT = 8765;
    private static final int MAX_CLIENTS = 6;
    private static TabletServer current;

    private final File dir;
    private ServerSocket server;
    private volatile boolean running;
    private String token;
    private String url;
    private int clients;

    private TabletServer(File dir) {
        this.dir = dir;
    }

    static synchronized TabletServer get(File dir) {
        if (current == null) current = new TabletServer(dir);
        return current;
    }

    static synchronized void stopAll() {
        if (current != null) current.stop();
    }

    /** Starts (or keeps) the server. -> page URL. Throws with "no_network" without a LAN address. */
    synchronized String start() throws IOException {
        if (running && server != null && !server.isClosed()) return url;
        InetAddress addr = lanAddress();
        if (addr == null) throw new IOException("no_network");
        token = randomToken();
        ServerSocket s = new ServerSocket();
        s.setReuseAddress(true);
        try {
            s.bind(new InetSocketAddress(addr, PREFERRED_PORT), 8);
        } catch (IOException busy) {
            s.close();
            s = new ServerSocket();
            s.bind(new InetSocketAddress(addr, 0), 8);
        }
        server = s;
        running = true;
        url = "http://" + addr.getHostAddress() + ":" + s.getLocalPort() + "/t/" + token + "/";
        final ServerSocket ss = s;
        Thread t = new Thread(() -> loop(ss), "PosaViva-tablet");
        t.setDaemon(true);
        t.start();
        return url;
    }

    synchronized void stop() {
        running = false;
        if (server != null) {
            try {
                server.close();
            } catch (IOException ignored) {
                // closing anyway
            }
            server = null;
        }
        url = null;
    }

    private void loop(ServerSocket ss) {
        while (running && !ss.isClosed()) {
            try {
                final Socket c = ss.accept();
                synchronized (this) {
                    if (clients >= MAX_CLIENTS) {
                        c.close();
                        continue;
                    }
                    clients++;
                }
                Thread t = new Thread(() -> {
                    try {
                        handle(c);
                    } finally {
                        synchronized (TabletServer.this) {
                            clients--;
                        }
                    }
                }, "PosaViva-tablet-req");
                t.setDaemon(true);
                t.start();
            } catch (IOException e) {
                if (running) Log.w(TAG, "tablet server accept failed", e);
            }
        }
    }

    private void handle(Socket c) {
        try (Socket sock = c) {
            sock.setSoTimeout(15000);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            String line = readLine(in);
            // skip the headers
            for (String h = readLine(in); h != null && !h.isEmpty(); h = readLine(in)) { /* ignore */ }
            OutputStream out = sock.getOutputStream();
            if (line == null) return;
            String[] parts = line.split(" ");
            if (parts.length < 2 || !("GET".equals(parts[0]) || "HEAD".equals(parts[0]))) {
                send(out, 405, "text/plain; charset=utf-8", "Metodo non consentito".getBytes(StandardCharsets.UTF_8), null, true);
                return;
            }
            boolean head = "HEAD".equals(parts[0]);
            String path = parts[1];
            boolean download = false;
            int q = path.indexOf('?');
            if (q >= 0) {
                download = path.substring(q + 1).contains("dl=1");
                path = path.substring(0, q);
            }
            String base = "/t/" + token + "/";
            if (path.equals(base) || path.equals(base.substring(0, base.length() - 1))) {
                send(out, 200, "text/html; charset=utf-8", page().getBytes(StandardCharsets.UTF_8), null, !head);
                return;
            }
            if (path.startsWith(base + "f/")) {
                String name = path.substring((base + "f/").length());
                File f = safeFile(name);
                if (f != null) {
                    sendFile(out, f, download, head);
                    return;
                }
            }
            send(out, 404, "text/plain; charset=utf-8", "Non trovato".getBytes(StandardCharsets.UTF_8), null, !head);
        } catch (IOException e) {
            Log.w(TAG, "tablet request failed", e);
        }
    }

    private File safeFile(String name) {
        if (name.isEmpty() || !name.matches("[A-Za-z0-9._-]+") || name.startsWith(".")) return null;
        File f = new File(dir, name);
        return f.isFile() ? f : null;
    }

    private List<File> files() {
        File[] list = dir.listFiles();
        if (list == null) return Collections.emptyList();
        List<File> out = new ArrayList<>(Arrays.asList(list));
        out.removeIf(f -> !f.isFile() || !f.getName().matches("[A-Za-z0-9._-]+"));
        Collections.sort(out, (a, b) -> a.getName().compareTo(b.getName()));
        return out;
    }

    private String page() {
        StringBuilder b = new StringBuilder(2048);
        b.append("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\">")
                .append("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">")
                .append("<title>PosaViva · reference</title><style>")
                .append("body{margin:0;font:16px/1.4 system-ui,sans-serif;background:#1d1f24;color:#eceff4}")
                .append("header{padding:18px 20px;background:#2a2c33}h1{margin:0;font-size:20px}p{margin:4px 0 0;color:#aab}")
                .append("main{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;padding:20px}")
                .append(".c{background:#2a2c33;border-radius:12px;overflow:hidden}")
                .append(".c img{display:block;width:100%;height:220px;object-fit:contain;")
                .append("background:repeating-conic-gradient(#3a3d45 0 25%,#30333a 0 50%) 0 0/20px 20px}")
                .append(".m{padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px}")
                .append(".n{font-size:14px;word-break:break-all}.s{color:#aab;font-size:12px}")
                .append("a.b{display:inline-block;min-height:44px;line-height:44px;padding:0 16px;border-radius:10px;")
                .append("background:#e07a3f;color:#fff;text-decoration:none;font-weight:600;white-space:nowrap}")
                .append("</style></head><body><header><h1>PosaViva</h1><p>Tocca un'immagine per aprirla, «Scarica» per salvarla sul tablet.</p></header><main>");
        List<File> list = files();
        if (list.isEmpty()) b.append("<p style=\"padding:20px\">Nessun file da inviare.</p>");
        for (File f : list) {
            String n = f.getName();
            String href = "f/" + n;
            boolean image = n.toLowerCase(Locale.ROOT).matches(".*\\.(png|jpe?g|webp)$");
            b.append("<div class=\"c\">");
            if (image) b.append("<a href=\"").append(href).append("\"><img src=\"").append(href).append("\" alt=\"\"></a>");
            b.append("<div class=\"m\"><div><div class=\"n\">").append(n).append("</div><div class=\"s\">")
                    .append(size(f.length())).append("</div></div><a class=\"b\" href=\"").append(href)
                    .append("?dl=1\" download=\"").append(n).append("\">Scarica</a></div></div>");
        }
        b.append("</main></body></html>");
        return b.toString();
    }

    private static String size(long n) {
        if (n < 1024) return n + " B";
        if (n < 1024 * 1024) return String.format(Locale.ITALY, "%.0f KB", n / 1024.0);
        return String.format(Locale.ITALY, "%.1f MB", n / (1024.0 * 1024.0));
    }

    private static String mime(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".json") || n.endsWith(".posaviva")) return "application/json";
        return "application/octet-stream";
    }

    private static void sendFile(OutputStream out, File f, boolean download, boolean head) throws IOException {
        String disp = (download ? "attachment" : "inline") + "; filename=\"" + f.getName() + "\"";
        String hdr = "HTTP/1.1 200 OK\r\nContent-Type: " + mime(f.getName()) + "\r\nContent-Length: " + f.length()
                + "\r\nContent-Disposition: " + disp + "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        if (!head) {
            try (InputStream in = new FileInputStream(f)) {
                byte[] buf = new byte[64 * 1024];
                for (int r = in.read(buf); r > 0; r = in.read(buf)) out.write(buf, 0, r);
            }
        }
        out.flush();
    }

    private static void send(OutputStream out, int code, String type, byte[] body, String extra, boolean withBody) throws IOException {
        String status = code == 200 ? "OK" : code == 404 ? "Not Found" : "Method Not Allowed";
        String hdr = "HTTP/1.1 " + code + " " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.length
                + "\r\nCache-Control: no-store\r\nConnection: close\r\n" + (extra != null ? extra : "") + "\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        if (withBody) out.write(body);
        out.flush();
    }

    /** One request / header line (ASCII, at most 4 KB). */
    private static String readLine(InputStream in) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c = in.read(); c >= 0; c = in.read()) {
            if (c == '\n') return b.toString();
            if (c != '\r') b.append((char) c);
            if (b.length() > 4096) throw new IOException("line too long");
        }
        return b.length() > 0 ? b.toString() : null;
    }

    /** IPv4 address on the local network: Wi-Fi first, then the phone's hotspot, then any private LAN. */
    static InetAddress lanAddress() {
        InetAddress wifi = null, hotspot = null, other = null;
        try {
            Enumeration<NetworkInterface> it = NetworkInterface.getNetworkInterfaces();
            while (it != null && it.hasMoreElements()) {
                NetworkInterface ni = it.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName() == null ? "" : ni.getName().toLowerCase(Locale.ROOT);
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun")) continue; // mobile data, VPN
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                    if (name.startsWith("wlan") && wifi == null) wifi = a;
                    else if ((name.startsWith("ap") || name.startsWith("swlan") || name.contains("softap")) && hotspot == null) hotspot = a;
                    else if (other == null) other = a;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "network interfaces", e);
        }
        return wifi != null ? wifi : hotspot != null ? hotspot : other;
    }

    private static String randomToken() {
        byte[] b = new byte[6];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.US, "%02x", x));
        return s.toString();
    }
}
