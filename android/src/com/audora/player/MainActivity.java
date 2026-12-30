package com.audora.player;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Ecran unique : l'interface (HTML/CSS/JS dans assets/www) affichee dans une WebView,
 * reliee a la lecture (PlayerService) et a la synchro (SyncManager) via window.Android.
 */
public class MainActivity extends Activity implements PlayerService.Listener {
    private static final String HOST = "app.audora";
    private WebView web;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#17121F"));
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setTextZoom(100);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serve(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !HOST.equals(request.getUrl().getHost()); // aucune navigation hors de l'appli
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");
        web.loadUrl("https://" + HOST + "/index.html");

        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
        startService(new Intent(this, PlayerService.class)); // reprend la file d'attente sauvegardee
        SyncJobService.schedule(this, Library.get(this).getBool("background_sync", true));
        SyncJobService.scheduleSocial(this);
    }

    /** Sert les fichiers de l'interface et les pochettes, sans serveur ni acces fichier direct. */
    private WebResourceResponse serve(Uri uri) {
        if (!HOST.equals(uri.getHost())) return null;
        String path = uri.getPath() == null ? "/" : uri.getPath();
        try {
            if (path.startsWith("/cover/")) {
                int id = Integer.parseInt(path.substring(7));
                File cover = Library.get(this).coverFile(id);
                if (!cover.exists()) return notFound();
                return new WebResourceResponse("image/jpeg", null, new FileInputStream(cover));
            }
            if (path.equals("/")) path = "/index.html";
            if (path.contains("..")) return notFound();
            InputStream in = getAssets().open("www" + path);
            return new WebResourceResponse(mime(path), "utf-8", in);
        } catch (Exception e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        Map<String, String> headers = new HashMap<>();
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, null);
    }

    private static String mime(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    static volatile boolean visible;
    static volatile MainActivity current;
    private boolean waitingInstallPermission;

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        current = this;
        Social.get(this).setForeground(true);  // messages des amis en direct tant que l'appli est ouverte
        FriendsService.update(this);  // et appli fermee, si le reglage est active
        if (waitingInstallPermission) {
            // Retour de l'ecran "Installer des applis inconnues".
            waitingInstallPermission = false;
            continueUpdate();
        }
        new Thread(() -> {
            AppUpdater.checkGithub(this, false);
            AppUpdater.autoInstall(this);
            emit("update", "{\"status\":\"checked\"}");
        }).start();
        PlayerService.listener = this;
        PlayerService service = PlayerService.instance;
        if (service != null) onPlayerState(service.state());
        emit("resume", "null");
        openRequestedView(getIntent());
    }

    /** Notification d'un ami touchee : on ouvre l'onglet Amis. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openRequestedView(intent);
    }

    private void openRequestedView(Intent intent) {
        String view = intent == null ? null : intent.getStringExtra("view");
        if ("friends".equals(view)) {
            intent.removeExtra("view");
            emit("open_view", "{\"view\":\"friends\"}");
        }
    }

    @Override
    protected void onPause() {
        visible = false;
        Social.get(this).setForeground(false);
        PlayerService.listener = null;
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        // L'interface gere le retour (fermer le lecteur, revenir a la page precedente) ; sinon on passe en arriere-plan.
        web.evaluateJavascript("window.onBack ? window.onBack() : false", value -> {
            if (!"true".equals(value)) moveTaskToBack(true);
        });
    }

    @Override
    public void onPlayerState(JSONObject state) {
        emit("state", state.toString());
    }

    // Recherche et apercus : en parallele ; telechargements : un par un.
    private static final java.util.concurrent.ExecutorService YT_EXEC = java.util.concurrent.Executors.newFixedThreadPool(2);
    private static final java.util.concurrent.ExecutorService DL_EXEC = java.util.concurrent.Executors.newSingleThreadExecutor();

    private static String friendly(Exception e) {
        String name = e.getClass().getSimpleName();
        if (e instanceof java.net.UnknownHostException || e instanceof java.net.SocketTimeoutException
                || e instanceof java.net.ConnectException) {
            return "Pas de connexion à internet.";
        }
        if (name.contains("ReCaptcha")) return "YouTube demande une pause : réessaie dans quelques minutes.";
        if (name.contains("AgeRestricted")) return "Vidéo réservée aux adultes : télécharge-la depuis le PC.";
        if (name.contains("GeographicRestriction") || name.contains("ContentNotAvailable") || name.contains("Private")) {
            return "Vidéo indisponible.";
        }
        String message = e.getMessage();
        return message == null || message.isEmpty() ? "YouTube ne répond pas comme prévu : réessaie plus tard." : message;
    }

    private void replyError(JSONObject response, Exception e) {
        try {
            response.put("ok", false).put("message", friendly(e));
        } catch (Exception ignored) {
        }
    }

    private void progress(String videoId, String status, double fraction, String error) {
        try {
            JSONObject event = new JSONObject().put("id", videoId).put("status", status).put("progress", fraction);
            if (error != null) event.put("error", error);
            emit("ytdl", event.toString());
        } catch (Exception ignored) {
        }
    }

    private void downloadOnPhone(String videoId, String title, String artist, String rawTitle, String thumb) {
        Library lib = Library.get(this);
        File file = null;
        int id = 0;
        try {
            progress(videoId, "downloading", 0, null);
            YouTube.Audio audio = YouTube.audio(videoId);
            id = lib.nextLocalId();
            JSONObject track = new JSONObject().put("id", id).put("title", title).put("artist", artist)
                    .put("album", "").put("duration", audio.duration).put("ext", "." + audio.ext)
                    .put("source_id", videoId).put("raw_title", rawTitle).put("thumb", thumb)
                    .put("provisional", true).put("sent", false).put("direct", true)
                    .put("added_at", System.currentTimeMillis() / 1000.0).put("play_count", 0);
            file = lib.audioFile(track);
            final long[] last = {0};
            YouTube.download(audio.url, file, (done, total) -> {
                long now = System.currentTimeMillis();
                if (now - last[0] > 400 && total > 0) {
                    last[0] = now;
                    progress(videoId, "downloading", (double) done / total, null);
                }
                return true;
            });
            try {
                byte[] cover = YouTube.fetch(audio.thumb);
                try (java.io.FileOutputStream out = new java.io.FileOutputStream(lib.coverFile(id))) {
                    out.write(cover);
                }
                track.put("cover", true);
            } catch (Exception ignored) {
                track.put("cover", false);  // pas de pochette : la musique s'ecoute quand meme
            }
            track.put("size", file.length());
            lib.addLocalTrack(track);
            progress(videoId, "done", 1, null);
        } catch (Exception e) {
            if (file != null) file.delete();
            if (id != 0) lib.coverFile(id).delete();
            progress(videoId, "error", 0, friendly(e));
        }
    }

    private void updateEvent(String status, String message) {
        try {
            JSONObject event = new JSONObject().put("status", status);
            if (message != null) event.put("message", message);
            emit("update", event.toString());
        } catch (Exception ignored) {
        }
    }

    /** Installation refusee ou ratee (appele par AppUpdater.StatusReceiver). */
    void updateFailed(String message) {
        updateEvent("error", message == null || message.isEmpty() ? "Mise à jour non installée." : message);
    }

    /** Installe la nouvelle version ; autorisation refusee : ancien systeme (navigateur). */
    private void continueUpdate() {
        JSONObject info = AppUpdater.available(this);
        if (info == null) {
            JSONObject old = AppUpdater.legacy(this);  // PC encore en ancienne version : pas d'empreinte
            if (old != null) openInBrowser(old.optString("url"));
            return;
        }
        if (AppUpdater.canInstall(this)) {
            new Thread(() -> AppUpdater.install(this, info, this::updateEvent)).start();
        } else {
            openInBrowser(info.optString("url"));
        }
    }

    private void openInBrowser(String url) {
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        updateEvent("browser", null);
    }

    private Uri saveToPictures(byte[] png, String name) throws Exception {
        android.content.ContentResolver resolver = getContentResolver();
        if (Build.VERSION.SDK_INT >= 29) {
            android.content.ContentValues values = new android.content.ContentValues();
            values.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, name);
            values.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png");
            values.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Audora");
            Uri uri = resolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new Exception("stockage indisponible");
            try (java.io.OutputStream out = resolver.openOutputStream(uri)) {
                out.write(png);
            }
            return uri;
        }
        // Android 8 et 9 : ancienne methode (autorisation de stockage, deja demandee pour les sonneries).
        android.graphics.Bitmap bitmap = android.graphics.BitmapFactory.decodeByteArray(png, 0, png.length);
        String url = android.provider.MediaStore.Images.Media.insertImage(resolver, bitmap, name, "Récap Audora");
        if (url == null) throw new Exception("autorise le stockage dans les réglages d'Android");
        return Uri.parse(url);
    }

    void emit(String event, String json) {
        runOnUiThread(() -> web.evaluateJavascript(
                "window.onNative && window.onNative(" + JSONObject.quote(event) + "," + json + ")", null));
    }

    private void command(String action, Intent extras) {
        Intent intent = new Intent(this, PlayerService.class).setAction(action);
        if (extras != null) intent.putExtras(extras);
        startService(intent);
    }

    /** Fonctions appelables depuis le JavaScript : window.Android.xxx(). */
    // --- Sonneries : ecoute du passage choisi, puis creation (voir Ringtones.java) ---

    private MediaPlayer snippetPlayer;
    private final android.os.Handler snippetHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Uri lastRingtone;
    private String lastRingtoneType;

    private void stopSnippet() {
        snippetHandler.removeCallbacksAndMessages(null);
        if (snippetPlayer != null) {
            try { snippetPlayer.release(); } catch (Exception ignored) { }
            snippetPlayer = null;
        }
    }

    private void playSnippet(int id, int startMs, int durationMs) {
        stopSnippet();
        JSONObject track = Library.get(this).track(id);
        if (track == null) return;
        command(PlayerService.ACTION_PAUSE, null);  // la musique en cours s'arrete pendant l'ecoute
        try {
            snippetPlayer = new MediaPlayer();
            snippetPlayer.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
            snippetPlayer.setDataSource(Library.get(this).audioFile(track).getPath());
            snippetPlayer.setOnPreparedListener(mp -> {
                mp.seekTo(startMs);
                mp.start();
                snippetHandler.postDelayed(() -> { stopSnippet(); emit("snippet_end", "null"); }, durationMs);
            });
            snippetPlayer.prepareAsync();
        } catch (Exception e) {
            stopSnippet();
        }
    }

    private void createRingtone(int id, long startMs, long endMs, String type) {
        new Thread(() -> {
            JSONObject result = new JSONObject();
            try {
                JSONObject track = Library.get(this).track(id);
                if (track == null) throw new Exception("Ce titre n'est plus sur le téléphone.");
                if (endMs <= startMs || endMs - startMs > Ringtones.MAX_MS) throw new Exception("Passage de 40 secondes au plus.");
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                        && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                    runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 2));
                    throw new Exception("Autorise Audora à enregistrer des fichiers, puis touche à nouveau « Créer ».");
                }
                Object[] cut = Ringtones.cut(this, track, startMs, endMs);
                Uri uri = Ringtones.install(this, (File) cut[0], track.optString("title"), type);
                lastRingtone = uri;
                lastRingtoneType = type;
                boolean applied = Ringtones.setDefault(this, uri, type);
                result.put("ok", true).put("type", type).put("applied", applied).put("fades", "pc".equals(cut[1]));
            } catch (Exception e) {
                try { result.put("ok", false).put("message", e.getMessage()); } catch (Exception ignored) { }
            }
            emit("ringtone", result.toString());
        }).start();
    }

    class Bridge {
        @JavascriptInterface
        public String library() {
            return Library.get(MainActivity.this).json();
        }

        @JavascriptInterface
        public String state() {
            PlayerService service = PlayerService.instance;
            return service != null ? service.state().toString() : "{}";
        }

        @JavascriptInterface
        public void play(String idsJson, int index, boolean shuffle) {
            try {
                JSONArray array = new JSONArray(idsJson);
                int[] ids = new int[array.length()];
                for (int i = 0; i < ids.length; i++) ids[i] = array.getInt(i);
                Intent extras = new Intent();
                extras.putExtra("ids", ids);
                extras.putExtra("index", index);
                extras.putExtra("shuffle", shuffle);
                MainActivity.this.command(PlayerService.ACTION_PLAY_QUEUE, extras);
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void command(String name, int value) {
            Intent extras = new Intent();
            String action;
            switch (name) {
                case "toggle": action = PlayerService.ACTION_TOGGLE; break;
                case "next": action = PlayerService.ACTION_NEXT; break;
                case "prev": action = PlayerService.ACTION_PREV; break;
                case "shuffle": action = PlayerService.ACTION_SHUFFLE; break;
                case "repeat": action = PlayerService.ACTION_REPEAT; break;
                case "seek": action = PlayerService.ACTION_SEEK; extras.putExtra("ms", value); break;
                case "playNext": action = PlayerService.ACTION_PLAY_NEXT; extras.putExtra("id", value); break;
                case "addQueue": action = PlayerService.ACTION_ADD_QUEUE; extras.putExtra("id", value); break;
                case "jump": action = PlayerService.ACTION_JUMP; extras.putExtra("index", value); break;
                case "pause": action = PlayerService.ACTION_PAUSE; break;
                case "clear": action = PlayerService.ACTION_CLEAR; break;
                case "sleep": action = PlayerService.ACTION_SLEEP; extras.putExtra("minutes", value); break;
                default: return;
            }
            MainActivity.this.command(action, extras);
        }

        @JavascriptInterface
        public void sync() {
            new Thread(() -> {
                try {
                    SyncManager.sync(MainActivity.this, (message, done, total) -> {
                        try {
                            JSONObject p = new JSONObject().put("message", message).put("done", done).put("total", total);
                            emit("sync_progress", p.toString());
                        } catch (Exception ignored) {
                        }
                    });
                    emit("sync_done", new JSONObject().put("ok", true).toString());
                } catch (Exception e) {
                    try {
                        emit("sync_done", new JSONObject().put("ok", false).put("message", e.getMessage()).toString());
                    } catch (Exception ignored) {
                    }
                }
            }).start();
        }

        @JavascriptInterface
        public void discover() {
            new Thread(() -> {
                List<JSONObject> found = SyncManager.discover(3000);
                emit("discovered", new JSONArray(found).toString());
            }).start();
        }

        @JavascriptInterface
        public void pair(String host, int port, String code) {
            new Thread(() -> {
                try {
                    JSONObject pc = SyncManager.pair(MainActivity.this, host, port > 0 ? port : SyncManager.DEFAULT_PORT, code);
                    emit("paired", new JSONObject().put("ok", true).put("name", pc.optString("name")).toString());
                } catch (Exception e) {
                    try {
                        emit("paired", new JSONObject().put("ok", false).put("message", e.getMessage()).toString());
                    } catch (Exception ignored) {
                    }
                }
            }).start();
        }

        @JavascriptInterface
        public void unpair() {
            Library.get(MainActivity.this).setPc(null);
        }

        @JavascriptInterface
        public void removeTrack(int id) {
            Library.get(MainActivity.this).removeTrack(id);
        }

        /** Requete vers le PC (recherche, apercu, telechargement) ; reponse via l'evenement "pc". */
        @JavascriptInterface
        public void pc(String requestId, String method, String path, String body) {
            new Thread(() -> {
                JSONObject response = new JSONObject();
                try {
                    response.put("id", requestId);
                    JSONObject json = body == null || body.isEmpty() ? null : new JSONObject(body);
                    response.put("data", SyncManager.pcRequest(MainActivity.this, method, path, json));
                    response.put("ok", true);
                } catch (Exception e) {
                    try {
                        response.put("ok", false).put("message", e.getMessage());
                    } catch (Exception ignored) {
                    }
                }
                emit("pc", response.toString());
            }).start();
        }

        @JavascriptInterface
        public String storageInfo() {
            return Library.get(MainActivity.this).storageInfo().toString();
        }

        /** Glisser-deposer dans la file d'attente : le titre en position `from` passe en `to`. */
        @JavascriptInterface
        public void moveInQueue(int from, int to) {
            PlayerService service = PlayerService.instance;
            if (service != null) service.moveInQueue(from, to);
        }

        /** Ecoute d'un passage (pour choisir une sonnerie). */
        @JavascriptInterface
        public void previewSnippet(int id, int startMs, int durationMs) {
            runOnUiThread(() -> playSnippet(id, startMs, durationMs));
        }

        @JavascriptInterface
        public void stopSnippet() {
            runOnUiThread(MainActivity.this::stopSnippet);
        }

        /** type : "ringtone", "notification" ou "alarm". Le resultat arrive dans l'evenement "ringtone". */
        @JavascriptInterface
        public void createRingtone(int id, double startMs, double endMs, String type) {
            MainActivity.this.createRingtone(id, (long) startMs, (long) endMs, type);
        }

        /** Ouvre le reglage "Modifier les parametres systeme" pour Audora. */
        @JavascriptInterface
        public void openWriteSettings() {
            startActivity(new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:" + getPackageName())));
        }

        /** Applique la derniere sonnerie creee (apres avoir donne l'autorisation). */
        @JavascriptInterface
        public boolean applyLastRingtone() {
            return lastRingtone != null && Ringtones.setDefault(MainActivity.this, lastRingtone, lastRingtoneType);
        }

        /** Paroles enregistrees d'un titre ("" s'il n'y en a pas). */
        @JavascriptInterface
        public String lyrics(int id) {
            File file = Library.get(MainActivity.this).lyricsFile(id);
            if (!file.exists()) return "";
            try (java.io.FileInputStream in = new java.io.FileInputStream(file)) {
                byte[] data = new byte[(int) file.length()];
                int read = 0;
                while (read < data.length) {
                    int n = in.read(data, read, data.length - read);
                    if (n < 0) break;
                    read += n;
                }
                return new String(data, 0, read, java.nio.charset.StandardCharsets.UTF_8);
            } catch (Exception e) {
                return "";
            }
        }

        /** Meme chose sans bloquer l'interface : le resultat arrive dans l'evenement "storage". */
        @JavascriptInterface
        public void requestStorageInfo() {
            new Thread(() -> emit("storage", Library.get(MainActivity.this).storageInfo().toString())).start();
        }

        @JavascriptInterface
        public void moveStorage(int target) {
            MainActivity.this.command(PlayerService.ACTION_PAUSE, null);
            new Thread(() -> {
                try {
                    Library.get(MainActivity.this).moveStorage(target, (done, total) -> {
                        try {
                            emit("storage_progress", new JSONObject().put("done", done).put("total", total).toString());
                        } catch (Exception ignored) {
                        }
                    });
                    emit("storage_done", new JSONObject().put("ok", true).toString());
                } catch (Exception e) {
                    try {
                        emit("storage_done", new JSONObject().put("ok", false).put("message", e.getMessage()).toString());
                    } catch (Exception ignored) {
                    }
                }
            }).start();
        }

        @JavascriptInterface
        public void removeAll() {
            MainActivity.this.command(PlayerService.ACTION_CLEAR, null);
            Library.get(MainActivity.this).removeAll();
        }

        /** Reglages simples enregistres dans la bibliotheque : theme du telephone, synchro a l'ouverture. */
        @JavascriptInterface
        public void setSetting(String key, String value) {
            Library lib = Library.get(MainActivity.this);
            if ("theme_override".equals(key)) lib.put(key, value);
            else if ("auto_sync".equals(key)) lib.put(key, "true".equals(value));
            else if ("crossfade".equals(key)) lib.put(key, Integer.parseInt(value));
            else if ("normalize".equals(key) || "spatial".equals(key)) {
                lib.put(key, "true".equals(value));
                lib.save();
                if (PlayerService.instance != null) PlayerService.instance.refreshGain();
                return;
            }
            else if ("friends_live".equals(key)) {
                lib.put(key, "true".equals(value));
                lib.save();
                FriendsService.update(MainActivity.this);
                return;
            }
            else if ("background_sync".equals(key)) {
                lib.put(key, "true".equals(value));
                SyncJobService.schedule(MainActivity.this, "true".equals(value));
            }
            else return;
            lib.save();
        }

        @JavascriptInterface
        public long versionCode() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
            } catch (Exception e) {
                return 0;
            }
        }

        /** Suggestions d'artistes similaires (Deezer) ; reponse via l'evenement "yt". */
        @JavascriptInterface
        public void suggest(String requestId, String artist, String title, int page) {
            new Thread(() -> {
                JSONObject response = new JSONObject();
                try {
                    response.put("id", requestId);
                    Integer year = title == null || title.isEmpty() ? null : Suggestions.seedYear(artist, title);
                    response.put("data", Suggestions.forArtist(MainActivity.this, artist, year, page)).put("ok", true);
                } catch (Exception e) {
                    replyError(response, new Exception(Suggestions.UNAVAILABLE));
                }
                emit("yt", response.toString());
            }).start();
        }

        @JavascriptInterface
        public void suggestHome(String requestId, String seedsJson, int page) {
            new Thread(() -> {
                JSONObject response = new JSONObject();
                try {
                    response.put("id", requestId);
                    response.put("data", Suggestions.forHome(MainActivity.this, new JSONArray(seedsJson), page)).put("ok", true);
                } catch (Exception e) {
                    replyError(response, new Exception(Suggestions.UNAVAILABLE));
                }
                emit("yt", response.toString());
            }).start();
        }

        /** "Ta decouverte de la semaine" ; reponse via l'evenement "yt". */
        @JavascriptInterface
        public void suggestWeekly(String requestId, String seedsJson) {
            new Thread(() -> {
                JSONObject response = new JSONObject();
                try {
                    response.put("id", requestId);
                    response.put("data", Suggestions.weekly(MainActivity.this, new JSONArray(seedsJson))).put("ok", true);
                } catch (Exception e) {
                    replyError(response, e);
                }
                emit("yt", response.toString());
            }).start();
        }

        /** Nouveau lien d'extrait (ceux de Deezer expirent) ; reponse via l'evenement "yt". */
        @JavascriptInterface
        public void suggestPreview(String requestId, String trackId, String artist, String title) {
            new Thread(() -> {
                JSONObject response = new JSONObject();
                try {
                    long id = trackId == null || trackId.isEmpty() || "null".equals(trackId) ? 0 : Long.parseLong(trackId);
                    response.put("id", requestId).put("data", Suggestions.freshPreview(id, artist, title)).put("ok", true);
                } catch (Exception e) {
                    replyError(response, e);
                }
                emit("yt", response.toString());
            }).start();
        }

        /** "Garder" : ce titre ne sera plus propose, meme avant la fin du telechargement. */
        @JavascriptInterface
        public void suggestKeep(String artist, String title) {
            Suggestions.keep(MainActivity.this, artist, title);
        }

        /** "Pas interesse" : ce titre ne sera plus propose. */
        @JavascriptInterface
        public void suggestDismiss(String artist, String title, String details) {
            JSONObject d = null;
            try {
                d = new JSONObject(details);
            } catch (Exception ignored) {
            }
            Suggestions.dismiss(MainActivity.this, artist, title, d);
        }

        /** Erreur de manip : le titre refuse redevient proposable. */
        @JavascriptInterface
        public void suggestUndismiss(String artist, String title) {
            Suggestions.undismiss(MainActivity.this, artist, title);
        }

        /** "Garder" annule avant le telechargement. */
        @JavascriptInterface
        public void suggestUnkeep(String artist, String title) {
            Suggestions.unkeep(MainActivity.this, artist, title);
        }

        /** Liste "Titres refuses". */
        @JavascriptInterface
        public String suggestDismissed() {
            return Suggestions.dismissed(MainActivity.this).toString();
        }

        /** Choix annule : son extrait ne compte plus dans les statistiques. */
        @JavascriptInterface
        public void forgetListen(String uid) {
            ListenLog.forget(MainActivity.this, uid);
        }

        /** Extrait ecoute dans les suggestions (statistiques, a part du temps d'ecoute). */
        @JavascriptInterface
        public void logSuggestion(String json) {
            try {
                ListenLog.recordSuggestion(MainActivity.this, new JSONObject(json));
            } catch (Exception ignored) {
            }
        }

        /** Journal des ecoutes (PC et telephone), pour les statistiques. */
        @JavascriptInterface
        public String listens() {
            return ListenLog.forStats(MainActivity.this);
        }

        /** Carte du recap : enregistree dans Images/Audora puis proposee au partage (WhatsApp, Instagram...). */
        @JavascriptInterface
        public void shareImage(String dataUrl, String name) {
            new Thread(() -> {
                try {
                    byte[] png = java.util.Base64.getDecoder().decode(dataUrl.substring(dataUrl.indexOf(',') + 1));
                    Uri uri = saveToPictures(png, name);
                    Intent send = new Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    runOnUiThread(() -> startActivity(Intent.createChooser(send, "Partager mon récap")));
                } catch (Exception e) {
                    try {
                        emit("toast", new JSONObject().put("message", "Image impossible à enregistrer : " + e.getMessage()).toString());
                    } catch (Exception ignored) {
                    }
                }
            }).start();
        }

        /** Nouvelle version de l'appli disponible ({"version_name", ...}), ou "" si a jour. */
        @JavascriptInterface
        public String updateInfo() {
            JSONObject info = AppUpdater.available(MainActivity.this);
            if (info == null) info = AppUpdater.legacy(MainActivity.this);
            return info == null ? "" : info.toString();
        }

        /** Bouton "Installer" : la premiere fois, Android demande d'autoriser Audora a installer. */
        @JavascriptInterface
        public void installUpdate() {
            runOnUiThread(() -> {
                Library lib = Library.get(MainActivity.this);
                if (AppUpdater.available(MainActivity.this) != null && !AppUpdater.canInstall(MainActivity.this)
                        && !lib.getBool("install_permission_asked", false)) {
                    lib.put("install_permission_asked", true);
                    lib.save();
                    waitingInstallPermission = true;
                    startActivity(AppUpdater.permissionIntent(MainActivity.this));
                    return;
                }
                continueUpdate();
            });
        }

        /** Ouvre une adresse dans le navigateur (ex. telecharger la nouvelle version de l'appli). */
        @JavascriptInterface
        public void openUrl(String url) {
            if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        }

        /** Vrai si Android peut couper l'appli pour economiser la batterie. */
        @JavascriptInterface
        public boolean batteryRestricted() {
            PowerManager pm = getSystemService(PowerManager.class);
            return pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName());
        }

        @JavascriptInterface
        public void requestBatteryExemption() {
            try {
                startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:" + getPackageName())));
            } catch (Exception e) {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            }
        }

        /** Amis (voir Social.java) ; reponse via l'evenement "yt". */
        @JavascriptInterface
        public void social(String requestId, String method, String argsJson) {
            new Thread(() -> {
                JSONObject response = new JSONObject();
                try {
                    response.put("id", requestId);
                    JSONArray args = new JSONArray(argsJson == null || argsJson.isEmpty() ? "[]" : argsJson);
                    Social s = Social.get(MainActivity.this);
                    Object result = null;
                    switch (method) {
                        case "state": result = s.state(); break;
                        case "set_name": s.setName(args.optString(0)); result = s.state(); break;
                        case "create_invite": result = s.createInvite(); break;
                        case "join": result = s.joinInvite(args.optString(0)); break;
                        case "remove_friend": s.removeFriend(args.optString(0)); break;
                        case "share": result = s.share(args.optJSONArray(0), args.optJSONObject(1), args.optString(2)); break;
                        case "share_recap": result = s.shareRecap(args.optJSONArray(0), args.optJSONObject(1)); break;
                        case "recap": result = s.recap(args.optString(0)); break;
                        case "react": s.react(args.optString(0), args.optString(1)); break;
                        case "dismiss": s.dismiss(args.optString(0)); break;
                        case "start_session": s.startSession(args.optJSONArray(0)); result = s.state(); break;
                        case "invite_more": s.inviteMore(args.optJSONArray(0)); break;
                        case "join_session": s.joinSession(args.optString(0)); result = s.state(); break;
                        case "leave_session": s.leaveSession(); result = s.state(); break;
                        case "emoji": s.sendEmoji(args.optString(0)); break;
                        default: throw new Exception("Action inconnue");
                    }
                    response.put("data", result == null ? JSONObject.NULL : result).put("ok", true);
                } catch (java.io.IOException e) {
                    try {
                        response.put("ok", false).put("message", "Impossible de joindre le relais des amis : vérifie ta connexion à internet.");
                    } catch (Exception ignored) {
                    }
                } catch (Exception e) {
                    replyError(response, e);
                }
                emit("yt", response.toString());
            }).start();
        }

        /** Recherche YouTube faite par le telephone lui-meme ; reponse via l'evenement "yt". */
        @JavascriptInterface
        public void ytSearch(String requestId, String query) {
            YT_EXEC.execute(() -> {
                JSONObject response = new JSONObject();
                try {
                    response.put("id", requestId);
                    JSONArray results = new JSONArray();
                    for (YouTube.Result r : YouTube.search(query)) {
                        results.put(new JSONObject().put("id", r.id).put("raw_title", r.title).put("uploader", r.uploader)
                                .put("duration", r.duration).put("thumb", r.thumb));
                    }
                    response.put("data", new JSONObject().put("results", results)).put("ok", true);
                } catch (Exception e) {
                    replyError(response, e);
                }
                emit("yt", response.toString());
            });
        }

        /** Adresse du son (pour l'apercu) ; reponse via l'evenement "yt". */
        @JavascriptInterface
        public void ytStream(String requestId, String videoId) {
            YT_EXEC.execute(() -> {
                JSONObject response = new JSONObject();
                try {
                    response.put("id", requestId);
                    response.put("data", new JSONObject().put("url", YouTube.audio(videoId).url)).put("ok", true);
                } catch (Exception e) {
                    replyError(response, e);
                }
                emit("yt", response.toString());
            });
        }

        /** Telecharge sur le telephone (version provisoire) ; avancement via l'evenement "ytdl". */
        @JavascriptInterface
        public void ytDownload(String videoId, String title, String artist, String rawTitle, String thumb) {
            DL_EXEC.execute(() -> downloadOnPhone(videoId, title, artist, rawTitle, thumb));
        }

        /** (Ancienne version de l'interface) PC injoignable : transmis a la prochaine synchro. */
        @JavascriptInterface
        public void queueDownload(String videoId, String title, String thumb) {
            Library.get(MainActivity.this).addPendingDownload(videoId, title, thumb);
        }

        @JavascriptInterface
        public int createPlaylist(String name, String idsJson) {
            try {
                return Library.get(MainActivity.this).createPlaylist(name, new JSONArray(idsJson));
            } catch (Exception e) {
                return 0;
            }
        }

        @JavascriptInterface
        public void updatePlaylist(int id, String name, String idsJson) {
            try {
                Library.get(MainActivity.this).updatePlaylist(id, name == null || name.isEmpty() ? null : name,
                        idsJson == null || idsJson.isEmpty() ? null : new JSONArray(idsJson));
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void removePlaylist(int id) {
            Library.get(MainActivity.this).removePlaylist(id);
        }

        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String deviceName() {
            return SyncManager.deviceName();
        }

        /** Marque du telephone (certaines coupent les applis en arriere-plan plus que d'autres). */
        @JavascriptInterface
        public String manufacturer() {
            String brand = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER;
            return brand.toLowerCase(java.util.Locale.ROOT);
        }
    }
}
