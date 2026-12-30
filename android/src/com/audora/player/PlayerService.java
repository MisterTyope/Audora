package com.audora.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaDescription;
import android.media.MediaMetadata;
import android.media.browse.MediaBrowser;
import android.media.MediaPlayer;
import android.media.audiofx.AudioEffect;
import android.media.audiofx.LoudnessEnhancer;
import android.media.audiofx.Virtualizer;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.Process;
import android.service.media.MediaBrowserService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Lecture en arriere-plan : file d'attente, MediaSession (ecran verrouille, Bluetooth,
 * boutons des ecouteurs), notification de lecture, gestion du focus audio.
 */
public class PlayerService extends MediaBrowserService implements AudioManager.OnAudioFocusChangeListener {
    /** Commande venue du widget : l'appli est peut-etre fermee, on passe tout de suite au premier plan. */
    static final String EXTRA_FROM_WIDGET = "from_widget";
    static final String ACTION_PLAY_QUEUE = "com.audora.player.PLAY_QUEUE";
    static final String ACTION_TOGGLE = "com.audora.player.TOGGLE";
    static final String ACTION_PLAY = "com.audora.player.PLAY";
    static final String ACTION_PAUSE = "com.audora.player.PAUSE";
    static final String ACTION_NEXT = "com.audora.player.NEXT";
    static final String ACTION_PREV = "com.audora.player.PREV";
    static final String ACTION_SEEK = "com.audora.player.SEEK";
    static final String ACTION_SHUFFLE = "com.audora.player.SHUFFLE";
    static final String ACTION_REPEAT = "com.audora.player.REPEAT";
    static final String ACTION_PLAY_NEXT = "com.audora.player.PLAY_NEXT";
    static final String ACTION_ADD_QUEUE = "com.audora.player.ADD_QUEUE";
    static final String ACTION_JUMP = "com.audora.player.JUMP";
    static final String ACTION_CLEAR = "com.audora.player.CLEAR";
    static final String ACTION_SLEEP = "com.audora.player.SLEEP";
    static final String ACTION_GUEST = "com.audora.player.GUEST";
    static final int GUEST_ID = Integer.MIN_VALUE + 7;  // titre d'une seance d'ecoute, pas dans la bibliotheque

    private static final String CHANNEL = "playback";
    private static final int NOTIFICATION_ID = 1;

    public interface Listener {
        void onPlayerState(JSONObject state);
    }

    static volatile PlayerService instance;
    static volatile Listener listener;

    private MediaPlayer player;
    private MediaSession session;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private final List<Integer> queue = new ArrayList<>();
    private List<Integer> unshuffled = null;
    private int index = -1;
    private boolean shuffle = false;
    private String repeat = "off";
    private boolean prepared = false;
    private boolean playWhenReady = false;
    private boolean resumeOnFocusGain = false;
    private boolean foreground = false;
    private int pendingSeek = 0;
    private Bitmap currentArt;

    // Statistiques : ecoute en cours (temps vraiment joue, pas la position : avancer ne compte pas).
    private JSONObject listenTrack;
    private long listenStart, listenMs, playingSince;

    private void beginListen(JSONObject track) {
        flushListen(false);
        listenTrack = track;
        listenStart = System.currentTimeMillis();
        listenMs = 0;
        playingSince = isPlaying() ? listenStart : 0;
    }

    private void listenPaused() {
        if (playingSince > 0) listenMs += System.currentTimeMillis() - playingSince;
        playingSince = 0;
    }

    private void flushListen(boolean completed) {
        listenPaused();
        JSONObject track = listenTrack;
        listenTrack = null;
        if (track == null) return;
        double seconds = listenMs / 1000.0;
        double duration = track.optDouble("duration", 0);
        ListenLog.record(this, track, listenStart, seconds, completed || (duration > 0 && seconds >= 0.9 * duration));
    }

    // Seance d'ecoute, invite : l'hote choisit, on suit (voir GuestPlayer / Social).
    private boolean guest = false;
    private boolean guestPaused = false;
    private JSONObject guestTrack;
    private final Runnable guestTicker = new Runnable() {
        @Override
        public void run() {
            guestSyncNow();
            if (guest) handler.postDelayed(this, 5000);  // petits ecarts corriges en continu
        }
    };
    // Seance d'ecoute, hote : dernier etat annonce aux invites.
    private int hostTrack = Integer.MIN_VALUE;
    private boolean hostPlaying;
    private double hostPos;
    private long hostAt;

    // Minuterie de sommeil : heure d'arret, ou arret a la fin du titre en cours.
    private long sleepAt = 0;
    private boolean sleepEndOfTrack = false;

    // Fondu enchaine (option) : le titre suivant demarre en fondu pendant que celui-ci s'eteint.
    private MediaPlayer nextPlayer;
    private boolean nextPrepared = false;
    private boolean fading = false;

    // Volume egalise : correction (dB) mesuree par le PC pour chaque titre. Baisser = setVolume ;
    // monter = LoudnessEnhancer (avec son limiteur, pas de saturation).
    private float playerVol = 1f, nextVol = 1f;
    private LoudnessEnhancer enhancer, nextEnhancer;
    // Mode Spatial : image stereo elargie (effet Virtualizer d'Android, surtout au casque).
    private Virtualizer virtualizer, nextVirtualizer;
    private int nextIndex = -1;
    private long fadeStart = 0;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (sleepAt > 0 && System.currentTimeMillis() >= sleepAt) {
                sleepAt = 0;
                pause();
                return;
            }
            crossfadeStep();
            if (isPlaying() || sleepAt > 0) handler.postDelayed(this, 250);
        }
    };

    private final BroadcastReceiver noisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) pause(); // ecouteurs debranches
        }
    };

    // --- Cycle de vie ---

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        audioManager = (AudioManager) getSystemService(AUDIO_SERVICE);
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Lecture", NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        nm.createNotificationChannel(channel);

        session = new MediaSession(this, "Audora");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { if (hostAllowed("toggle")) play(); }
            @Override public void onPause() { if (hostAllowed("toggle")) pause(); }
            @Override public void onSkipToNext() { next(false); }
            @Override public void onSkipToPrevious() { prev(); }
            @Override public void onSeekTo(long pos) { if (hostAllowed("seek")) seek((int) pos); }
            @Override public void onStop() { pause(); }
            // Android Auto (et l'assistant vocal) : choisir dans la bibliotheque, ou "joue ... sur Audora".
            @Override public void onPlayFromMediaId(String mediaId, Bundle extras) { playFromMediaId(mediaId); }
            @Override public void onPlayFromSearch(String query, Bundle extras) { playFromSearch(query); }
        });
        session.setActive(true);
        setSessionToken(session.getSessionToken());
        registerReceiver(noisyReceiver, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
        restoreQueue();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) return START_NOT_STICKY;
        boolean fromWidget = intent.getBooleanExtra(EXTRA_FROM_WIDGET, false);
        if (fromWidget && !foreground) goForeground();  // demarre par le widget : Android exige le premier plan
        switch (intent.getAction()) {
            case ACTION_PLAY_QUEUE:
                playQueue(intent.getIntArrayExtra("ids"), intent.getIntExtra("index", 0), intent.getBooleanExtra("shuffle", false));
                break;
            case ACTION_TOGGLE: if (hostAllowed("toggle")) toggle(); break;
            case ACTION_PLAY: if (hostAllowed("toggle")) play(); break;
            case ACTION_PAUSE: if (hostAllowed("toggle")) pause(); break;
            case ACTION_NEXT: next(false); break;
            case ACTION_PREV: prev(); break;
            case ACTION_SEEK: if (hostAllowed("seek")) seek(intent.getIntExtra("ms", 0)); else publish(); break;
            case ACTION_SHUFFLE: setShuffle(!shuffle); break;
            case ACTION_REPEAT: cycleRepeat(); break;
            case ACTION_PLAY_NEXT: insertNext(intent.getIntExtra("id", -1)); break;
            case ACTION_ADD_QUEUE: addToQueue(intent.getIntExtra("id", -1)); break;
            case ACTION_JUMP: jump(intent.getIntExtra("index", -1)); break;
            case ACTION_CLEAR: clear(); break;
            case ACTION_SLEEP: setSleep(intent.getIntExtra("minutes", 0)); break;
            case ACTION_GUEST:
                try {
                    startGuest(new JSONObject(intent.getStringExtra("track")));
                } catch (Exception ignored) {
                }
                break;
        }
        if (fromWidget && !isPlaying()) {
            leaveForeground();
            if (currentTrack() == null) getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
        }
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return super.onBind(intent);  // Android Auto ; l'interface de l'appli passe par "instance"
    }

    // --- Android Auto : parcourir la bibliotheque ---

    private static final String ROOT = "root";

    /** Seuls Android Auto, l'assistant et le systeme peuvent parcourir la bibliotheque. */
    @Override
    public BrowserRoot onGetRoot(String clientPackageName, int clientUid, Bundle rootHints) {
        boolean trusted = clientUid == Process.myUid() || clientUid == Process.SYSTEM_UID
                || clientPackageName.startsWith("com.google.android.projection.gearhead")
                || clientPackageName.equals("com.google.android.googlequicksearchbox")
                || clientPackageName.equals("com.google.android.carassistant")
                || clientPackageName.equals("com.google.android.autosimulator")
                || clientPackageName.equals("com.android.systemui");
        return trusted ? new BrowserRoot(ROOT, null) : null;
    }

    @Override
    public void onLoadChildren(String parentId, Result<List<MediaBrowser.MediaItem>> result) {
        List<MediaBrowser.MediaItem> items = new ArrayList<>();
        try {
            if (ROOT.equals(parentId)) {
                items.add(item("shuffle", "Tout en aléatoire", "Toute ta musique", MediaBrowser.MediaItem.FLAG_PLAYABLE));
                items.add(item("recent", "Ajoutés récemment", null, MediaBrowser.MediaItem.FLAG_BROWSABLE));
                items.add(item("top", "Les plus écoutés", null, MediaBrowser.MediaItem.FLAG_BROWSABLE));
                items.add(item("playlists", "Playlists", null, MediaBrowser.MediaItem.FLAG_BROWSABLE));
            } else if ("playlists".equals(parentId)) {
                JSONArray playlists = playlists();
                for (int i = 0; i < playlists.length(); i++) {
                    JSONObject p = playlists.getJSONObject(i);
                    int count = p.optJSONArray("track_ids") == null ? 0 : p.optJSONArray("track_ids").length();
                    items.add(item("pl:" + p.optString("id"), p.optString("name"), count + " titres", MediaBrowser.MediaItem.FLAG_BROWSABLE));
                }
            } else {
                List<JSONObject> tracks = listFor(parentId);
                for (JSONObject t : tracks) {
                    items.add(item("t:" + parentId + ":" + t.optInt("id"), t.optString("title"), t.optString("artist"),
                            MediaBrowser.MediaItem.FLAG_PLAYABLE));
                }
            }
        } catch (Exception ignored) {
        }
        result.sendResult(items);
    }

    private static MediaBrowser.MediaItem item(String id, String title, String subtitle, int flags) {
        MediaDescription d = new MediaDescription.Builder().setMediaId(id).setTitle(title).setSubtitle(subtitle).build();
        return new MediaBrowser.MediaItem(d, flags);
    }

    private JSONArray playlists() {
        Object saved = Library.get(this).opt("playlists");
        return saved instanceof JSONArray ? (JSONArray) saved : new JSONArray();
    }

    private List<JSONObject> allTracks() {
        List<JSONObject> list = new ArrayList<>();
        JSONArray tracks = Library.get(this).tracks();
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject t = tracks.optJSONObject(i);
            if (t != null && Library.get(this).audioFile(t).exists()) list.add(t);
        }
        return list;
    }

    /** Titres d'une liste d'Android Auto : "recent", "top" ou "pl:<id>". */
    private List<JSONObject> listFor(String listId) throws Exception {
        List<JSONObject> tracks = allTracks();
        if ("recent".equals(listId)) {
            tracks.sort(Comparator.comparingDouble((JSONObject t) -> -t.optDouble("added_at", 0)));
            return tracks.subList(0, Math.min(100, tracks.size()));
        }
        if ("top".equals(listId)) {
            tracks.removeIf((t) -> t.optInt("play_count") == 0);
            tracks.sort(Comparator.comparingInt((JSONObject t) -> -t.optInt("play_count")));
            return tracks.subList(0, Math.min(100, tracks.size()));
        }
        if (listId.startsWith("pl:")) {
            JSONArray playlists = playlists();
            for (int i = 0; i < playlists.length(); i++) {
                JSONObject p = playlists.getJSONObject(i);
                if (!listId.equals("pl:" + p.optString("id"))) continue;
                List<JSONObject> ordered = new ArrayList<>();
                JSONArray ids = p.optJSONArray("track_ids");
                for (int j = 0; ids != null && j < ids.length(); j++) {
                    for (JSONObject t : tracks) if (t.optInt("id") == ids.optInt(j)) { ordered.add(t); break; }
                }
                return ordered;
            }
        }
        return new ArrayList<>();
    }

    private static int[] ids(List<JSONObject> tracks) {
        int[] ids = new int[tracks.size()];
        for (int i = 0; i < ids.length; i++) ids[i] = tracks.get(i).optInt("id");
        return ids;
    }

    private void playFromMediaId(String mediaId) {
        try {
            if ("shuffle".equals(mediaId)) {
                playQueue(ids(allTracks()), 0, true);
                return;
            }
            if (!mediaId.startsWith("t:")) return;
            int cut = mediaId.lastIndexOf(':');
            String listId = mediaId.substring(2, cut);
            int trackId = Integer.parseInt(mediaId.substring(cut + 1));
            List<JSONObject> list = listFor(listId);
            int start = 0;
            for (int i = 0; i < list.size(); i++) if (list.get(i).optInt("id") == trackId) start = i;
            playQueue(ids(list), start, false);
        } catch (Exception ignored) {
        }
    }

    /** "Joue Daft Punk sur Audora" : l'artiste, sinon le titre ; rien de precis : tout en aleatoire. */
    private void playFromSearch(String query) {
        List<JSONObject> tracks = allTracks();
        String q = query == null ? "" : Suggestions.key(query);
        if (q.isEmpty()) {
            playQueue(ids(tracks), 0, true);
            return;
        }
        List<JSONObject> byArtist = new ArrayList<>(), byTitle = new ArrayList<>();
        for (JSONObject t : tracks) {
            String artist = Suggestions.key(t.optString("artist")), title = Suggestions.key(t.optString("title"));
            if (!artist.isEmpty() && (artist.contains(q) || q.contains(artist))) byArtist.add(t);
            else if (!title.isEmpty() && (title.contains(q) || q.contains(title))) byTitle.add(t);
        }
        if (!byArtist.isEmpty()) playQueue(ids(byArtist), 0, true);
        else if (!byTitle.isEmpty()) playQueue(ids(byTitle), 0, false);
        else playQueue(ids(tracks), 0, true);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Appli fermee depuis les applis recentes : on arrete tout et la notification disparait.
        // (La file et la position sont gardees : la lecture reprend la ou elle en etait a la reouverture.)
        if (isPlaying()) pause();
        saveQueue();
        stopForeground(STOP_FOREGROUND_REMOVE);
        foreground = false;
        getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        flushListen(false);
        releaseEnhancer(enhancer);
        releaseEnhancer(nextEnhancer);
        releaseEnhancer(virtualizer);
        releaseEnhancer(nextVirtualizer);
        saveQueue();
        try { unregisterReceiver(noisyReceiver); } catch (Exception ignored) { }
        handler.removeCallbacks(ticker);
        cancelCrossfade();
        if (player != null) player.release();
        session.release();
        abandonFocus();
        getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
        instance = null;
        super.onDestroy();
    }

    // --- File d'attente ---

    private void playQueue(int[] ids, int start, boolean shuffleFlag) {
        if (ids == null || ids.length == 0) return;
        queue.clear();
        for (int id : ids) queue.add(id);
        index = Math.max(0, Math.min(start, queue.size() - 1));
        unshuffled = null;
        if (shuffleFlag) {
            shuffle = true;
            index = (int) (Math.random() * queue.size());
        }
        if (shuffle) applyShuffle();
        load(true, 0);
    }

    private void applyShuffle() {
        unshuffled = new ArrayList<>(queue);
        int current = queue.get(index);
        List<Integer> rest = new ArrayList<>(queue);
        rest.remove(index);
        Collections.shuffle(rest);
        queue.clear();
        queue.add(current);
        queue.addAll(rest);
        index = 0;
    }

    private void setShuffle(boolean on) {
        if (on == shuffle) return;
        shuffle = on;
        if (index < 0) { publish(); return; }
        if (on) {
            applyShuffle();
        } else if (unshuffled != null) {
            int current = queue.get(index);
            queue.clear();
            queue.addAll(unshuffled);
            index = Math.max(0, queue.indexOf(current));
            unshuffled = null;
        }
        saveQueue();
        publish();
    }

    private void cycleRepeat() {
        repeat = "off".equals(repeat) ? "all" : "all".equals(repeat) ? "one" : "off";
        saveQueue();
        publish();
    }

    private void insertNext(int id) {
        if (id < 0) return;
        if (index < 0) { playQueue(new int[]{id}, 0, false); return; }
        queue.add(index + 1, id);
        if (unshuffled != null) unshuffled.add(id);
        saveQueue();
        publish();
    }

    private void addToQueue(int id) {
        if (id < 0) return;
        if (index < 0) { playQueue(new int[]{id}, 0, false); return; }
        queue.add(id);
        if (unshuffled != null) unshuffled.add(id);
        saveQueue();
        publish();
    }

    private void jump(int newIndex) {
        if (newIndex < 0 || newIndex >= queue.size()) return;
        index = newIndex;
        load(true, 0);
    }

    /** Plus rien a lire (toutes les musiques supprimees) : on arrete tout. */
    private void clear() {
        flushListen(false);
        cancelCrossfade();
        sleepAt = 0;
        sleepEndOfTrack = false;
        if (player != null) {
            player.release();
            player = null;
        }
        prepared = false;
        queue.clear();
        unshuffled = null;
        index = -1;
        leaveForeground();
        getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
        abandonFocus();
        saveQueue();
        publish();
    }

    // --- Lecture ---

    private JSONObject currentTrack() {
        if (index < 0 || index >= queue.size()) return null;
        if (queue.get(index) == GUEST_ID) return guestTrack;
        return Library.get(this).track(queue.get(index));
    }

    // --- Seance d'ecoute ---

    private void startGuest(JSONObject t) {
        guest = true;
        guestPaused = false;
        cancelCrossfade();
        queue.clear();
        unshuffled = null;
        if (t.has("local_id")) {
            queue.add(t.optInt("local_id"));
        } else {
            guestTrack = t;
            try {
                t.put("id", GUEST_ID);
            } catch (Exception ignored) {
            }
            queue.add(GUEST_ID);
        }
        index = 0;
        load(false, 0);
        handler.removeCallbacks(guestTicker);
        handler.postDelayed(guestTicker, 5000);
    }

    void guestStart(JSONObject t) {
        handler.post(() -> startGuest(t));
    }

    /** Nouvelles de l'hote : on se cale. */
    void guestSync() {
        handler.post(this::guestSyncNow);
    }

    private void guestSyncNow() {
        if (!guest || player == null || !prepared) return;
        JSONObject st = GuestPlayer.state();
        if (st == null) return;
        int want = (int) (GuestPlayer.expected() * 1000);
        int pos = player.getCurrentPosition();
        if (!st.optBoolean("playing") || st.optJSONObject("track") == null) {
            if (player.isPlaying()) pause();
            if (Math.abs(pos - want) > 1000) player.seekTo(want);
            return;
        }
        if (guestPaused) return;
        if (Math.abs(pos - want) > 1500) player.seekTo(want);
        if (!player.isPlaying()) play();
    }

    /** Fin de la seance (ou on la quitte) : le lecteur s'arrete. */
    void endGuest() {
        handler.post(() -> {
            boolean was = guest;
            guest = false;
            guestPaused = false;
            handler.removeCallbacks(guestTicker);
            GuestPlayer.reset();
            if (was) {
                clear();
                publish();
            }
            guestTrack = null;
        });
    }

    // Seance, hote : le relais gratuit accepte 250 messages par jour et par connexion, donc pas de
    // lecture/pause en rafale (3 s) ni de deplacements a repetition dans le morceau (30 s).
    private long lastHostToggle, lastHostSeek;

    private boolean hostAllowed(String kind) {
        if (!Social.get(this).hosting()) return true;
        long now = System.currentTimeMillis();
        boolean seekKind = "seek".equals(kind);
        long wait = (seekKind ? lastHostSeek + 30_000 : lastHostToggle + 3_000) - now;
        if (wait > 0) {
            MainActivity activity = MainActivity.current;
            if (activity != null) {
                try {
                    activity.emit("toast", new JSONObject().put("message", seekKind
                            ? "Pendant une séance, tu pourras te déplacer dans le morceau dans " + ((wait + 999) / 1000) + " s"
                            : "Patiente un instant avant de relancer ou mettre en pause").toString());
                } catch (Exception ignored) {
                }
            }
            return false;
        }
        if (seekKind) lastHostSeek = now; else lastHostToggle = now;
        return true;
    }

    /** Hote : annonce le titre en cours tout de suite (seance qui commence). */
    void republish() {
        handler.post(() -> {
            hostTrack = Integer.MIN_VALUE;
            publish();
        });
    }

    private void hostReport() {
        Social social = Social.get(this);
        if (!social.hosting()) {
            hostTrack = Integer.MIN_VALUE;
            return;
        }
        JSONObject track = currentTrack();
        int id = track == null ? -1 : track.optInt("id");
        boolean playing = isPlaying();
        double pos = player != null && prepared ? player.getCurrentPosition() / 1000.0 : 0;
        double expected = hostPos + (hostPlaying ? (System.currentTimeMillis() - hostAt) / 1000.0 : 0);
        if (id == hostTrack && playing == hostPlaying && Math.abs(pos - expected) < 2) return;  // rien de neuf
        hostTrack = id;
        hostPlaying = playing;
        hostPos = pos;
        hostAt = System.currentTimeMillis();
        social.hostUpdate(track != null && id != GUEST_ID ? track : null, pos, playing);
    }

    private void load(boolean autoplay, int seekTo) {
        JSONObject track = currentTrack();
        if (track == null) {
            // titre retire du telephone entre-temps : on passe au suivant
            if (index >= 0 && index < queue.size()) {
                queue.remove(index);
                if (index < queue.size()) load(autoplay, 0);
                else { index = queue.size() - 1; publish(); }
            }
            return;
        }
        String source = track.has("url") ? track.optString("url") : Library.get(this).audioFile(track).getPath();
        beginListen(track);
        cancelCrossfade();
        releaseEnhancer(enhancer);
        enhancer = null;
        releaseEnhancer(virtualizer);
        virtualizer = null;
        if (player != null) player.release();
        prepared = false;
        playWhenReady = autoplay;
        pendingSeek = seekTo;
        player = new MediaPlayer();
        player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
        player.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
        float db = normalization(track);
        playerVol = attenuation(db);
        enhancer = boost(player, db);
        virtualizer = spatial(player);
        player.setVolume(playerVol, playerVol);
        player.setOnPreparedListener(mp -> {
            prepared = true;
            if (pendingSeek > 0) mp.seekTo(pendingSeek);
            if (guest) guestSyncNow();
            else if (playWhenReady) play();
            else publish();
        });
        player.setOnCompletionListener(mp -> onTrackCompleted());
        player.setOnErrorListener((mp, what, extra) -> {
            prepared = false;
            publish();
            return true;
        });
        try {
            player.setDataSource(source);
            player.prepareAsync();
        } catch (Exception e) {
            publish();
            return;
        }
        updateSessionMetadata(track);
        if (autoplay && !guest) Library.get(this).recordPlay(track.optInt("id"));
        saveQueue();
        publish();
    }

    /** Deplace un titre dans la file d'attente (glisser-deposer depuis l'appli). */
    void moveInQueue(int from, int to) {
        handler.post(() -> {
            if (from < 0 || to < 0 || from >= queue.size() || to >= queue.size() || from == to) return;
            Integer id = queue.remove(from);
            queue.add(to, id);
            if (from == index) index = to;
            else if (from < index && to >= index) index--;
            else if (from > index && to <= index) index++;
            cancelCrossfade();  // le titre suivant a peut-etre change
            saveQueue();
            publish();
        });
    }

    // --- Volume egalise ---

    private float normalization(JSONObject track) {
        if (track == null || !track.has("gain") || track.isNull("gain")) return 0f;
        if (!Library.get(this).getBool("normalize", true)) return 0f;
        return (float) track.optDouble("gain", 0);
    }

    private static float attenuation(float db) {
        return db < 0 ? (float) Math.pow(10, db / 20.0) : 1f;
    }

    private static LoudnessEnhancer boost(MediaPlayer mp, float db) {
        if (db <= 0.05f) return null;
        try {
            LoudnessEnhancer e = new LoudnessEnhancer(mp.getAudioSessionId());
            e.setTargetGain(Math.round(db * 100));  // en millibels
            e.setEnabled(true);
            return e;
        } catch (Exception e) {
            return null;  // effet indisponible sur ce telephone : volume normal
        }
    }

    private Virtualizer spatial(MediaPlayer mp) {
        if (!Library.get(this).getBool("spatial", false)) return null;
        try {
            Virtualizer v = new Virtualizer(0, mp.getAudioSessionId());
            if (v.getStrengthSupported()) v.setStrength((short) 750);
            v.setEnabled(true);
            return v;
        } catch (Exception e) {
            return null;  // effet indisponible sur ce telephone
        }
    }

    private static void releaseEnhancer(AudioEffect e) {
        if (e != null) {
            try { e.release(); } catch (Exception ignored) { }
        }
    }

    /** Reglage "Volume egalise" change : on l'applique tout de suite au titre en cours. */
    void refreshGain() {
        handler.post(() -> {
            if (player == null) return;
            float db = normalization(currentTrack());
            releaseEnhancer(enhancer);
            playerVol = attenuation(db);
            enhancer = boost(player, db);
            releaseEnhancer(virtualizer);
            virtualizer = spatial(player);
            if (!fading) player.setVolume(playerVol, playerVol);
        });
    }

    private void updateSessionMetadata(JSONObject track) {
        currentArt = null;
        File cover = Library.get(this).coverFile(track.optInt("id"));
        if (cover.exists()) currentArt = BitmapFactory.decodeFile(cover.getPath());
        session.setMetadata(new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, track.optString("title"))
                .putString(MediaMetadata.METADATA_KEY_ARTIST, track.optString("artist"))
                .putString(MediaMetadata.METADATA_KEY_ALBUM, track.optString("album"))
                .putLong(MediaMetadata.METADATA_KEY_DURATION, (long) (track.optDouble("duration", 0) * 1000))
                .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, currentArt)
                .build());
    }

    private void onTrackCompleted() {
        flushListen(true);
        beginListen(currentTrack());  // repetition du titre : nouvelle ecoute
        if (guest) {  // seance : on attend le titre suivant choisi par l'hote
            pause();
            return;
        }
        if (fading) {  // le titre suivant joue deja en fondu
            finishCrossfade();
            return;
        }
        if (sleepEndOfTrack) {
            sleepEndOfTrack = false;
            if (player != null && prepared) player.seekTo(0);
            pause();
            return;
        }
        next(true);
    }

    // --- Minuterie de sommeil ---

    /** minutes > 0 : arret dans X minutes ; -1 : a la fin du titre ; 0 : annuler. */
    private void setSleep(int minutes) {
        sleepEndOfTrack = minutes == -1;
        sleepAt = minutes > 0 ? System.currentTimeMillis() + minutes * 60_000L : 0;
        handler.removeCallbacks(ticker);
        handler.post(ticker);
        publish();
    }

    // --- Fondu enchaine ---

    private int upcomingIndex() {
        if (index + 1 < queue.size()) return index + 1;
        return "all".equals(repeat) && queue.size() > 1 ? 0 : -1;
    }

    private void crossfadeStep() {
        int seconds = Library.get(this).crossfadeSeconds();
        if (seconds <= 0 || "one".equals(repeat) || sleepEndOfTrack || !isPlaying()) {
            if (!isPlaying() || seconds <= 0) cancelCrossfade();
            return;
        }
        int fadeMs = seconds * 1000;
        int duration = player.getDuration();
        int remaining = duration - player.getCurrentPosition();
        if (duration <= fadeMs * 3) return;  // titre trop court pour un fondu
        int upcoming = upcomingIndex();
        if (upcoming < 0) return;
        if (nextPlayer == null && remaining <= fadeMs + 5000) prepareNext(upcoming);
        long now = System.currentTimeMillis();
        if (!fading && nextPrepared && remaining <= fadeMs) {
            nextPlayer.setVolume(0f, 0f);
            nextPlayer.start();
            fading = true;
            fadeStart = now;
        }
        if (fading) {
            float f = Math.min(1f, (now - fadeStart) / (float) fadeMs);
            player.setVolume((1f - f) * playerVol, (1f - f) * playerVol);
            nextPlayer.setVolume(f * nextVol, f * nextVol);
            if (f >= 1f) finishCrossfade();
        }
    }

    private void prepareNext(int upcoming) {
        JSONObject track = Library.get(this).track(queue.get(upcoming));
        if (track == null) return;
        nextIndex = upcoming;
        nextPrepared = false;
        nextPlayer = new MediaPlayer();
        nextPlayer.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
        nextPlayer.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
        float db = normalization(track);
        nextVol = attenuation(db);
        nextEnhancer = boost(nextPlayer, db);
        nextVirtualizer = spatial(nextPlayer);
        nextPlayer.setOnPreparedListener(mp -> nextPrepared = true);
        nextPlayer.setOnErrorListener((mp, what, extra) -> {
            cancelCrossfade();
            return true;
        });
        try {
            nextPlayer.setDataSource(Library.get(this).audioFile(track).getPath());
            nextPlayer.prepareAsync();
        } catch (Exception e) {
            cancelCrossfade();
        }
    }

    /** Le titre suivant prend la place de l'actuel (fin du fondu). */
    private void finishCrossfade() {
        if (nextPlayer == null) return;
        MediaPlayer old = player;
        player = nextPlayer;
        nextPlayer = null;
        fading = false;
        nextPrepared = false;
        index = nextIndex;
        prepared = true;
        if (old != null) old.release();
        releaseEnhancer(enhancer);
        enhancer = nextEnhancer;
        nextEnhancer = null;
        releaseEnhancer(virtualizer);
        virtualizer = nextVirtualizer;
        nextVirtualizer = null;
        playerVol = nextVol;
        player.setVolume(playerVol, playerVol);
        player.setOnCompletionListener(mp -> onTrackCompleted());
        player.setOnErrorListener((mp, what, extra) -> {
            prepared = false;
            publish();
            return true;
        });
        JSONObject track = currentTrack();
        if (track != null) {
            updateSessionMetadata(track);
            Library.get(this).recordPlay(track.optInt("id"));
        }
        beginListen(track);
        playingSince = System.currentTimeMillis();
        saveQueue();
        publish();
    }

    private void cancelCrossfade() {
        releaseEnhancer(nextEnhancer);
        nextEnhancer = null;
        releaseEnhancer(nextVirtualizer);
        nextVirtualizer = null;
        if (nextPlayer != null) {
            try { nextPlayer.release(); } catch (Exception ignored) { }
        }
        nextPlayer = null;
        nextPrepared = false;
        if (fading && player != null) {
            try { player.setVolume(playerVol, playerVol); } catch (Exception ignored) { }
        }
        fading = false;
    }

    boolean isPlaying() {
        try {
            return player != null && prepared && player.isPlaying();
        } catch (IllegalStateException e) {
            return false;
        }
    }

    private void toggle() {
        if (guest) {  // invite : pause pour soi ; a la reprise, on se recale sur l'hote
            guestPaused = isPlaying();
            if (guestPaused) pause(); else guestSyncNow();
            return;
        }
        if (isPlaying()) pause(); else play();
    }

    private void play() {
        if (player == null) {
            if (index >= 0) load(true, 0);
            return;
        }
        if (!prepared) { playWhenReady = true; return; }
        if (!requestFocus()) return;
        player.start();
        if (playingSince == 0) playingSince = System.currentTimeMillis();
        goForeground();
        handler.removeCallbacks(ticker);
        handler.post(ticker);
        publish();
    }

    private void pause() {
        cancelCrossfade();
        if (player != null && prepared && player.isPlaying()) player.pause();
        listenPaused();
        playWhenReady = false;
        saveQueue();
        leaveForeground();
        publish();
    }

    private void next(boolean auto) {
        if (guest) {
            if (auto) pause();
            return;
        }
        if (queue.isEmpty()) return;
        if (auto && "one".equals(repeat) && player != null) {
            player.seekTo(0);
            player.start();
            playingSince = System.currentTimeMillis();
            return;
        }
        if (index < queue.size() - 1) {
            index++;
            load(true, 0);
        } else if ("all".equals(repeat)) {
            index = 0;
            load(true, 0);
        } else if (auto) {
            if (player != null && prepared) player.seekTo(0);
            pause();
        }
    }

    private void prev() {
        if (guest || queue.isEmpty()) return;
        int position = player != null && prepared ? player.getCurrentPosition() : 0;
        if (position > 3000 || index <= 0) {
            seek(0);
            return;
        }
        index--;
        load(true, 0);
    }

    private void seek(int ms) {
        if (guest) {
            publish();
            return;
        }
        cancelCrossfade();
        if (player != null && prepared) player.seekTo(Math.max(0, ms));
        publish();
    }

    // --- Focus audio (appels, autres applis) ---

    private boolean requestFocus() {
        if (focusRequest == null) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    .setOnAudioFocusChangeListener(this)
                    .build();
        }
        return audioManager.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void abandonFocus() {
        if (focusRequest != null) audioManager.abandonAudioFocusRequest(focusRequest);
    }

    @Override
    public void onAudioFocusChange(int change) {
        switch (change) {
            case AudioManager.AUDIOFOCUS_LOSS:
                resumeOnFocusGain = false;
                pause();
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                resumeOnFocusGain = isPlaying();
                pause();
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                if (player != null) player.setVolume(0.3f * playerVol, 0.3f * playerVol);
                break;
            case AudioManager.AUDIOFOCUS_GAIN:
                if (player != null) player.setVolume(playerVol, playerVol);
                if (resumeOnFocusGain) play();
                resumeOnFocusGain = false;
                break;
        }
    }

    // --- Notification ---

    private PendingIntent action(String action) {
        Intent intent = new Intent(this, PlayerService.class).setAction(action);
        return PendingIntent.getService(this, action.hashCode(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification buildNotification() {
        JSONObject track = currentTrack();
        boolean playing = isPlaying();
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_audora)
                .setContentTitle(track != null ? track.optString("title") : "Audora")
                .setContentText(track != null ? track.optString("artist") : "")
                .setLargeIcon(currentArt)
                .setContentIntent(contentIntent)
                .setDeleteIntent(action(ACTION_PAUSE))
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(playing)
                .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_prev), "Précédent", action(ACTION_PREV)).build())
                .addAction(new Notification.Action.Builder(Icon.createWithResource(this, playing ? R.drawable.ic_pause : R.drawable.ic_play),
                        playing ? "Pause" : "Lecture", action(ACTION_TOGGLE)).build())
                .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_next), "Suivant", action(ACTION_NEXT)).build())
                .setStyle(new Notification.MediaStyle()
                        .setMediaSession(session.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2));
        return builder.build();
    }

    private void goForeground() {
        Notification notification = buildNotification();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            foreground = true;
        } catch (Exception e) {
            // Android peut refuser le premier plan depuis l'arriere-plan : on affiche au moins la notification
            getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification);
        }
    }

    private void leaveForeground() {
        if (foreground) {
            stopForeground(STOP_FOREGROUND_DETACH); // la notification reste, mais peut etre balayee
            foreground = false;
        }
        if (currentTrack() != null) {
            getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, buildNotification());
        }
    }

    // --- Etat pour l'interface ---

    JSONObject state() {
        JSONObject s = new JSONObject();
        try {
            JSONObject track = currentTrack();
            s.put("track", track != null ? track.optInt("id") : JSONObject.NULL);
            s.put("playing", isPlaying());
            s.put("position", player != null && prepared ? player.getCurrentPosition() : pendingSeek);
            s.put("duration", player != null && prepared ? player.getDuration() : 0);
            s.put("index", index);
            JSONArray q = new JSONArray();
            for (int id : queue) q.put(id);
            s.put("queue", q);
            s.put("shuffle", shuffle);
            s.put("repeat", repeat);
            s.put("sleep_at", sleepAt);
            s.put("sleep_end_of_track", sleepEndOfTrack);
            s.put("guest", guest);
            if (track != null && track.optInt("id") == GUEST_ID) {
                s.put("remote", new JSONObject().put("title", track.optString("title")).put("artist", track.optString("artist"))
                        .put("thumb", track.optString("thumb")).put("source_id", track.optString("source_id")));
            }
        } catch (Exception ignored) {
        }
        return s;
    }

    private void publish() {
        boolean playing = isPlaying();
        long position = player != null && prepared ? player.getCurrentPosition() : 0;
        session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                        | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                        | PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_STOP
                        | PlaybackState.ACTION_PLAY_FROM_MEDIA_ID | PlaybackState.ACTION_PLAY_FROM_SEARCH)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, position, playing ? 1f : 0f)
                .build());
        if (foreground) getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, buildNotification());
        PlayerWidget.update(this, currentTrack(), playing, currentArt);
        Listener l = listener;
        if (l != null) l.onPlayerState(state());
        hostReport();
    }

    // --- Sauvegarde (reprendre la ou on s'etait arrete) ---

    private void saveQueue() {
        if (guest) return;  // titre d'une seance : rien a retenir
        StringBuilder ids = new StringBuilder();
        for (int id : queue) ids.append(id).append(',');
        int position = 0;
        try {
            if (player != null && prepared) position = player.getCurrentPosition();
        } catch (IllegalStateException ignored) {
        }
        getSharedPreferences("player", MODE_PRIVATE).edit()
                .putString("queue", ids.toString())
                .putInt("index", index)
                .putInt("position", position)
                .putBoolean("shuffle", shuffle)
                .putString("repeat", repeat)
                .apply();
    }

    private void restoreQueue() {
        SharedPreferences prefs = getSharedPreferences("player", MODE_PRIVATE);
        queue.clear();
        for (String part : prefs.getString("queue", "").split(",")) {
            if (!part.isEmpty()) {
                try { queue.add(Integer.parseInt(part)); } catch (NumberFormatException ignored) { }
            }
        }
        index = Math.min(prefs.getInt("index", -1), queue.size() - 1);
        shuffle = prefs.getBoolean("shuffle", false);
        repeat = prefs.getString("repeat", "off");
        if (index >= 0) load(false, prefs.getInt("position", 0));
    }
}
