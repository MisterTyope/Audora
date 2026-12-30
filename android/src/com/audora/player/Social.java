package com.audora.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Amis : s'envoyer des musiques et ecouter ensemble (meme fonctionnement et meme format que
 * core/social.py sur le PC : un telephone et un PC se comprennent).
 *
 * Relais ntfy.sh ; messages chiffres AES-256-GCM ; une cle et un canal par paire d'amis, et par
 * seance d'ecoute. Jamais de fichiers de musique : seulement les references YouTube.
 * Les donnees sont gardees dans la bibliotheque de l'appli (cle "social") ; quand le telephone
 * est associe a un PC, les deux partagent la meme identite et les memes amis (synchro).
 */
public final class Social {
    static final String RELAY = "https://ntfy.sh";
    static final long MESSAGE_TTL = 12 * 3600;       // conservation des messages par le relais (fixee par ntfy.sh)
    static final long INVITE_TTL = 15 * 60;          // code d'ami pas utilise a temps : l'invitation s'annule
    static final long SESSION_INVITE_TTL = 15 * 60;  // invitation a une seance pas acceptee a temps : elle disparait
    static final long STATE_MAX_AGE = 120;
    static final long HEARTBEAT_MS = 300_000;  // rare : le relais gratuit accepte 250 messages par jour et par connexion
    static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    static final String[] EMOJIS = {"❤️", "🔥", "😂", "😍", "👏", "🎶"};
    private static final String CHANNEL = "friends";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static Social instance;

    private final Context context;
    private JSONObject data;
    JSONObject session;          // seance en cours (hote ou invite)
    private JSONObject lastState; // dernier etat envoye (hote)
    private long lastBeat;
    private volatile int generation;
    private volatile boolean foreground;
    private volatile boolean keepAlive;  // FriendsService : connexion gardee appli fermee

    static synchronized Social get(Context context) {
        if (instance == null) instance = new Social(context.getApplicationContext());
        return instance;
    }

    private Social(Context context) {
        this.context = context;
        Library lib = Library.get(context);
        Object saved = lib.opt("social");
        data = saved instanceof JSONObject ? (JSONObject) saved : new JSONObject();
        try {
            if (!data.has("me")) {
                data.put("me", new JSONObject().put("id", hex(8)).put("name", deviceName()).put("aliases", new JSONArray()));
            }
            if (!data.has("device")) data.put("device", hex(8));
            for (String key : new String[]{"friends", "inbox", "sent", "session_invites", "seen", "removed_friends", "recaps"}) {
                if (!data.has(key)) data.put(key, new JSONArray());
            }
            if (!data.has("since")) data.put("since", 0);
        } catch (Exception ignored) {
        }
        save();
    }

    private static String deviceName() {
        String model = android.os.Build.MODEL;
        return model == null || model.isEmpty() ? "Moi" : model;
    }

    private synchronized void save() {
        Library lib = Library.get(context);
        lib.put("social", data);
        lib.save();
    }

    // --- Outils ---

    static String hex(int bytes) {
        byte[] b = new byte[bytes];
        RANDOM.nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    static String b64(byte[] data) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(data);
    }

    static byte[] unb64(String text) {
        return Base64.getUrlDecoder().decode(text.trim());
    }

    static byte[] sha256(String prefix, byte[] data) {
        try {
            MessageDigest d = MessageDigest.getInstance("SHA-256");
            d.update(prefix.getBytes(StandardCharsets.UTF_8));
            d.update(data);
            return d.digest();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String hexOf(byte[] data, int chars) {
        StringBuilder s = new StringBuilder();
        for (byte x : data) s.append(String.format("%02x", x));
        return s.substring(0, chars);
    }

    static String topicFor(byte[] secret) {
        return "audora-" + hexOf(sha256("audora-topic|", secret), 40);
    }

    static byte[] keyFor(byte[] secret) {
        return sha256("audora-key|", secret);
    }

    static String normalizeCode(String code) {
        StringBuilder s = new StringBuilder();
        for (char c : (code == null ? "" : code.toUpperCase()).toCharArray()) {
            if (CODE_ALPHABET.indexOf(c) >= 0) s.append(c);
        }
        return s.toString();
    }

    static String inviteTopic(String code) {
        return "audora-i-" + hexOf(sha256("audora-invite|", normalizeCode(code).getBytes(StandardCharsets.UTF_8)), 40);
    }

    static byte[] inviteKey(String code) {
        return sha256("audora-invite-key|", normalizeCode(code).getBytes(StandardCharsets.UTF_8));
    }

    static String seal(byte[] key, JSONObject payload) throws Exception {
        byte[] nonce = new byte[12];
        RANDOM.nextBytes(nonce);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        byte[] sealed = c.doFinal(payload.toString().getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[12 + sealed.length];
        System.arraycopy(nonce, 0, out, 0, 12);
        System.arraycopy(sealed, 0, out, 12, sealed.length);
        return b64(out);
    }

    static JSONObject unseal(byte[] key, String text) {
        try {
            byte[] raw = unb64(text);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, raw, 0, 12));
            return new JSONObject(new String(c.doFinal(raw, 12, raw.length - 12), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    // --- Relais ---

    static final int DAILY_LIMIT = 250;  // messages par jour et par connexion internet sur ntfy.sh (sans compte)
    static final String LIMIT_MESSAGE = "Le relais des Amis (ntfy.sh) a atteint sa limite du jour : 250 messages par connexion "
            + "internet. Partages et écoute ensemble reprennent demain.";

    /** Envoi au relais, compte par jour ; limite atteinte : message clair. */
    private void relay(String topic, String text) throws Exception {
        JSONObject usage = usageToday();
        try {
            publish(topic, text);
        } catch (Exception e) {
            if (LIMIT_MESSAGE.equals(e.getMessage())) {
                synchronized (this) {
                    usage.put("limited", true);
                    save();
                }
            }
            throw e;
        }
        synchronized (this) {
            usage.put("count", usage.optInt("count") + 1);
            save();
        }
    }

    private synchronized JSONObject usageToday() throws Exception {
        String today = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date());
        JSONObject usage = data.optJSONObject("relay_usage");
        if (usage == null || !today.equals(usage.optString("day"))) {
            usage = new JSONObject().put("day", today).put("count", 0).put("limited", false);
            data.put("relay_usage", usage);
        }
        return usage;
    }

    static void publish(String topic, String text) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(RELAY + "/" + topic).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("User-Agent", "Audora");
        try (OutputStream out = c.getOutputStream()) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
        try {
            if (c.getResponseCode() == 429) throw new Exception(LIMIT_MESSAGE);
            if (c.getResponseCode() >= 300) throw new Exception("Relais : erreur " + c.getResponseCode());
            c.getInputStream().close();
        } finally {
            c.disconnect();
        }
    }

    static List<JSONObject> poll(String topics, String since) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(RELAY + "/" + topics + "/json?poll=1&since=" + since).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("User-Agent", "Audora");
        List<JSONObject> events = new ArrayList<>();
        try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            for (String line : out.toString("UTF-8").split("\n")) {
                if (!line.trim().isEmpty()) events.add(new JSONObject(line));
            }
        } finally {
            c.disconnect();
        }
        return events;
    }

    // --- Donnees ---

    private synchronized JSONObject me() {
        return data.optJSONObject("me");
    }

    private synchronized JSONArray friends() {
        return data.optJSONArray("friends");
    }

    synchronized JSONObject friend(String fid) {
        JSONArray list = friends();
        for (int i = 0; i < list.length(); i++) {
            JSONObject f = list.optJSONObject(i);
            if (f != null && fid.equals(f.optString("id"))) return f;
        }
        return null;
    }

    private synchronized Set<String> myIds() {
        Set<String> ids = new HashSet<>();
        ids.add(me().optString("id"));
        JSONArray aliases = me().optJSONArray("aliases");
        for (int i = 0; aliases != null && i < aliases.length(); i++) ids.add(aliases.optString(i));
        return ids;
    }

    /** Code d'ami pas utilise a temps : l'invitation s'annule (une minute de marge). */
    synchronized boolean expireInvites() {
        double limit = System.currentTimeMillis() / 1000.0 - INVITE_TTL - 60;
        JSONArray kept = new JSONArray();
        JSONArray list = friends();
        for (int i = 0; i < list.length(); i++) {
            JSONObject f = list.optJSONObject(i);
            if (f != null && (f.optBoolean("confirmed") || f.optDouble("added", 0) > limit)) kept.put(f);
        }
        if (kept.length() == list.length()) return false;
        try {
            data.put("friends", kept);
        } catch (Exception ignored) {
        }
        save();
        return true;
    }

    /** Ce que l'interface affiche (jamais les cles). */
    synchronized JSONObject state() {
        expireInvites();
        JSONObject s = new JSONObject();
        try {
            JSONArray fl = new JSONArray();
            JSONArray list = friends();
            for (int i = 0; i < list.length(); i++) {
                JSONObject f = list.getJSONObject(i);
                fl.put(new JSONObject().put("id", f.optString("id")).put("name", f.optString("name"))
                        .put("confirmed", f.optBoolean("confirmed")).put("code", f.optBoolean("confirmed") ? JSONObject.NULL : f.opt("code"))
                        .put("expires", f.optBoolean("confirmed") ? JSONObject.NULL : (Object) (f.optDouble("added", 0) + INVITE_TTL)));
            }
            s.put("me", new JSONObject().put("name", me().optString("name")));
            s.put("friends", fl);
            s.put("inbox", data.optJSONArray("inbox"));
            s.put("sent", data.optJSONArray("sent"));
            JSONArray invites = new JSONArray();
            JSONArray si = data.optJSONArray("session_invites");
            long now = System.currentTimeMillis() / 1000;
            for (int i = 0; i < si.length(); i++) {
                JSONObject inv = si.getJSONObject(i);
                if (now - inv.optLong("received") < SESSION_INVITE_TTL) {
                    invites.put(new JSONObject().put("sid", inv.optString("sid")).put("fid", inv.optString("fid")).put("name", inv.optString("name")));
                }
            }
            s.put("session_invites", invites);
            if (session != null) {
                JSONArray members = new JSONArray();
                JSONObject m = session.optJSONObject("members");
                if (m != null) for (java.util.Iterator<String> it = m.keys(); it.hasNext(); ) members.put(m.optString(it.next()));
                s.put("session", new JSONObject().put("sid", session.optString("sid")).put("host", session.optBoolean("host"))
                        .put("host_name", session.optString("host_name")).put("members", members).put("state", session.opt("state")));
            } else {
                s.put("session", JSONObject.NULL);
            }
            JSONArray emojis = new JSONArray();
            for (String e : EMOJIS) emojis.put(e);
            s.put("emojis", emojis);
            JSONArray recaps = new JSONArray(), saved = data.optJSONArray("recaps");
            for (int i = 0; saved != null && i < saved.length(); i++) {
                JSONObject r = saved.getJSONObject(i);
                recaps.put(new JSONObject().put("mid", r.optString("mid")).put("from_name", r.optString("from_name"))
                        .put("year", r.optInt("year")).put("received", r.optDouble("received")));
            }
            s.put("recaps", recaps);
            JSONObject usage = usageToday();
            s.put("relay", new JSONObject().put("count", usage.optInt("count")).put("limit", DAILY_LIMIT).put("limited", usage.optBoolean("limited")));
        } catch (Exception ignored) {
        }
        return s;
    }

    synchronized void setName(String name) throws Exception {
        name = name == null ? "" : name.trim().replaceAll("\\s+", " ");
        if (name.isEmpty()) throw new Exception("Choisis un nom.");
        me().put("name", name.length() > 40 ? name.substring(0, 40) : name);
        save();
    }

    // --- Envoi ---

    private JSONObject envelope(String type) throws Exception {
        JSONObject m = me();
        return new JSONObject().put("v", 1).put("type", type).put("from", m.optString("id"))
                .put("dev", data.optString("device")).put("name", m.optString("name")).put("t", System.currentTimeMillis());
    }

    private void send(byte[] secret, JSONObject msg) throws Exception {
        relay(topicFor(secret), seal(keyFor(secret), msg));
    }

    private void sendFriend(String fid, JSONObject msg) throws Exception {
        JSONObject f = friend(fid);
        if (f == null) throw new Exception("Ami inconnu.");
        send(unb64(f.optString("secret")), msg);
    }

    // --- Devenir amis ---

    String createInvite() throws Exception {
        StringBuilder code = new StringBuilder();
        for (int i = 0; i < 10; i++) code.append(CODE_ALPHABET.charAt(RANDOM.nextInt(CODE_ALPHABET.length())));
        byte[] secret = new byte[32];
        RANDOM.nextBytes(secret);
        String fid = hex(8);
        relay(inviteTopic(code.toString()), seal(inviteKey(code.toString()), new JSONObject()
                .put("secret", b64(secret)).put("fid", fid).put("name", me().optString("name"))
                .put("person", me().optString("id")).put("t", System.currentTimeMillis() / 1000.0)));
        String pretty = code.substring(0, 5) + "-" + code.substring(5);
        synchronized (this) {
            friends().put(new JSONObject().put("id", fid).put("name", "").put("secret", b64(secret))
                    .put("confirmed", false).put("code", pretty).put("added", System.currentTimeMillis() / 1000.0));
            save();
        }
        changed(true);
        return pretty;
    }

    String joinInvite(String code) throws Exception {
        if (normalizeCode(code).length() != 10) throw new Exception("Le code fait 10 caractères (ex. ABCDE-FGH23).");
        JSONObject found = null;
        for (JSONObject e : poll(inviteTopic(code), "all")) {
            if ("message".equals(e.optString("event"))) {
                JSONObject m = unseal(inviteKey(code), e.optString("message"));
                if (m != null) found = m;
            }
        }
        if (found == null || System.currentTimeMillis() / 1000.0 - found.optDouble("t", 0) > INVITE_TTL) {
            throw new Exception("Code inconnu ou expiré : demande un nouveau code (il est valable 15 minutes).");
        }
        if (myIds().contains(found.optString("person"))) throw new Exception("C'est ton propre code : envoie-le à ton ami.");
        synchronized (this) {
            JSONArray list = friends();
            for (int i = 0; i < list.length(); i++) {
                JSONObject f = list.getJSONObject(i);
                if (f.optString("id").equals(found.optString("fid")) || f.optString("secret").equals(found.optString("secret"))) {
                    throw new Exception("Vous êtes déjà amis.");
                }
            }
            list.put(new JSONObject().put("id", found.optString("fid")).put("name", found.optString("name", "Ami"))
                    .put("secret", found.optString("secret")).put("confirmed", true).put("added", System.currentTimeMillis() / 1000.0));
            save();
        }
        sendFriend(found.optString("fid"), envelope("hello"));
        changed(true);
        return found.optString("name", "Ami");
    }

    synchronized void removeFriend(String fid) {
        JSONArray kept = new JSONArray();
        JSONArray list = friends();
        for (int i = 0; i < list.length(); i++) {
            JSONObject f = list.optJSONObject(i);
            if (f != null && !fid.equals(f.optString("id"))) kept.put(f);
        }
        try {
            data.put("friends", kept);
            data.optJSONArray("removed_friends").put(fid);
        } catch (Exception ignored) {
        }
        save();
        changed(true);
    }

    // --- Partager ---

    static JSONObject cleanTrack(JSONObject t) throws Exception {
        t = t == null ? new JSONObject() : t;
        String yt = t.optString("yt", "");
        if (!yt.matches("[\\w-]{6,20}")) yt = "";
        return new JSONObject().put("yt", yt).put("title", trim(t.optString("title"), 200))
                .put("artist", trim(t.optString("artist"), 200)).put("duration", t.optDouble("duration", 0));
    }

    private static String trim(String s, int max) {
        return s == null ? "" : s.length() > max ? s.substring(0, max) : s;
    }

    /** Envoie son recap de l'annee (deja resume : web/shared/stats.js, compactRecap). */
    String shareRecap(JSONArray fids, JSONObject recap) throws Exception {
        if (recap == null || recap.optInt("year") == 0) throw new Exception("Récap inconnu.");
        if (recap.toString().length() > 2600) throw new Exception("Ce récap est trop long pour être envoyé.");
        List<String> ok = new ArrayList<>();
        for (int i = 0; i < fids.length(); i++) {
            JSONObject f = friend(fids.optString(i));
            if (f != null && f.optBoolean("confirmed")) ok.add(f.optString("id"));
        }
        if (ok.isEmpty()) throw new Exception("Choisis au moins un ami.");
        String mid = hex(8);
        for (String fid : ok) sendFriend(fid, envelope("recap").put("mid", mid).put("recap", recap));
        return mid;
    }

    /** Recap recu d'un ami (pour le regarder en story). */
    synchronized JSONObject recap(String mid) {
        JSONObject r = findByMid("recaps", mid);
        return r == null ? new JSONObject() : r;
    }

    String share(JSONArray fids, JSONObject track, String note) throws Exception {
        track = cleanTrack(track);
        if (track.optString("title").isEmpty()) throw new Exception("Titre inconnu.");
        List<String> ok = new ArrayList<>();
        for (int i = 0; i < fids.length(); i++) {
            JSONObject f = friend(fids.optString(i));
            if (f != null && f.optBoolean("confirmed")) ok.add(f.optString("id"));
        }
        if (ok.isEmpty()) throw new Exception("Choisis au moins un ami.");
        String mid = hex(8);
        note = trim(note, 280);
        for (String fid : ok) sendFriend(fid, envelope("share").put("mid", mid).put("track", track).put("note", note));
        synchronized (this) {
            JSONArray sent = data.optJSONArray("sent");
            JSONArray fl = new JSONArray();
            for (String fid : ok) fl.put(fid);
            insertFirst(sent, new JSONObject().put("mid", mid).put("fids", fl).put("track", track).put("note", note)
                    .put("sent", System.currentTimeMillis() / 1000.0).put("reactions", new JSONObject()));
            save();
        }
        changed(false);
        return mid;
    }

    private static void insertFirst(JSONArray list, JSONObject item) throws Exception {
        for (int i = Math.min(list.length(), 199); i > 0; i--) list.put(i, list.get(i - 1));
        list.put(0, item);
    }

    private synchronized JSONObject findByMid(String key, String mid) {
        JSONArray list = data.optJSONArray(key);
        for (int i = 0; i < list.length(); i++) {
            JSONObject x = list.optJSONObject(i);
            if (x != null && mid.equals(x.optString("mid"))) return x;
        }
        return null;
    }

    void react(String mid, String value) throws Exception {
        if (!value.equals("like") && !value.equals("dislike") && !value.equals("downloaded")) throw new Exception("Réaction inconnue.");
        JSONObject item = findByMid("inbox", mid);
        if (item == null) throw new Exception("Ce partage n'existe plus.");
        synchronized (this) {
            item.put("status", value);
            save();
        }
        sendFriend(item.optString("fid"), envelope("reaction").put("mid", mid).put("value", value));
        changed(false);
    }

    synchronized void dismiss(String mid) {
        JSONArray kept = new JSONArray();
        JSONArray list = data.optJSONArray("inbox");
        for (int i = 0; i < list.length(); i++) {
            JSONObject x = list.optJSONObject(i);
            if (x != null && !mid.equals(x.optString("mid"))) kept.put(x);
        }
        try {
            data.put("inbox", kept);
        } catch (Exception ignored) {
        }
        save();
        changed(false);
    }

    // --- Ecouter ensemble ---

    void startSession(JSONArray fids) throws Exception {
        if (session != null) throw new Exception("Une séance est déjà en cours.");
        byte[] key = new byte[32];
        RANDOM.nextBytes(key);
        JSONArray invited = new JSONArray();
        for (int i = 0; i < fids.length(); i++) {
            JSONObject f = friend(fids.optString(i));
            if (f != null && f.optBoolean("confirmed")) invited.put(f.optString("id"));
        }
        if (invited.length() == 0) throw new Exception("Choisis au moins un ami.");
        String sid = hex(8);
        session = new JSONObject().put("sid", sid).put("host", true).put("key", b64(key)).put("members", new JSONObject())
                .put("invited", invited).put("host_name", me().optString("name"));
        for (int i = 0; i < invited.length(); i++) {
            sendFriend(invited.optString(i), envelope("session_invite").put("sid", sid).put("key", b64(key)));
        }
        changed(true);
        PlayerService player = PlayerService.instance;
        if (player != null) player.republish();  // le titre en cours part tout de suite
    }

    void inviteMore(JSONArray fids) throws Exception {
        if (session == null || !session.optBoolean("host")) throw new Exception("Lance d'abord une séance.");
        JSONArray invited = session.optJSONArray("invited");
        for (int i = 0; i < fids.length(); i++) {
            JSONObject f = friend(fids.optString(i));
            if (f == null || !f.optBoolean("confirmed")) continue;
            invited.put(f.optString("id"));
            sendFriend(f.optString("id"), envelope("session_invite").put("sid", session.optString("sid")).put("key", session.optString("key")));
        }
        changed(false);
    }

    void joinSession(String sid) throws Exception {
        JSONObject invite = null;
        JSONArray si = data.optJSONArray("session_invites");
        for (int i = 0; i < si.length(); i++) if (sid.equals(si.getJSONObject(i).optString("sid"))) invite = si.getJSONObject(i);
        if (invite == null) throw new Exception("Cette séance est terminée.");
        if (session != null) leaveSession();
        session = new JSONObject().put("sid", sid).put("host", false).put("key", invite.optString("key"))
                .put("fid", invite.optString("fid")).put("host_name", invite.optString("name")).put("members", new JSONObject());
        changed(true);
        sessionSend(envelope("join"));
    }

    void leaveSession() {
        JSONObject s = session;
        if (s == null) return;
        try {
            if (s.optBoolean("host")) {
                sessionSend(envelope("end"));
                JSONArray invited = s.optJSONArray("invited");
                for (int i = 0; invited != null && i < invited.length(); i++) {
                    try {
                        sendFriend(invited.optString(i), envelope("session_end").put("sid", s.optString("sid")));
                    } catch (Exception ignored) {
                    }
                }
            } else {
                sessionSend(envelope("leave"));
            }
        } catch (Exception ignored) {
        }
        session = null;
        lastState = null;
        removeSessionInvite(s.optString("sid"));
        PlayerService player = PlayerService.instance;
        if (player != null && !s.optBoolean("host")) player.endGuest();
        changed(true);
    }

    private synchronized void removeSessionInvite(String sid) {
        JSONArray kept = new JSONArray();
        JSONArray si = data.optJSONArray("session_invites");
        for (int i = 0; i < si.length(); i++) {
            JSONObject x = si.optJSONObject(i);
            if (x != null && !sid.equals(x.optString("sid"))) kept.put(x);
        }
        try {
            data.put("session_invites", kept);
        } catch (Exception ignored) {
        }
        save();
    }

    private void sessionSend(JSONObject msg) throws Exception {
        JSONObject s = session;
        if (s == null) return;
        byte[] secret = unb64(s.optString("key"));
        msg.put("sid", s.optString("sid"));
        send(secret, msg);
    }

    boolean hosting() {
        JSONObject s = session;
        return s != null && s.optBoolean("host");
    }

    boolean guesting() {
        JSONObject s = session;
        return s != null && !s.optBoolean("host");
    }

    /** L'hote (ce telephone) a change de titre, mis en pause, avance... */
    void hostUpdate(JSONObject track, double pos, boolean playing) {
        if (!hosting()) return;
        try {
            JSONObject t = track == null ? null : cleanTrack(new JSONObject().put("yt", track.optString("source_id"))
                    .put("title", track.optString("title")).put("artist", track.optString("artist"))
                    .put("duration", track.optDouble("duration", 0)));
            lastState = new JSONObject().put("track", t == null ? JSONObject.NULL : t).put("pos", pos).put("playing", playing);
            lastBeat = System.currentTimeMillis();
            final JSONObject msg = envelope("state").put("track", lastState.get("track")).put("pos", pos).put("playing", playing);
            new Thread(() -> {
                try {
                    sessionSend(msg);
                } catch (Exception ignored) {
                }
            }).start();
        } catch (Exception ignored) {
        }
    }

    private JSONObject currentState() throws Exception {
        JSONObject s = new JSONObject(lastState.toString());
        if (s.optBoolean("playing")) s.put("pos", s.optDouble("pos") + (System.currentTimeMillis() - lastBeat) / 1000.0);
        return s;
    }

    void sendEmoji(String emoji) {
        boolean known = false;
        for (String e : EMOJIS) known |= e.equals(emoji);
        if (!known || session == null) return;
        new Thread(() -> {
            try {
                sessionSend(envelope("emoji").put("value", emoji));
            } catch (Exception ignored) {
            }
        }).start();
        emitEmoji(me().optString("name"), emoji, true);
    }

    // --- Reception ---

    void handle(String topic, String text) {
        try {
            JSONObject friend = null;
            byte[] secret = null;
            boolean inSession = false;
            synchronized (this) {
                JSONArray list = friends();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject f = list.getJSONObject(i);
                    byte[] s = unb64(f.optString("secret"));
                    if (topicFor(s).equals(topic)) {
                        friend = f;
                        secret = s;
                    }
                }
                if (secret == null && session != null && topicFor(unb64(session.optString("key"))).equals(topic)) {
                    secret = unb64(session.optString("key"));
                    inSession = true;
                }
            }
            if (secret == null) return;
            JSONObject msg = unseal(keyFor(secret), text);
            if (msg == null || msg.optInt("v") != 1) return;
            if (data.optString("device").equals(msg.optString("dev"))) return;  // notre propre message
            boolean mine = myIds().contains(msg.optString("from"));
            double age = (System.currentTimeMillis() - msg.optLong("t")) / 1000.0;
            if (inSession) onSession(msg, age, mine);
            else onFriend(friend, msg, age, mine);
        } catch (Exception ignored) {
        }
    }

    private void onFriend(JSONObject friend, JSONObject msg, double age, boolean mine) throws Exception {
        String type = msg.optString("type");
        synchronized (this) {
            if (!mine && !msg.optString("name").isEmpty() && !msg.optString("name").equals(friend.optString("name"))) {
                friend.put("name", trim(msg.optString("name"), 40));
            }
        }
        String name = friend.optString("name").isEmpty() ? "Ton ami" : friend.optString("name");
        if ("hello".equals(type) && !mine) {
            boolean was;
            synchronized (this) {
                was = friend.optBoolean("confirmed");
                friend.put("confirmed", true);
                friend.remove("code");
                save();
            }
            if (!was) notify(name + " a accepté ton invitation : vous êtes amis sur Audora.");
        } else if ("recap".equals(type)) {
            JSONObject recap = msg.optJSONObject("recap");
            String mid = msg.optString("mid");
            if (mine || recap == null || recap.optInt("year") == 0) return;
            synchronized (this) {
                if (findByMid("recaps", mid) != null) return;
                JSONArray list = data.optJSONArray("recaps");
                insertFirst(list, new JSONObject().put("mid", mid).put("fid", friend.optString("id")).put("from_name", name)
                        .put("year", recap.optInt("year")).put("recap", recap).put("received", System.currentTimeMillis() / 1000.0));
                while (list.length() > 30) list.remove(list.length() - 1);
                save();
            }
            if (age < MESSAGE_TTL) notify(name + " t'envoie son récap " + recap.optInt("year") + " !");
        } else if ("share".equals(type)) {
            JSONObject track = cleanTrack(msg.optJSONObject("track"));
            String mid = msg.optString("mid");
            synchronized (this) {
                if (mine) {
                    if (findByMid("sent", mid) != null) return;
                    insertFirst(data.optJSONArray("sent"), new JSONObject().put("mid", mid)
                            .put("fids", new JSONArray().put(friend.optString("id"))).put("track", track).put("note", msg.optString("note"))
                            .put("sent", msg.optLong("t") / 1000.0).put("reactions", new JSONObject()));
                } else {
                    if (findByMid("inbox", mid) != null) return;
                    insertFirst(data.optJSONArray("inbox"), new JSONObject().put("mid", mid).put("fid", friend.optString("id"))
                            .put("from_name", name).put("track", track).put("note", trim(msg.optString("note"), 280))
                            .put("received", System.currentTimeMillis() / 1000.0).put("status", JSONObject.NULL));
                }
                save();
            }
            if (!mine && age < MESSAGE_TTL) {
                notify(name + " t'envoie « " + track.optString("title") + " »"
                        + (track.optString("artist").isEmpty() ? "" : " (" + track.optString("artist") + ")") + ".");
            }
        } else if ("reaction".equals(type)) {
            String value = msg.optString("value");
            if (!value.equals("like") && !value.equals("dislike") && !value.equals("downloaded")) return;
            if (mine) {
                JSONObject item = findByMid("inbox", msg.optString("mid"));
                if (item == null) return;
                synchronized (this) {
                    item.put("status", value);
                    save();
                }
            } else {
                JSONObject item = findByMid("sent", msg.optString("mid"));
                if (item == null) return;
                synchronized (this) {
                    item.optJSONObject("reactions").put(friend.optString("id"), value);
                    save();
                }
                String word = value.equals("like") ? "a aimé ❤️" : value.equals("dislike") ? "n'a pas trop aimé" : "a téléchargé";
                notify(name + " " + word + " « " + item.optJSONObject("track").optString("title") + " ».");
            }
        } else if ("session_invite".equals(type) && !mine && age < SESSION_INVITE_TTL) {
            removeSessionInvite(msg.optString("sid"));
            synchronized (this) {
                insertFirst(data.optJSONArray("session_invites"), new JSONObject().put("sid", msg.optString("sid"))
                        .put("key", msg.optString("key")).put("fid", friend.optString("id")).put("name", name)
                        .put("received", System.currentTimeMillis() / 1000));
                save();
            }
            notify(name + " t'invite à écouter de la musique ensemble : ouvre Audora > Amis.");
        } else if ("session_end".equals(type)) {
            removeSessionInvite(msg.optString("sid"));
        } else {
            return;
        }
        changed(false);
    }

    private void onSession(JSONObject msg, double age, boolean mine) throws Exception {
        JSONObject s = session;
        if (s == null || mine || !s.optString("sid").equals(msg.optString("sid"))) return;
        String type = msg.optString("type");
        String name = trim(msg.optString("name"), 40);
        if (s.optBoolean("host")) {
            if ("join".equals(type)) {
                s.optJSONObject("members").put(msg.optString("from"), name);
                if (lastState != null) {
                    JSONObject st = currentState();
                    sessionSend(envelope("state").put("track", st.get("track")).put("pos", st.optDouble("pos")).put("playing", st.optBoolean("playing")));
                }
            } else if ("leave".equals(type)) {
                s.optJSONObject("members").remove(msg.optString("from"));
            } else if ("emoji".equals(type)) {
                emitEmoji(name, msg.optString("value"), false);
                return;
            } else {
                return;
            }
            changed(false);
            return;
        }
        if ("state".equals(type) && age < STATE_MAX_AGE) {
            JSONObject state = new JSONObject().put("track", msg.opt("track")).put("pos", msg.optDouble("pos"))
                    .put("playing", msg.optBoolean("playing")).put("at", msg.optLong("t") / 1000.0);
            s.put("state", state);
            GuestPlayer.onState(context, state);
            changed(false);
        } else if ("emoji".equals(type)) {
            emitEmoji(name, msg.optString("value"), false);
        } else if ("end".equals(type)) {
            session = null;
            removeSessionInvite(s.optString("sid"));
            PlayerService player = PlayerService.instance;
            if (player != null) player.endGuest();
            notify(s.optString("host_name", "L'hôte") + " a terminé la séance.");
            changed(true);
        }
    }

    // --- Meme personne sur le PC et le telephone (synchro) ---

    /** Envoye au PC a la synchro. */
    synchronized JSONObject exportForPc() {
        try {
            return new JSONObject().put("me_id", me().optString("id")).put("friends", friends())
                    .put("removed", data.optJSONArray("removed_friends"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** Recu du PC : sa personne devient la notre, ses amis s'ajoutent (ceux retires disparaissent). */
    void mergeFromPc(JSONObject pc) {
        if (pc == null) return;
        try {
            synchronized (this) {
                JSONObject pcMe = pc.optJSONObject("me");
                if (pcMe != null && !pcMe.optString("id").isEmpty() && !pcMe.optString("id").equals(me().optString("id"))) {
                    JSONArray aliases = new JSONArray();
                    aliases.put(me().optString("id"));
                    JSONArray old = me().optJSONArray("aliases");
                    for (int i = 0; old != null && i < old.length(); i++) aliases.put(old.optString(i));
                    JSONArray pcAliases = pcMe.optJSONArray("aliases");
                    for (int i = 0; pcAliases != null && i < pcAliases.length(); i++) aliases.put(pcAliases.optString(i));
                    data.put("me", new JSONObject().put("id", pcMe.optString("id")).put("name", pcMe.optString("name")).put("aliases", aliases));
                } else if (pcMe != null) {
                    me().put("name", pcMe.optString("name", me().optString("name")));
                }
                Set<String> removed = new HashSet<>();
                JSONArray pr = pc.optJSONArray("removed");
                for (int i = 0; pr != null && i < pr.length(); i++) removed.add(pr.optString(i));
                JSONArray kept = new JSONArray();
                JSONArray list = friends();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject f = list.getJSONObject(i);
                    if (!removed.contains(f.optString("id"))) kept.put(f);
                }
                data.put("friends", kept);
                JSONArray pf = pc.optJSONArray("friends");
                for (int i = 0; pf != null && i < pf.length(); i++) {
                    JSONObject f = pf.getJSONObject(i);
                    JSONObject mine = friend(f.optString("id"));
                    if (mine == null) {
                        kept.put(new JSONObject(f.toString()));
                    } else if (f.optBoolean("confirmed") && !mine.optBoolean("confirmed")) {
                        mine.put("confirmed", true).put("name", f.optString("name"));
                        mine.remove("code");
                    }
                }
                save();
            }
            changed(true);
        } catch (Exception ignored) {
        }
    }

    // --- Vers l'interface et les notifications ---

    private void changed(boolean restart) {
        MainActivity activity = MainActivity.current;
        if (activity != null) activity.emit("social", "null");
        if (restart) {
            restartListening();
            if (MainActivity.visible) FriendsService.update(context);  // premier ami ajoute, dernier retire...
        }
    }

    private void emitEmoji(String name, String value, boolean self) {
        MainActivity activity = MainActivity.current;
        if (activity == null) return;
        try {
            activity.emit("social_emoji", new JSONObject().put("name", name).put("value", value).put("me", self).toString());
        } catch (Exception ignored) {
        }
    }

    private void notify(String text) {
        MainActivity activity = MainActivity.current;
        if (activity != null && MainActivity.visible) {
            try {
                activity.emit("toast", new JSONObject().put("message", text).toString());
            } catch (Exception ignored) {
            }
            return;
        }
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Amis", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(context, 9, new Intent(context, MainActivity.class).putExtra("view", "friends")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        nm.notify((int) (System.currentTimeMillis() % 100000) + 100, new Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_notify_chat).setContentTitle("Audora").setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text)).setContentIntent(open).setAutoCancel(true).build());
    }

    // --- Ecoute du relais ---

    synchronized List<String> topics() {
        List<String> topics = new ArrayList<>();
        JSONArray list = friends();
        for (int i = 0; i < list.length(); i++) topics.add(topicFor(unb64(list.optJSONObject(i).optString("secret"))));
        if (session != null) topics.add(topicFor(unb64(session.optString("key"))));
        return topics;
    }

    /** Appli visible : on ecoute en direct ; sinon seulement pendant une seance. */
    void setForeground(boolean visible) {
        foreground = visible;
        restartListening();
    }

    void setKeepAlive(boolean on) {
        keepAlive = on;
        restartListening();
    }

    private boolean shouldListen() {
        return foreground || keepAlive || session != null;
    }

    synchronized void restartListening() {
        final int gen = ++generation;
        final List<String> topics = topics();
        if (topics.isEmpty() || !shouldListen()) return;
        Thread t = new Thread(() -> stream(gen, topics), "amis-relais");
        t.setDaemon(true);
        t.start();
        if (session != null && session.optBoolean("host")) startHeartbeat(gen);
    }

    private void startHeartbeat(int gen) {
        Thread t = new Thread(() -> {
            while (gen == generation) {
                try {
                    Thread.sleep(5000);
                    JSONObject s = session;
                    if (s != null && s.optBoolean("host") && s.optJSONObject("members").length() > 0 && lastState != null
                            && System.currentTimeMillis() - lastBeat > HEARTBEAT_MS) {
                        JSONObject st = currentState();
                        lastState = st;
                        lastBeat = System.currentTimeMillis();
                        sessionSend(envelope("state").put("track", st.get("track")).put("pos", st.optDouble("pos")).put("playing", st.optBoolean("playing")));
                    }
                } catch (Exception ignored) {
                }
            }
        }, "amis-seance");
        t.setDaemon(true);
        t.start();
    }

    private void stream(int gen, List<String> topics) {
        long backoff = 5000;
        while (gen == generation) {
            HttpURLConnection c = null;
            try {
                long since = data.optLong("since", 0);
                c = (HttpURLConnection) new URL(RELAY + "/" + String.join(",", topics) + "/json?since=" + (since > 0 ? since : "12h")).openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(120000);
                c.setRequestProperty("User-Agent", "Audora");
                BufferedReader reader = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
                String line;
                while ((line = reader.readLine()) != null) {
                    if (gen != generation) return;
                    backoff = 5000;
                    if (line.trim().isEmpty()) continue;
                    dispatch(new JSONObject(line));
                }
            } catch (Exception e) {
                if (gen != generation) return;
                try {
                    Thread.sleep(backoff);
                } catch (InterruptedException ignored) {
                }
                backoff = Math.min(backoff * 2, 300_000);
            } finally {
                if (c != null) c.disconnect();
            }
        }
    }

    private void dispatch(JSONObject event) {
        if (!"message".equals(event.optString("event"))) return;
        synchronized (this) {
            JSONArray seen = data.optJSONArray("seen");
            String id = event.optString("id");
            for (int i = 0; i < seen.length(); i++) if (id.equals(seen.optString(i))) return;
            seen.put(id);
            while (seen.length() > 300) seen.remove(0);
            try {
                data.put("since", Math.max(data.optLong("since", 0), event.optLong("time")));
            } catch (Exception ignored) {
            }
        }
        handle(event.optString("topic"), event.optString("message"));
        save();
    }

    /** Appli fermee : on releve les messages de temps en temps (synchro de fond). */
    void pollNow() {
        List<String> topics = topics();
        if (topics.isEmpty()) return;
        try {
            long since = data.optLong("since", 0);
            for (JSONObject e : poll(String.join(",", topics), since > 0 ? String.valueOf(since) : "12h")) dispatch(e);
        } catch (Exception ignored) {
        }
    }
}
