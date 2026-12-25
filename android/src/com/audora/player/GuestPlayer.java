package com.audora.player;

import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Seance d'ecoute, cote invite : l'hote annonce son titre et ou il en est ; on trouve le meme
 * (dans la bibliotheque du telephone, sinon sur YouTube) et le lecteur se cale dessus.
 */
final class GuestPlayer {
    private GuestPlayer() {}

    private static final ExecutorService EXEC = Executors.newSingleThreadExecutor();
    private static volatile JSONObject state;
    private static volatile String currentKey;

    static JSONObject state() {
        return state;
    }

    /** Position attendue (secondes) chez l'hote, maintenant. */
    static double expected() {
        JSONObject st = state;
        if (st == null) return 0;
        double pos = st.optDouble("pos", 0);
        if (st.optBoolean("playing")) pos += Math.max(0, System.currentTimeMillis() / 1000.0 - st.optDouble("at", 0));
        return pos;
    }

    static void reset() {
        state = null;
        currentKey = null;
    }

    static void onState(Context context, JSONObject st) {
        state = st;
        JSONObject track = st.optJSONObject("track");
        PlayerService player = PlayerService.instance;
        if (track == null) {
            if (player != null) player.guestSync();
            return;
        }
        String key = !track.optString("yt").isEmpty() ? track.optString("yt") : track.optString("artist") + "|" + track.optString("title");
        if (key.equals(currentKey)) {
            if (player != null) player.guestSync();
            return;
        }
        currentKey = key;
        EXEC.execute(() -> {
            try {
                JSONObject guest = resolve(context, track);
                if (!key.equals(currentKey)) return;  // l'hote a deja change de titre
                PlayerService running = PlayerService.instance;
                if (running != null) {
                    running.guestStart(guest);  // lecteur deja la (ex. ecran eteint) : on lui passe le titre
                } else {
                    context.startService(new Intent(context, PlayerService.class).setAction(PlayerService.ACTION_GUEST)
                            .putExtra("track", guest.toString()));
                }
            } catch (Exception e) {
                MainActivity activity = MainActivity.current;
                if (activity != null) {
                    try {
                        activity.emit("toast", new JSONObject().put("message", "Titre de la séance illisible : " + e.getMessage()).toString());
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    /** {"local_id"} si le titre est deja sur le telephone, sinon {"url", "title", ...} (YouTube). */
    private static JSONObject resolve(Context context, JSONObject track) throws Exception {
        String yt = track.optString("yt");
        JSONArray tracks = Library.get(context).tracks();
        for (int i = 0; !yt.isEmpty() && i < tracks.length(); i++) {
            JSONObject t = tracks.optJSONObject(i);
            if (t != null && yt.equals(t.optString("source_id")) && Library.get(context).audioFile(t).exists()) {
                return new JSONObject().put("local_id", t.optInt("id"));
            }
        }
        if (yt.isEmpty()) {  // titre sans lien YouTube chez l'hote : on cherche le meme
            List<YouTube.Result> found = YouTube.search(track.optString("artist") + " " + track.optString("title"));
            if (found.isEmpty()) throw new Exception("introuvable sur YouTube");
            yt = found.get(0).id;
        }
        YouTube.Audio audio = YouTube.audio(yt);
        return new JSONObject().put("url", audio.url).put("title", track.optString("title")).put("artist", track.optString("artist"))
                .put("duration", track.optDouble("duration", audio.duration)).put("source_id", yt)
                .put("thumb", "https://i.ytimg.com/vi/" + yt + "/mqdefault.jpg");
    }
}
