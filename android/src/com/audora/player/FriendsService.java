package com.audora.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Notifications instantanees des amis, appli fermee : Android ne laisse une appli garder une
 * connexion ouverte que si elle l'affiche par une notification permanente (ici discrete : tout
 * en bas, sans son ni icone dans la barre d'etat). Sans ce service, les messages des amis sont
 * releves environ toutes les 15 minutes (SyncJobService).
 *
 * Actif seulement avec au moins un ami et le reglage "Notifications instantanees des amis".
 */
public class FriendsService extends Service {
    private static final String CHANNEL = "friends-live";
    private static final int NOTIFICATION_ID = 31;
    static volatile boolean running;

    static boolean wanted(Context context) {
        return Library.get(context).getBool("friends_live", true) && !Social.get(context).topics().isEmpty();
    }

    /** A appeler quand l'appli est au premier plan (Android interdit de le lancer depuis l'arriere-plan). */
    static void update(Context context) {
        try {
            if (wanted(context)) {
                if (!running) context.startForegroundService(new Intent(context, FriendsService.class));
            } else if (running) {
                context.stopService(new Intent(context, FriendsService.class));
            }
        } catch (Exception ignored) {
            // demarrage refuse par Android (arriere-plan) : les releves toutes les 15 min prennent le relais
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!wanted(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Connexion aux amis", NotificationManager.IMPORTANCE_MIN);
        channel.setDescription("Permet de recevoir tout de suite les musiques et invitations de tes amis. Tu peux masquer cette notification.");
        channel.setShowBadge(false);
        nm.createNotificationChannel(channel);
        PendingIntent open = PendingIntent.getActivity(this, 11, new Intent(this, MainActivity.class).putExtra("view", "friends"),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle("Audora reste en lien avec tes amis")
                .setContentText("Pour recevoir tout de suite leurs musiques et invitations.")
                .setContentIntent(open)
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
        running = true;
        Social.get(this).setKeepAlive(true);
        return START_STICKY;  // Android le relance s'il a du l'arreter
    }

    @Override
    public void onDestroy() {
        running = false;
        Social.get(this).setKeepAlive(false);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** Telephone redemarre : la connexion aux amis reprend. */
    public static final class BootReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction()) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
                update(context);
            }
        }
    }
}
