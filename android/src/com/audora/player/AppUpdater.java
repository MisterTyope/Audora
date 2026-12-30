package com.audora.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * Mise a jour de l'appli elle-meme, le plus automatiquement qu'Android le permet.
 *
 * Nouvelle version cherchee aupres du PC (a la synchro) et sur GitHub (toutes les 6 heures,
 * meme loin de la maison). Le fichier est verifie (empreinte SHA-256) puis installe par
 * PackageInstaller :
 *  - Android 12+ et appli deja installee par elle-meme : sans rien demander, quand aucune
 *    musique ne joue ;
 *  - sinon : une seule confirmation d'Android ("Mettre a jour ?"), depuis l'appli ;
 *  - autorisation "installer des applis" refusee : ancien systeme (telechargement par le navigateur).
 */
public final class AppUpdater {
    private AppUpdater() {}

    static final String GITHUB_RELEASE = "https://api.github.com/repos/MisterTyope/Audora/releases/latest";
    private static final long CHECK_EVERY_MS = 6L * 3600 * 1000;
    private static final String ACTION_STATUS = "com.audora.player.UPDATE_STATUS";
    private static final String CHANNEL = "updates";
    private static volatile boolean busy;

    public interface Listener {
        void onUpdateEvent(String status, String message);
    }

    static long currentVersion(Context context) {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).getLongVersionCode();
        } catch (Exception e) {
            return 0;
        }
    }

    /** Meilleure version disponible (PC ou GitHub), ou null si l'appli est a jour. */
    static JSONObject available(Context context) {
        Library lib = Library.get(context);
        JSONObject best = null;
        for (String key : new String[]{"apk", "apk_github"}) {
            Object value = lib.opt(key);
            if (!(value instanceof JSONObject)) continue;
            JSONObject info = (JSONObject) value;
            if (info.optString("sha256").isEmpty() || info.optString("url").isEmpty()) continue;  // ancien PC : pas verifiable
            if (best == null || info.optLong("version_code") > best.optLong("version_code")) best = info;
        }
        return best != null && best.optLong("version_code") > currentVersion(context) ? best : null;
    }

    /** Ancien systeme : le PC propose une version, mais sans empreinte (Audora PC trop ancien). */
    static JSONObject legacy(Context context) {
        Object value = Library.get(context).opt("apk");
        if (!(value instanceof JSONObject)) return null;
        JSONObject info = (JSONObject) value;
        return info.optLong("version_code") > currentVersion(context) ? info : null;
    }

    /** Regarde sur GitHub (au plus toutes les 6 heures). A appeler hors du fil de l'interface. */
    static void checkGithub(Context context, boolean force) {
        Library lib = Library.get(context);
        long now = System.currentTimeMillis();
        if (!force && now - lib.optLong("apk_github_checked") < CHECK_EVERY_MS) return;
        try {
            JSONObject release = new JSONObject(new String(fetch(GITHUB_RELEASE), "UTF-8"));
            JSONArray assets = release.optJSONArray("assets");
            String apkUrl = null, infoUrl = null;
            for (int i = 0; assets != null && i < assets.length(); i++) {
                JSONObject a = assets.getJSONObject(i);
                if ("Audora.apk".equals(a.optString("name"))) apkUrl = a.optString("browser_download_url");
                if ("Audora.json".equals(a.optString("name"))) infoUrl = a.optString("browser_download_url");
            }
            if (apkUrl != null && infoUrl != null) {
                JSONObject info = new JSONObject(new String(fetch(infoUrl), "UTF-8"));
                info.put("url", apkUrl);
                lib.put("apk_github", info);
            }
            lib.put("apk_github_checked", now);
            lib.save();
        } catch (Exception ignored) {
            // pas de reseau : on reessaiera
        }
    }

    static boolean canInstall(Context context) {
        return context.getPackageManager().canRequestPackageInstalls();
    }

    /** Android 12+ et appli installee par elle-meme : la mise a jour se fait sans rien demander. */
    static boolean canInstallSilently(Context context) {
        if (Build.VERSION.SDK_INT < 31 || !canInstall(context)) return false;
        try {
            InstallSourceInfo source = context.getPackageManager().getInstallSourceInfo(context.getPackageName());
            return context.getPackageName().equals(source.getInstallingPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    /** Ecran Android "Installer des applis inconnues" pour Audora. */
    static Intent permissionIntent(Context context) {
        return new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    /** Installation automatique (synchro, retour dans l'appli) : seulement si rien ne sera demande. */
    static void autoInstall(Context context) {
        JSONObject info = available(context);
        if (info == null || busy || !canInstallSilently(context)) return;
        PlayerService player = PlayerService.instance;
        if (player != null && player.isPlaying()) return;  // jamais en pleine musique
        install(context, info, null);
    }

    /** Telecharge, verifie et installe. A appeler hors du fil de l'interface. */
    static void install(Context context, JSONObject info, Listener listener) {
        if (busy) return;
        busy = true;
        File apk = new File(context.getCacheDir(), "Audora-mise-a-jour.apk");
        try {
            if (listener != null) listener.onUpdateEvent("downloading", null);
            download(info.getString("url"), apk);
            if (!sha256(apk).equalsIgnoreCase(info.getString("sha256"))) {
                apk.delete();
                if (info.getString("url").startsWith("http://")) {
                    // Fichier du PC : il a change depuis la derniere synchro (Audora PC mis a jour entre-temps).
                    Library lib = Library.get(context);
                    lib.put("apk", null);
                    lib.save();
                    throw new Exception("Le PC a une version plus récente de l'appli : refais une synchronisation pour l'installer.");
                }
                throw new Exception("Le fichier téléchargé est abîmé : mise à jour annulée.");
            }
            PackageInstaller installer = context.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(context.getPackageName());
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            int sessionId = installer.createSession(params);
            try (PackageInstaller.Session session = installer.openSession(sessionId)) {
                try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("audora.apk", 0, apk.length())) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    session.fsync(out);
                }
                Intent status = new Intent(ACTION_STATUS).setPackage(context.getPackageName());
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                session.commit(PendingIntent.getBroadcast(context, sessionId, status, flags).getIntentSender());
            }
            if (listener != null) listener.onUpdateEvent("installing", null);
            // La suite arrive dans StatusReceiver (Android peut fermer l'appli pour la remplacer).
        } catch (Exception e) {
            busy = false;
            if (listener != null) listener.onUpdateEvent("error", e.getMessage());
        }
    }

    /** Reponse d'Android a l'installation. */
    public static final class StatusReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm == null) return;
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (MainActivity.visible) {
                    context.startActivity(confirm);  // "Mettre a jour Audora ?" (une touche)
                } else {
                    notifyReady(context, confirm);
                }
                return;  // busy reste vrai jusqu'a la reponse finale
            }
            busy = false;
            if (status != PackageInstaller.STATUS_SUCCESS) {
                MainActivity activity = MainActivity.current;
                if (activity != null) {
                    activity.updateFailed(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
                }
            }
        }
    }

    /** Appli en arriere-plan : une notification propose d'installer. */
    private static void notifyReady(Context context, Intent confirm) {
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Mises à jour", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent tap = PendingIntent.getActivity(context, 7, confirm,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle("Nouvelle version d'Audora")
                .setContentText("Touche pour l'installer.")
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build();
        nm.notify(7, notification);
    }

    private static byte[] fetch(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("User-Agent", "Audora-Android");
        c.setRequestProperty("Accept", "application/vnd.github+json");
        try (InputStream in = c.getInputStream(); java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } finally {
            c.disconnect();
        }
    }

    private static void download(String url, File dest) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setRequestProperty("User-Agent", "Audora-Android");
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(dest)) {
            if (c.getResponseCode() != 200) throw new Exception("Téléchargement impossible (" + c.getResponseCode() + ")");
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } finally {
            c.disconnect();
        }
    }

    private static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) digest.update(buf, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }
}
