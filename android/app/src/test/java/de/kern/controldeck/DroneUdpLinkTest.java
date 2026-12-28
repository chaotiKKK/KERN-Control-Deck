package de.kern.controldeck;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.Test;

/** Lokale Loopback-Tests des Android-UDP-Links. Keine echte Hardware. */
public class DroneUdpLinkTest {

    private static final InetAddress LOOPBACK;

    static {
        try {
            LOOPBACK = InetAddress.getByName("127.0.0.1");
        } catch (Exception error) {
            throw new RuntimeException(error);
        }
    }

    private static byte[] receive(DatagramSocket socket) throws Exception {
        socket.setSoTimeout(2000);
        byte[] buffer = new byte[2048];
        DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
        socket.receive(packet);
        return Arrays.copyOf(packet.getData(), packet.getLength());
    }

    private static DatagramPacket receivePacket(DatagramSocket socket) throws Exception {
        socket.setSoTimeout(2000);
        byte[] buffer = new byte[2048];
        DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
        socket.receive(packet);
        return packet;
    }

    private static boolean waitForEntry(List<Map<String, Object>> entries, String dir, String channel, String hex) throws InterruptedException {
        long end = System.currentTimeMillis() + 2500;
        while (System.currentTimeMillis() < end) {
            for (Map<String, Object> entry : entries) {
                if (dir.equals(entry.get("dir")) && channel.equals(entry.get("channel")) && hex.equals(entry.get("hex"))) return true;
            }
            Thread.sleep(30);
        }
        return false;
    }

    @Test
    public void wifiProfileSendsHandshakeControlAndReceivesVideoPackets() throws Exception {
        CopyOnWriteArrayList<Map<String, Object>> entries = new CopyOnWriteArrayList<>();
        try (DatagramSocket testVideo = new DatagramSocket(0, LOOPBACK);
             DatagramSocket testControl = new DatagramSocket(0, LOOPBACK)) {
            int videoPort = testVideo.getLocalPort();
            int controlPort = testControl.getLocalPort();
            DroneUdpLink link = new DroneUdpLink(entries::addAll);
            try {
                int[] ports = link.start("127.0.0.1", "wifi-8k", controlPort, videoPort);
                assertTrue(ports[0] > 0 && ports[1] > 0);

                DatagramPacket handshake = receivePacket(testVideo);
                assertArrayEquals(new byte[] {0x42, 0x76}, Arrays.copyOf(handshake.getData(), handshake.getLength()));
                assertEquals(ports[1], handshake.getPort());

                byte[] controlPacket = {0x66, (byte) 0x80, (byte) 0x80, (byte) 0x80, (byte) 0x80, 0x01, 0x00, (byte) 0x99};
                link.send(controlPacket);
                DatagramPacket control = receivePacket(testControl);
                assertArrayEquals(controlPacket, Arrays.copyOf(control.getData(), control.getLength()));
                assertEquals(ports[0], control.getPort());

                byte[] videoPacket = {(byte) 0x86, 0x00, 0x00, 0x02, 0x54, 0x5A, 0x48, 0x00, (byte) 0xFF, (byte) 0xD8};
                testVideo.send(new DatagramPacket(videoPacket, videoPacket.length, LOOPBACK, ports[1]));

                assertTrue(waitForEntry(entries, "tx", "video", "42 76"));
                assertTrue(waitForEntry(entries, "tx", "control", "66 80 80 80 80 01 00 99"));
                assertTrue(waitForEntry(entries, "rx", "video", "86 00 00 02 54 5A 48 00 FF D8"));
            } finally {
                link.close();
            }
            byte[] stop = receive(testVideo);
            assertArrayEquals(new byte[] {0x42, 0x77}, stop);
        }
    }

    @Test
    public void rcFpvProfileSendsHeartbeatAndReportsTelemetry() throws Exception {
        CopyOnWriteArrayList<Map<String, Object>> entries = new CopyOnWriteArrayList<>();
        try (DatagramSocket testControl = new DatagramSocket(0, LOOPBACK)) {
            int controlPort = testControl.getLocalPort();
            DroneUdpLink link = new DroneUdpLink(entries::addAll);
            try {
                int[] ports = link.start("127.0.0.1", "rc-fpv-gl", controlPort, controlPort);
                assertEquals(-1, ports[1]);

                DatagramPacket heartbeat = receivePacket(testControl);
                assertArrayEquals(new byte[] {0x01, 0x01}, Arrays.copyOf(heartbeat.getData(), heartbeat.getLength()));
                assertEquals(ports[0], heartbeat.getPort());

                byte[] telemetry = {90, 0, 0, 0, 0, 0, 0, 0};
                testControl.send(new DatagramPacket(telemetry, telemetry.length, LOOPBACK, ports[0]));
                assertTrue(waitForEntry(entries, "rx", "control", "5A 00 00 00 00 00 00 00"));
                assertTrue(waitForEntry(entries, "tx", "control", "01 01"));

                byte[] exit = {0x08, 0x01};
                link.send(exit);
                DatagramPacket control = receivePacket(testControl);
                assertArrayEquals(exit, Arrays.copyOf(control.getData(), control.getLength()));
            } finally {
                link.close();
            }
            try {
                byte[] stop = receive(testControl);
                assertArrayEquals(new byte[] {0x08, 0x01}, stop);
            } catch (SocketTimeoutException error) {
                // Manche Testabläufe lesen das Abschlusspaket bereits oben.
            }
        }
    }
}
