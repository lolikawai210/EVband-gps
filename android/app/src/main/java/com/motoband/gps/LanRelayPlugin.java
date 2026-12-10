package com.motoband.gps;

import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lightweight RFC 6455 WebSocket broadcast relay for offline Wi-Fi Hotspot / LAN PTT.
 */
@CapacitorPlugin(name = "LanRelay")
public class LanRelayPlugin extends Plugin {

    private static final String WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private ServerSocket serverSocket;
    private ExecutorService executor;
    private final Set<ClientSession> clients = ConcurrentHashMap.newKeySet();
    private volatile boolean running = false;
    private int currentPort = 8765;

    @PluginMethod
    public void startServer(PluginCall call) {
        Integer portObj = call.getInt("port", 8765);
        int port = portObj != null ? portObj : 8765;
        if (running && currentPort == port) {
            call.resolve(buildStatus());
            return;
        }
        stopInternal();

        try {
            serverSocket = new ServerSocket(port);
            currentPort = port;
            running = true;
            executor = Executors.newCachedThreadPool();
            executor.submit(this::acceptLoop);
            call.resolve(buildStatus());
        } catch (IOException e) {
            running = false;
            call.reject("Khong mo duoc LAN server: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        stopInternal();
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatus());
    }

    @Override
    protected void handleOnDestroy() {
        stopInternal();
        super.handleOnDestroy();
    }

    private void stopInternal() {
        running = false;
        for (ClientSession c : clients) {
            c.close();
        }
        clients.clear();
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {}
            serverSocket = null;
        }
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
    }

    private void acceptLoop() {
        while (running && serverSocket != null && !serverSocket.isClosed()) {
            try {
                Socket socket = serverSocket.accept();
                socket.setTcpNoDelay(true);
                ClientSession session = new ClientSession(socket);
                if (executor != null && !executor.isShutdown()) {
                    executor.submit(session::run);
                }
            } catch (IOException ignored) {
                if (!running) break;
            }
        }
    }

    private JSObject buildStatus() {
        JSObject ret = new JSObject();
        ret.put("running", running);
        ret.put("port", currentPort);
        ret.put("clients", clients.size());
        JSArray ips = new JSArray();
        for (String ip : getLocalIpv4Addresses()) {
            ips.put(ip);
        }
        ret.put("ips", ips);
        return ret;
    }

    private static java.util.List<String> getLocalIpv4Addresses() {
        java.util.List<String> list = new java.util.ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress addr : Collections.list(ni.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        list.add(addr.getHostAddress());
                    }
                }
            }
        } catch (Exception ignored) {}
        return list;
    }

    private void broadcastText(ClientSession sender, String text) {
        byte[] payload = text.getBytes(StandardCharsets.UTF_8);
        for (ClientSession client : clients) {
            if (client != sender) {
                client.sendFrame(0x1, payload);
            }
        }
    }

    private class ClientSession {
        private final Socket socket;
        private InputStream in;
        private OutputStream out;

        ClientSession(Socket socket) {
            this.socket = socket;
        }

        void run() {
            try {
                in = socket.getInputStream();
                out = socket.getOutputStream();
                if (!performHandshake()) {
                    close();
                    return;
                }
                clients.add(this);
                readFrames();
            } catch (Exception ignored) {
            } finally {
                clients.remove(this);
                close();
            }
        }

        private boolean performHandshake() throws Exception {
            ByteArrayOutputStream headerBuf = new ByteArrayOutputStream();
            int prev3 = 0, prev2 = 0, prev1 = 0;
            int b;
            while ((b = in.read()) != -1) {
                headerBuf.write(b);
                if (prev3 == '\r' && prev2 == '\n' && prev1 == '\r' && b == '\n') {
                    break;
                }
                prev3 = prev2;
                prev2 = prev1;
                prev1 = b;
                if (headerBuf.size() > 8192) return false;
            }
            String req = headerBuf.toString(StandardCharsets.UTF_8.name());
            String wsKey = null;
            for (String line : req.split("\r\n")) {
                int colon = line.indexOf(':');
                if (colon > 0 && line.substring(0, colon).trim().equalsIgnoreCase("Sec-WebSocket-Key")) {
                    wsKey = line.substring(colon + 1).trim();
                    break;
                }
            }
            if (wsKey == null) return false;

            MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
            byte[] digest = sha1.digest((wsKey + WS_MAGIC).getBytes(StandardCharsets.UTF_8));
            String accept = Base64.encodeToString(digest, Base64.NO_WRAP);

            String resp =
                "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.flush();
            return true;
        }

        private void readFrames() throws IOException {
            ByteArrayOutputStream fragmented = new ByteArrayOutputStream();
            while (running && !socket.isClosed()) {
                int b1 = in.read();
                if (b1 == -1) break;
                int b2 = in.read();
                if (b2 == -1) break;

                boolean fin = (b1 & 0x80) != 0;
                int opcode = b1 & 0x0F;
                boolean masked = (b2 & 0x80) != 0;
                long len = b2 & 0x7F;

                if (len == 126) {
                    len = ((readByte() & 0xFF) << 8) | (readByte() & 0xFF);
                } else if (len == 127) {
                    len = 0;
                    for (int i = 0; i < 8; i++) {
                        len = (len << 8) | (readByte() & 0xFF);
                    }
                }
                if (len < 0 || len > 512 * 1024) break;

                byte[] mask = new byte[4];
                if (masked) {
                    readFully(mask);
                }
                byte[] data = new byte[(int) len];
                readFully(data);
                if (masked) {
                    for (int i = 0; i < data.length; i++) {
                        data[i] = (byte) (data[i] ^ mask[i % 4]);
                    }
                }

                if (opcode == 0x8) {
                    break;
                } else if (opcode == 0x9) {
                    sendFrame(0xA, data);
                } else if (opcode == 0x1 || opcode == 0x0) {
                    fragmented.write(data);
                    if (fin) {
                        String msg = new String(fragmented.toByteArray(), StandardCharsets.UTF_8);
                        fragmented.reset();
                        broadcastText(this, msg);
                    }
                }
            }
        }

        private int readByte() throws IOException {
            int r = in.read();
            if (r == -1) throw new EOFException();
            return r;
        }

        private void readFully(byte[] buf) throws IOException {
            int offset = 0;
            while (offset < buf.length) {
                int n = in.read(buf, offset, buf.length - offset);
                if (n == -1) throw new EOFException();
                offset += n;
            }
        }

        synchronized void sendFrame(int opcode, byte[] payload) {
            if (out == null || socket.isClosed()) return;
            try {
                out.write(0x80 | opcode);
                int len = payload.length;
                if (len <= 125) {
                    out.write(len);
                } else if (len <= 65535) {
                    out.write(126);
                    out.write((len >> 8) & 0xFF);
                    out.write(len & 0xFF);
                } else {
                    out.write(127);
                    for (int i = 7; i >= 0; i--) {
                        out.write((int) ((len >> (8 * i)) & 0xFF));
                    }
                }
                out.write(payload);
                out.flush();
            } catch (IOException ignored) {
                close();
            }
        }

        void close() {
            try {
                socket.close();
            } catch (IOException ignored) {}
        }
    }
}
