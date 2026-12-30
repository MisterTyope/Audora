package com.audora.player;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.widget.RemoteViews;

import org.json.JSONObject;

/**
 * Widget de l'ecran d'accueil : pochette, titre en cours, precedent / lecture / suivant.
 * PlayerService le met a jour a chaque changement (publish) ; les boutons lui envoient les memes
 * commandes que la notification.
 */
public class PlayerWidget extends AppWidgetProvider {
    private static String title = "Audora";
    private static String artist = "Touche pour lancer la musique";
    private static boolean playing;
    private static Bitmap art;
    private static Bitmap source;  // pochette d'origine : on ne la reduit qu'une fois
    private static String shown = "";  // dernier etat envoye : rien a refaire s'il n'a pas change

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        shown = "";
        push(context);
    }

    /** Appele par PlayerService quand le titre ou la lecture change. */
    static synchronized void update(Context context, JSONObject track, boolean isPlaying, Bitmap cover) {
        title = track != null ? track.optString("title", "Audora") : "Audora";
        artist = track != null ? track.optString("artist") : "Touche pour lancer la musique";
        playing = isPlaying;
        if (cover != source) {
            source = cover;
            // Petite image : le widget passe par le lanceur, une grande pochette serait refusee.
            art = cover == null ? null
                    : Bitmap.createScaledBitmap(cover, 192, Math.max(1, 192 * cover.getHeight() / Math.max(1, cover.getWidth())), true);
        }
        push(context);
    }

    private static synchronized void push(Context context) {
        String state = title + "|" + artist + "|" + playing + "|" + System.identityHashCode(art);
        if (state.equals(shown)) return;
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, PlayerWidget.class));
        if (ids == null || ids.length == 0) return;
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_player);
        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_artist, artist);
        if (art != null) views.setImageViewBitmap(R.id.widget_cover, art);
        else views.setImageViewResource(R.id.widget_cover, R.mipmap.ic_launcher);
        views.setImageViewResource(R.id.widget_toggle, playing ? R.drawable.ic_pause : R.drawable.ic_play);
        views.setOnClickPendingIntent(R.id.widget_prev, command(context, PlayerService.ACTION_PREV));
        views.setOnClickPendingIntent(R.id.widget_toggle, command(context, PlayerService.ACTION_TOGGLE));
        views.setOnClickPendingIntent(R.id.widget_next, command(context, PlayerService.ACTION_NEXT));
        Intent open = new Intent(context, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        views.setOnClickPendingIntent(R.id.widget_body, PendingIntent.getActivity(context, 1, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        try {
            manager.updateAppWidget(ids, views);
            shown = state;
        } catch (Exception ignored) {
            // lanceur occupe ou image refusee : le widget garde son dernier etat
        }
    }

    /** Commande pour le lecteur ; il passe au premier plan des qu'il la recoit (appli peut-etre fermee). */
    private static PendingIntent command(Context context, String action) {
        Intent intent = new Intent(context, PlayerService.class).setAction(action).putExtra(PlayerService.EXTRA_FROM_WIDGET, true);
        return PendingIntent.getForegroundService(context, ("widget" + action).hashCode(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
