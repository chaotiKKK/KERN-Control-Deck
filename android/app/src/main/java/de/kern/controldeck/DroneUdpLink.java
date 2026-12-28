package de.kern.controldeck;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

/**
 * Direkter UDP-Link für die DrohnenPilot-WLAN-Profile.
 * Getrennt von der Chameleon-Bridge (ESP32 / WebSocket). Keine Chameleon-Steuerung.
 */
public final class DroneUdpLink implements AutoCloseable {

    public interface Listener {
        void onEntries(List<Map<String, Object>> entries);
    }

    private static final byte[] VIDEO_START = {0x42, 0x76};
    private static final byte[] VIDEO_STOP = {0x42, 0x77};
    private static final byte[] RCF_HANDSHAKE = {(byte) 0xcc, 0x5a, 0x01, (byte) 0x82, 0x02, 0x36, (byte) 0xb7};
    private static final byte[] HEARTBEAT = {0x01, 0x01};
    private static final byte[] RCF_EXIT = {0x08, 0x01};
    private static final int MAX_HEX_BYTES = 64;

    private static final class Info {
        final boolean rcFpv;
        final boolean pro;
        final boolean alt;

        Info(boolean rcFpv, boolean pro, boolean alt) {
            this.rcFpv = rcFpv;
            this.pro = pro;
            this.alt = alt;
        }
    }

    private static Info infoFor(String profile) {
        if (profile == null) return null;
        switch (profile) {
            case "rc-fpv-tc":
            case "rc-fpv-gl":
                return new Info(true, false, false);
            case "wifi-8k":
                return new Info(false, false, false);
            case "wifi-cam-alt":
                return new Info(false, false, true);
            case "rcfpv-pro":
                return new Info(false, true, false);
            default:
                return null;
        }
    }

    static String hex(byte[] data) {
        StringBuilder text = new StringBuilder();
        int count = Math.min(data.length, MAX_HEX_BYTES);
        for (int i = 0; i < count; i++) {
            if (i > 0) text.append(' ');
            text.append(String.format(java.util.Locale.ROOT, "%02X", data[i] & 0xFF));
        }
        return text.toString();
    }

    private final Listener listener;
    private final ArrayDeque<Map<String, Object>> queue = new ArrayDeque<>();
    private final Object queueLock = new Object();

    private volatile Info info;
    private volatile InetAddress target;
    private volatile String targetAddress = "";
    private volatile int controlPort;
    private volatile int videoPort;
    private volatile boolean running;
    private volatile long startedAt;
    private volatile long lastHandshakeAt;

    private DatagramSocket control;
    private DatagramSocket video;
    private Thread controlReceiver;
    private Thread videoReceiver;
    private ScheduledExecutorService scheduler;
    private int localControlPort = -1;
    private int localVideoPort = -1;

    public DroneUdpLink(Listener listener) {
        this.listener = listener;
    }

    public int[] start(String host, String profile, int controlPort, int videoPort) throws IOException {
        Info selected = infoFor(profile);
        if (selected == null) throw new IOException("Unbekanntes WLAN-Profil.");
        if (host == null || host.trim().isEmpty()) throw new IOException("Ungültige Zieladresse.");
        if (controlPort < 1 || controlPort > 65535 || videoPort < 1 || videoPort > 65535) {
            throw new IOException("Ungültiger Port (1–65535).");
        }
        close();

        InetAddress target;
        try {
            target = InetAddress.getByName(host.trim());
        } catch (Exception error) {
            throw new IOException("Zieladresse nicht auflösbar: " + host);
        }

        this.info = selected;
        this.target = target;
        this.targetAddress = target.getHostAddress();
        this.controlPort = controlPort;
        this.videoPort = videoPort;
        this.startedAt = System.currentTimeMillis();
        this.lastHandshakeAt = 0;
        this.running = true;

        DatagramSocket controlSocket = null;
        DatagramSocket videoSocket = null;
        try {
            controlSocket = new DatagramSocket(null);
            controlSocket.setReuseAddress(false);
            controlSocket.bind(new InetSocketAddress(selected.pro ? 7060 : 0));
            controlSocket.setSoTimeout(250);
            localControlPort = controlSocket.getLocalPort();

            if (!selected.rcFpv) {
                videoSocket = new DatagramSocket(null);
                videoSocket.setReuseAddress(false);
                videoSocket.bind(new InetSocketAddress(selected.pro ? 7070 : 0));
                videoSocket.setSoTimeout(250);
                try {
                    videoSocket.setReceiveBufferSize(512 * 1024);
                } catch (SocketException ignored) {
                    // Die Standardgröße reicht für die Diagnose ebenfalls.
                }
                localVideoPort = videoSocket.getLocalPort();
            }

            this.control = controlSocket;
            this.video = videoSocket;

            scheduler = Executors.newSingleThreadScheduledExecutor(new ThreadFactory() {
                @Override
                public Thread newThread(Runnable runnable) {
                    Thread thread = new Thread(runnable, "DroneUdp-Timer");
                    thread.setDaemon(true);
                    return thread;
                }
            });

            startReceivers(selected);

            scheduler.scheduleAtFixedRate(this::flush, 100, 100, TimeUnit.MILLISECONDS);

            if (selected.rcFpv) {
                sendControl(HEARTBEAT);
                scheduler.scheduleAtFixedRate(() -> {
                    if (!running) return;
                    try {
                        sendControl(HEARTBEAT);
                    } catch (IOException error) {
                        addSystemEntry("Heartbeat fehlgeschlagen: " + error.getMessage());
                    }
                }, 1000, 1000, TimeUnit.MILLISECONDS);
            } else if (selected.pro) {
                for (int i = 0; i < 3; i++) {
                    sendVideo(RCF_HANDSHAKE, videoPort);
                }
            } else {
                sendVideo(VIDEO_START, videoPort);
                lastHandshakeAt = System.currentTimeMillis();
                scheduler.scheduleAtFixedRate(() -> {
                    if (!running) return;
                    long now = System.currentTimeMillis();
                    boolean opening = now - startedAt < 1000;
                    if (opening && now - lastHandshakeAt >= 150) {
                        sendHandshake();
                    } else if (selected.alt && now - lastHandshakeAt >= 1000) {
                        sendHandshake();
                    }
                }, 150, 150, TimeUnit.MILLISECONDS);
            }

            return new int[] {localControlPort, localVideoPort};
        } catch (IOException | RuntimeException error) {
            closeSockets();
            running = false;
            shutdownScheduler();
            if (error instanceof SocketException && error.getMessage() != null && error.getMessage().toLowerCase().contains("in use")) {
                throw new IOException("Lokaler UDP-Port ist bereits belegt.");
            }
            throw error;
        }
    }

    private void startReceivers(Info selected) {
        controlReceiver = new Thread(() -> receiveLoop(control, selected, false), "DroneUdp-Control");
        controlReceiver.setDaemon(true);
        controlReceiver.start();
        if (video != null) {
            videoReceiver = new Thread(() -> receiveLoop(video, selected, true), "DroneUdp-Video");
            videoReceiver.setDaemon(true);
            videoReceiver.start();
        }
    }

    private void receiveLoop(DatagramSocket socket, Info selected, boolean isVideo) {
        byte[] buffer = new byte[65507];
        while (running && socket != null && !socket.isClosed()) {
            try {
                DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                socket.receive(packet);
                if (!running) return;
                int expectedPort = isVideo ? videoPort : controlPort;
                if (packet.getLength() <= 0) continue;
                if (!packet.getAddress().equals(target)) continue;
                if (packet.getPort() != expectedPort) continue;
                byte[] data = java.util.Arrays.copyOf(packet.getData(), packet.getLength());
                record("rx", isVideo ? "video" : "control", socket.getLocalPort(), targetAddress + ":" + packet.getPort(), data);
            } catch (SocketTimeoutException ignored) {
                // Zeitüberschreitung erlaubt einen sauberen Abbau über close().
            } catch (IOException error) {
                if (running) addSystemEntry((isVideo ? "Videokanal: " : "Steuerkanal: ") + error.getMessage());
                return;
            }
        }
    }

    private void sendHandshake() {
        try {
            sendVideo(VIDEO_START, videoPort);
            lastHandshakeAt = System.currentTimeMillis();
        } catch (IOException error) {
            addSystemEntry("Handshake fehlgeschlagen: " + error.getMessage());
        }
    }

    public void send(byte[] packet) throws IOException {
        if (!running || control == null || target == null) throw new IOException("Keine WLAN-Verbindung.");
        if (packet == null || packet.length == 0) throw new IOException("Leeres Paket.");
        sendControl(packet);
    }

    private void sendControl(byte[] packet) throws IOException {
        DatagramSocket socket = control;
        if (socket == null) throw new IOException("Steuerkanal ist geschlossen.");
        socket.send(new DatagramPacket(packet, packet.length, target, controlPort));
        record("tx", "control", socket.getLocalPort(), targetAddress + ":" + controlPort, packet);
    }

    private void sendVideo(byte[] packet, int port) throws IOException {
        DatagramSocket socket = video;
        if (socket == null) throw new IOException("Videokanal ist geschlossen.");
        socket.send(new DatagramPacket(packet, packet.length, target, port));
        record("tx", "video", socket.getLocalPort(), targetAddress + ":" + port, packet);
    }

    private void record(String dir, String channel, int localPort, String remote, byte[] data) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("time", System.currentTimeMillis());
        entry.put("dir", dir);
        entry.put("channel", channel);
        entry.put("local", "lokal:" + localPort);
        entry.put("remote", remote);
        entry.put("hex", hex(data));
        entry.put("length", data.length);
        entry.put("truncated", data.length > MAX_HEX_BYTES);
        synchronized (queueLock) {
            queue.add(entry);
            if (queue.size() > 3000) queue.pollFirst();
        }
    }

    private void addSystemEntry(String note) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("time", System.currentTimeMillis());
        entry.put("dir", "sys");
        entry.put("channel", "control");
        entry.put("local", "");
        entry.put("remote", "");
        entry.put("hex", "");
        entry.put("length", 0);
        entry.put("note", note);
        synchronized (queueLock) {
            queue.add(entry);
        }
    }

    private void flush() {
        if (listener == null) return;
        List<Map<String, Object>> batch = new ArrayList<>();
        synchronized (queueLock) {
            while (!queue.isEmpty() && batch.size() < 500) batch.add(queue.pollFirst());
        }
        if (!batch.isEmpty()) {
            try {
                listener.onEntries(batch);
            } catch (RuntimeException ignored) {
                // Der Empfänger kann bereits geschlossen sein.
            }
        }
    }

    private void shutdownScheduler() {
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
    }

    private void closeSockets() {
        if (video != null && !video.isClosed()) {
            try {
                video.close();
            } catch (RuntimeException ignored) {
                // ignorieren
            }
        }
        if (control != null && !control.isClosed()) {
            try {
                control.close();
            } catch (RuntimeException ignored) {
                // ignorieren
            }
        }
        control = null;
        video = null;
    }

    @Override
    public void close() {
        Info selected = info;
        boolean wasRunning = running;
        running = false;
        shutdownScheduler();
        if (wasRunning && selected != null && target != null) {
            try {
                if (selected.rcFpv && control != null) {
                    control.send(new DatagramPacket(RCF_EXIT, RCF_EXIT.length, target, controlPort));
                    record("tx", "control", control.getLocalPort(), targetAddress + ":" + controlPort, RCF_EXIT);
                } else if (!selected.pro && video != null) {
                    video.send(new DatagramPacket(VIDEO_STOP, VIDEO_STOP.length, target, videoPort));
                    record("tx", "video", video.getLocalPort(), targetAddress + ":" + videoPort, VIDEO_STOP);
                }
                // Kurz warten, damit das Abschlusspaket den Socket vor dem Schließen verlässt.
                try {
                    Thread.sleep(80);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
            } catch (IOException ignored) {
                // Beim Trennen darf ein fehlgeschlagenes Abschlusspaket den Abbau nicht blockieren.
            }
        }
        closeSockets();
        try {
            if (controlReceiver != null) controlReceiver.join(400);
            if (videoReceiver != null) videoReceiver.join(400);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        controlReceiver = null;
        videoReceiver = null;
        flush();
        info = null;
        target = null;
        targetAddress = "";
    }
}
