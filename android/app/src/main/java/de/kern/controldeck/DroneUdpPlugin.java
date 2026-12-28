package de.kern.controldeck;

import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Capacitor-Brücke für den getrennten DrohnenPilot-WLAN-Link.
 * Keine Verbindung zur Chameleon-Bridge.
 */
@CapacitorPlugin(name = "DroneUdp")
public class DroneUdpPlugin extends Plugin {

    private final Object lock = new Object();
    private final List<Map<String, Object>> pending = new ArrayList<>();
    private DroneUdpLink link;
    private Handler handler;
    private boolean flushScheduled;

    private final Runnable flushRunnable = new Runnable() {
        @Override
        public void run() {
            List<Map<String, Object>> batch;
            synchronized (pending) {
                flushScheduled = false;
                if (pending.isEmpty()) return;
                batch = new ArrayList<>(pending);
                pending.clear();
            }
            if (!hasListeners("packet")) return;
            JSONArray entries = new JSONArray();
            for (Map<String, Object> item : batch) {
                JSONObject entry = new JSONObject();
                try {
                    for (Map.Entry<String, Object> field : item.entrySet()) {
                        entry.put(field.getKey(), field.getValue());
                    }
                } catch (Exception ignored) {
                    // Einzelne Felder sind bereits geprüft.
                }
                entries.put(entry);
            }
            JSObject data = new JSObject();
            data.put("entries", entries);
            notifyListeners("packet", data);
        }
    };

    @Override
    public void load() {
        handler = new Handler(Looper.getMainLooper());
    }

    private void queueEntries(List<Map<String, Object>> entries) {
        if (handler == null) return;
        synchronized (pending) {
            pending.addAll(entries);
            if (pending.size() > 3000) {
                pending.subList(0, pending.size() - 3000).clear();
            }
            if (flushScheduled) return;
            flushScheduled = true;
        }
        handler.postDelayed(flushRunnable, 100);
    }

    @PluginMethod
    public void start(PluginCall call) {
        String host = call.getString("host");
        String profile = call.getString("profile");
        Integer controlPort = call.getInt("controlPort");
        Integer videoPort = call.getInt("videoPort");
        if (host == null || host.trim().isEmpty() || profile == null || controlPort == null || videoPort == null) {
            call.reject("Ungültige Verbindungsdaten.");
            return;
        }
        DroneUdpLink candidate = new DroneUdpLink(this::queueEntries);
        int[] ports;
        try {
            ports = candidate.start(host, profile, controlPort, videoPort);
        } catch (Exception error) {
            call.reject(error.getMessage() != null ? error.getMessage() : "WLAN-Verbindung fehlgeschlagen.");
            return;
        }
        DroneUdpLink previous;
        synchronized (lock) {
            previous = link;
            link = candidate;
        }
        if (previous != null) previous.close();
        JSObject result = new JSObject();
        result.put("localControlPort", ports[0]);
        result.put("localVideoPort", ports[1]);
        call.resolve(result);
    }

    @PluginMethod
    public void send(PluginCall call) {
        String hex = call.getString("hex");
        if (hex == null) {
            call.reject("Ungültige Paketdaten.");
            return;
        }
        String clean = hex.replaceAll("\\s+", "");
        if (clean.isEmpty() || clean.length() % 2 != 0 || clean.length() > 1024 || !clean.matches("[0-9a-fA-F]+")) {
            call.reject("Ungültige Hex-Daten.");
            return;
        }
        byte[] bytes = new byte[clean.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
        }
        DroneUdpLink current;
        synchronized (lock) {
            current = link;
        }
        if (current == null) {
            call.reject("Keine WLAN-Verbindung.");
            return;
        }
        try {
            current.send(bytes);
            call.resolve();
        } catch (Exception error) {
            call.reject(error.getMessage() != null ? error.getMessage() : "Senden fehlgeschlagen.");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        DroneUdpLink current;
        synchronized (lock) {
            current = link;
            link = null;
        }
        if (current != null) current.close();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        DroneUdpLink current;
        synchronized (lock) {
            current = link;
            link = null;
        }
        if (current != null) current.close();
        super.handleOnDestroy();
    }
}
