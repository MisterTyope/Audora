package com.audora.player;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Journal des ecoutes du telephone (statistiques, meme format que le PC : web/shared/stats.js).
 *
 * Deux fichiers, a part de la bibliotheque (qui est reecrite a chaque ecoute) :
 *  - listens-pending.json : ecoutes faites ici, pas encore envoyees au PC ;
 *  - listens-all.json : tout le journal recu du PC (ecoutes du PC et de ce telephone).
 * Les statistiques du telephone utilisent les deux.
 */
final class ListenLog {
    private ListenLog() {}

    static final int MIN_SECONDS = 5;

    private static File pendingFile(Context c) {
        return new File(c.getFilesDir(), "listens-pending.json");
    }

    private static File allFile(Context c) {
        return new File(c.getFilesDir(), "listens-all.json");
    }

    private static synchronized JSONArray read(File f) {
        if (!f.exists()) return new JSONArray();
        try (InputStream in = new FileInputStream(f)) {
            byte[] data = new byte[(int) f.length()];
            int read = 0;
            while (read < data.length) {
                int n = in.read(data, read, data.length - read);
                if (n < 0) break;
                read += n;
            }
            return new JSONArray(new String(data, 0, read, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private static synchronized void write(File f, JSONArray list) {
        File tmp = new File(f.getPath() + ".tmp");
        try (OutputStream out = new FileOutputStream(tmp)) {
            out.write(list.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return;
        }
        if (!tmp.renameTo(f)) {
            f.delete();
            tmp.renameTo(f);
        }
    }

    /** Sortie audio en cours : {"name", "bluetooth"}. */
    static JSONObject output(Context context) {
        String name = "Haut-parleur du téléphone";
        boolean bluetooth = false;
        try {
            AudioManager am = context.getSystemService(AudioManager.class);
            for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                int t = d.getType();
                if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == 26 /* BLE_HEADSET */ || t == 27 /* BLE_SPEAKER */) {
                    CharSequence product = d.getProductName();
                    name = product == null || product.length() == 0 ? "Appareil Bluetooth" : product.toString();
                    bluetooth = true;
                    break;  // Android envoie la musique a l'appareil Bluetooth connecte
                }
                if (t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET) name = "Écouteurs filaires";
                else if (t == AudioDeviceInfo.TYPE_USB_HEADSET && !bluetooth) name = "Casque USB";
            }
        } catch (Exception ignored) {
        }
        try {
            return new JSONObject().put("name", name).put("bluetooth", bluetooth);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** Fin d'une ecoute (titre change, fini, lecteur arrete). */
    static void record(Context context, JSONObject track, long startedMs, double seconds, boolean completed) {
        if (track == null || seconds < MIN_SECONDS) return;
        try {
            int id = track.optInt("id");
            JSONObject out = output(context);
            JSONObject entry = new JSONObject()
                    .put("uid", "tel-" + startedMs + "-" + id)
                    .put("track_id", id > 0 ? id : JSONObject.NULL)  // titre provisoire ou de seance : pas de numero PC
                    .put("started_at", startedMs / 1000.0)
                    .put("seconds", Math.round(seconds * 10) / 10.0)
                    .put("completed", completed)
                    .put("device", out.optString("name"))
                    .put("bluetooth", out.optBoolean("bluetooth"))
                    .put("title", track.optString("title"))
                    .put("artist", track.optString("artist"))
                    .put("album", track.optString("album"))
                    .put("genre", track.optString("genre"))
                    .put("duration", track.optDouble("duration", 0));
            JSONArray pending = read(pendingFile(context));
            pending.put(entry);
            write(pendingFile(context), pending);
        } catch (Exception ignored) {
        }
    }

    /** Extrait ecoute dans les suggestions (compte a part : jamais dans le temps d'ecoute). */
    static void recordSuggestion(Context context, JSONObject s) {
        try {
            double seconds = s.optDouble("seconds", 0);
            if (seconds < 1) return;
            long started = (long) (s.optDouble("started_at", System.currentTimeMillis() / 1000.0) * 1000);
            JSONObject entry = new JSONObject()
                    .put("uid", s.optString("uid", "tel-sug-" + started)).put("track_id", JSONObject.NULL)
                    .put("started_at", started / 1000.0).put("seconds", seconds).put("completed", seconds >= 29)
                    .put("source", "suggest").put("choice", s.optString("choice", ""))
                    .put("title", s.optString("title")).put("artist", s.optString("artist")).put("album", "").put("genre", "")
                    .put("duration", s.optDouble("duration", 0)).put("device", "").put("bluetooth", false);
            JSONArray pending = read(pendingFile(context));
            pending.put(entry);
            write(pendingFile(context), pending);
        } catch (Exception ignored) {
        }
    }

    /** Choix annule dans les suggestions : on oublie son extrait (s'il n'est pas deja parti au PC). */
    static synchronized void forget(Context context, String uid) {
        JSONArray pending = read(pendingFile(context));
        JSONArray kept = new JSONArray();
        for (int i = 0; i < pending.length(); i++) {
            JSONObject p = pending.optJSONObject(i);
            if (p == null || !uid.equals(p.optString("uid"))) kept.put(p);
        }
        if (kept.length() != pending.length()) write(pendingFile(context), kept);
    }

    static JSONArray pending(Context context) {
        return read(pendingFile(context));
    }

    /** Envoyees au PC et revenues dans son journal : on les retire de l'attente. */
    static synchronized void sent(Context context, int count) {
        JSONArray pending = read(pendingFile(context));
        JSONArray kept = new JSONArray();
        for (int i = count; i < pending.length(); i++) kept.put(pending.opt(i));
        write(pendingFile(context), kept);
    }

    static long cursor(Context context) {
        JSONArray all = read(allFile(context));
        long max = 0;
        for (int i = 0; i < all.length(); i++) max = Math.max(max, all.optJSONObject(i).optLong("id"));
        return max;
    }

    /** Nouvelles lignes du journal du PC (format court). */
    static synchronized void addFromPc(Context context, JSONArray fresh) {
        if (fresh == null || fresh.length() == 0) return;
        JSONArray all = read(allFile(context));
        long max = cursor(context);
        for (int i = 0; i < fresh.length(); i++) {
            JSONObject l = fresh.optJSONObject(i);
            if (l != null && l.optLong("id") > max) all.put(l);
        }
        write(allFile(context), all);
    }

    /** Tout le journal, au format court des statistiques (web/shared/stats.js). */
    static String forStats(Context context) {
        JSONArray all = read(allFile(context));
        JSONArray pending = read(pendingFile(context));
        try {
            for (int i = 0; i < pending.length(); i++) {
                JSONObject p = pending.getJSONObject(i);
                all.put(new JSONObject().put("t", p.optDouble("started_at")).put("s", p.optDouble("seconds"))
                        .put("c", p.optBoolean("completed")).put("src", "suggest".equals(p.optString("source")) ? "phone-suggest" : "phone")
                        .put("ch", p.optString("choice", "")).put("dev", p.optString("device"))
                        .put("bt", p.optBoolean("bluetooth")).put("tid", p.opt("track_id")).put("ti", p.optString("title"))
                        .put("ar", p.optString("artist")).put("al", p.optString("album")).put("g", p.optString("genre"))
                        .put("d", p.optDouble("duration")));
            }
        } catch (Exception ignored) {
        }
        return all.toString();
    }
}
