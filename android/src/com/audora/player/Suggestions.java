package com.audora.player;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Suggestions "Tu aimeras peut-etre" sur le telephone : meme fonctionnement que
 * core/suggestions.py sur le PC (artistes proches et leur titre phare, via Deezer ; meme
 * epoque si possible ; jamais ce qu'on a deja ni ce qu'on a refuse). Rien n'est telecharge
 * tout seul ; l'extrait de 30 s vient de Deezer.
 */
final class Suggestions {
    private Suggestions() {}

    static final int COUNT = 5;
    private static final int ERA_YEARS = 6;
    private static final Map<String, Long> artistIds = new HashMap<>();
    private static final Map<Long, List<Object[]>> related = new HashMap<>();
    private static final Map<Long, JSONArray> tops = new HashMap<>();
    private static final Map<Long, Integer> years = new HashMap<>();

    static String key(String text) {
        // "Céline Dion" = "Celine Dion" : sans accents ni ponctuation
        String n = Normalizer.normalize(text == null ? "" : text, Normalizer.Form.NFKD).replaceAll("\\p{M}+", "").toLowerCase(Locale.ROOT);
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < n.length(); ) {
            int c = n.codePointAt(i);
            if (Character.isLetterOrDigit(c)) s.appendCodePoint(c);
            i += Character.charCount(c);
        }
        return s.toString();
    }

    static String simpleTitle(String title) {
        String t = (title == null ? "" : title).replaceAll("[\\(\\[][^\\)\\]]*[\\)\\]]", " ");
        t = t.replaceAll("(?i)\\s(?:feat|ft)\\.?\\s.*$", "");
        return t.replaceAll("\\s{2,}", " ").trim();
    }

    static String titleKey(String title) {
        // "Lucie - Remasterise", "Lucie (Clip officiel)" -> "lucie"
        String t = title == null ? "" : title;
        int dash = t.indexOf(" - ");
        return key(simpleTitle(dash > 0 ? t.substring(0, dash) : t));
    }

    static String trackKey(String artist, String title) {
        return key(artist) + "|" + titleKey(title);
    }

    /** Meme morceau, malgre les petites differences d'ecriture entre YouTube et Deezer. */
    static boolean sameTrack(String ownedArtist, String ownedTitle, String artist, String title) {
        String a1 = key(ownedArtist), a2 = key(artist), t1 = titleKey(ownedTitle), t2 = titleKey(title);
        if (a1.isEmpty() || a2.isEmpty() || t1.isEmpty() || t2.isEmpty() || !(a1.contains(a2) || a2.contains(a1))) return false;
        return t1.equals(t2) || (Math.min(t1.length(), t2.length()) >= 5 && (t1.contains(t2) || t2.contains(t1)));
    }

    /** Ce qu'on a deja (bibliotheque, a peu pres), refuse ou garde. */
    private static final class Owned {
        final Set<String> refused = new HashSet<>();
        final List<String[]> tracks = new ArrayList<>();

        boolean has(String artist, String title) {
            if (refused.contains(trackKey(artist, title))) return true;
            for (String[] t : tracks) if (sameTrack(t[0], t[1], artist, title)) return true;
            return false;
        }
    }

    static final String UNAVAILABLE = "Deezer, qui fournit les suggestions, ne répond pas pour le moment. Réessaie un peu plus tard.";

    /** Deezer a repondu par une erreur (trop de demandes, panne...), pas par "rien trouve". */
    private static JSONObject call(String path) throws Exception {
        JSONObject data = fetch("https://api.deezer.com/" + path);
        JSONObject error = data.optJSONObject("error");
        if (error != null && error.optInt("code") != 800) throw new Exception("Deezer : " + error.optString("message"));  // 800 = aucune donnee
        Thread.sleep(250);  // Deezer : 50 requetes / 5 s au plus, on reste tres en dessous
        return data;
    }

    private static JSONObject fetch(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestProperty("User-Agent", "Audora");
        c.setRequestProperty("Accept-Language", "fr");
        try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new JSONObject(out.toString("UTF-8"));
        } finally {
            c.disconnect();
        }
    }

    private static String q(String text) throws Exception {
        return URLEncoder.encode(text, "UTF-8");
    }

    private static synchronized Long artistId(String name) throws Exception {
        String k = key(name);
        if (!artistIds.containsKey(k)) {
            JSONArray found = call("search/artist?limit=5&q=" + q(name)).optJSONArray("data");
            Long id = null;
            for (int i = 0; found != null && i < found.length(); i++) {
                JSONObject a = found.getJSONObject(i);
                if (id == null) id = a.optLong("id");
                if (key(a.optString("name")).equals(k)) { id = a.optLong("id"); break; }
            }
            artistIds.put(k, id);
        }
        return artistIds.get(k);
    }

    private static synchronized List<Object[]> relatedOf(long id) throws Exception {
        if (!related.containsKey(id)) {
            List<Object[]> list = new ArrayList<>();
            JSONArray data = call("artist/" + id + "/related?limit=20").optJSONArray("data");
            for (int i = 0; data != null && i < data.length(); i++) {
                JSONObject a = data.getJSONObject(i);
                list.add(new Object[]{a.optLong("id"), a.optString("name")});
            }
            related.put(id, list);
        }
        return related.get(id);
    }

    private static synchronized JSONArray topOf(long id) throws Exception {
        if (!tops.containsKey(id)) {
            JSONArray data = call("artist/" + id + "/top?limit=5").optJSONArray("data");
            tops.put(id, data == null ? new JSONArray() : data);
        }
        return tops.get(id);
    }

    private static synchronized Integer yearOf(JSONObject track) throws Exception {
        JSONObject album = track.optJSONObject("album");
        if (album == null) return null;
        long id = album.optLong("id");
        if (!years.containsKey(id)) {
            String date = call("album/" + id).optString("release_date", "");
            years.put(id, date.length() >= 4 && Character.isDigit(date.charAt(0)) ? Integer.valueOf(date.substring(0, 4)) : null);
        }
        return years.get(id);
    }

    /** Annee de sortie d'origine (la plus ancienne des versions : Deezer met souvent une compilation en avant). */
    static Integer seedYear(String artist, String title) {
        try {
            String wa = key(artist), wt = key(simpleTitle(title));
            if (wa.isEmpty() || wt.isEmpty()) return null;
            JSONArray found = call("search?limit=10&q=" + q(artist + " " + simpleTitle(title))).optJSONArray("data");
            Integer best = null;
            int count = 0;
            for (int i = 0; found != null && i < found.length() && count < 4; i++) {
                JSONObject t = found.getJSONObject(i);
                String name = key(t.optJSONObject("artist") == null ? "" : t.optJSONObject("artist").optString("name"));
                String got = key(simpleTitle(t.optString("title")));
                if (!name.isEmpty() && (name.contains(wa) || wa.contains(name)) && !got.isEmpty() && (got.contains(wt) || wt.contains(got))) {
                    Integer y = yearOf(t);
                    if (y != null) {
                        best = best == null ? y : Math.min(best, y);
                        count++;
                    }
                }
            }
            return best;
        } catch (Exception e) {
            return null;
        }
    }

    private static Owned owned(Context context) {
        Owned owned = new Owned();
        JSONArray tracks = Library.get(context).tracks();
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject t = tracks.optJSONObject(i);
            if (t != null) owned.tracks.add(new String[]{t.optString("artist"), t.optString("title")});
        }
        for (String list : new String[]{"suggest_dismissed", "suggest_kept"}) {
            Object saved = Library.get(context).opt(list);
            if (saved instanceof JSONArray) {
                JSONArray d = (JSONArray) saved;
                for (int i = 0; i < d.length(); i++) owned.refused.add(d.optString(i));
            }
        }
        return owned;
    }

    /** "Garder" : plus jamais propose, meme avant la fin du telechargement. */
    static void keep(Context context, String artist, String title) {
        Library lib = Library.get(context);
        Object current = lib.opt("suggest_kept");
        JSONArray list = current instanceof JSONArray ? (JSONArray) current : new JSONArray();
        list.put(trackKey(artist, title));
        while (list.length() > 5000) list.remove(0);
        lib.put("suggest_kept", list);
        lib.save();
    }

    private static JSONArray savedList(Library lib, String name) {
        Object current = lib.opt(name);
        return current instanceof JSONArray ? (JSONArray) current : new JSONArray();
    }

    /** Liste sans le titre "key" (cles seules, ou details avec un champ "key"). */
    private static JSONArray without(JSONArray list, String key) {
        JSONArray kept = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            Object x = list.opt(i);
            String k = x instanceof JSONObject ? ((JSONObject) x).optString("key") : String.valueOf(x);
            if (!key.equals(k)) kept.put(x);
        }
        return kept;
    }

    /** "Pas interesse" : plus propose, mais garde dans "Titres refuses" (details : id, pochette...). */
    static synchronized void dismiss(Context context, String artist, String title, JSONObject details) {
        Library lib = Library.get(context);
        String key = trackKey(artist, title);
        JSONArray list = without(savedList(lib, "suggest_dismissed"), key);
        list.put(key);
        while (list.length() > 2000) list.remove(0);
        lib.put("suggest_dismissed", list);
        JSONArray items = without(savedList(lib, "suggest_dismissed_items"), key);
        try {
            JSONObject item = new JSONObject().put("key", key).put("title", title).put("artist", artist)
                    .put("at", System.currentTimeMillis() / 1000.0);
            if (details != null) {
                for (String k : new String[]{"id", "cover", "album", "year", "duration"}) {
                    Object v = details.opt(k);
                    if (v != null && v != JSONObject.NULL && !"".equals(v)) item.put(k, v);
                }
            }
            items.put(item);
        } catch (Exception ignored) {
        }
        while (items.length() > 2000) items.remove(0);
        lib.put("suggest_dismissed_items", items);
        lib.save();
    }

    /** Erreur de manip : le titre redevient proposable. */
    static synchronized void undismiss(Context context, String artist, String title) {
        Library lib = Library.get(context);
        String key = trackKey(artist, title);
        lib.put("suggest_dismissed", without(savedList(lib, "suggest_dismissed"), key));
        lib.put("suggest_dismissed_items", without(savedList(lib, "suggest_dismissed_items"), key));
        lib.save();
    }

    /** "Garder" annule avant le telechargement. */
    static synchronized void unkeep(Context context, String artist, String title) {
        Library lib = Library.get(context);
        lib.put("suggest_kept", without(savedList(lib, "suggest_kept"), trackKey(artist, title)));
        lib.save();
    }

    /** Titres refuses, le plus recent en premier. */
    static JSONArray dismissed(Context context) {
        JSONArray items = savedList(Library.get(context), "suggest_dismissed_items");
        JSONArray out = new JSONArray();
        for (int i = items.length() - 1; i >= 0; i--) out.put(items.opt(i));
        return out;
    }

    /** Jusqu'a COUNT titres d'artistes proches (page suivante : "Autres suggestions"). */
    static JSONArray forArtist(Context context, String artist, Integer year, int page) throws Exception {
        Long id = artistId(artist);
        JSONArray out = new JSONArray();
        if (id == null) return out;
        Owned owned = owned(context);
        List<JSONObject> picks = new ArrayList<>();
        for (Object[] rel : relatedOf(id)) {
            JSONObject pick = pick((Long) rel[0], (String) rel[1], owned, year);
            if (pick != null) picks.add(pick);
            if (picks.size() >= (page + 1) * COUNT) break;
        }
        for (int i = page * COUNT; i < Math.min(picks.size(), (page + 1) * COUNT); i++) out.put(picks.get(i));
        return out;
    }

    private static JSONObject pick(long artistId, String artistName, Owned owned, Integer year) throws Exception {
        JSONArray top = topOf(artistId);
        List<JSONObject> candidates = new ArrayList<>();
        for (int i = 0; i < top.length(); i++) {
            JSONObject t = top.getJSONObject(i);
            if (!t.optString("title").isEmpty() && !owned.has(artistName, t.optString("title"))) candidates.add(t);
        }
        if (candidates.isEmpty()) return null;
        JSONObject chosen = candidates.get(0);
        Integer chosenYear = null;
        if (year != null) {
            for (int i = 0; i < Math.min(3, candidates.size()); i++) {
                Integer y = yearOf(candidates.get(i));
                if (y != null && Math.abs(y - year) <= ERA_YEARS) {
                    chosen = candidates.get(i);
                    chosenYear = y;
                    break;
                }
            }
        }
        JSONObject album = chosen.optJSONObject("album");
        return new JSONObject().put("id", chosen.optLong("id")).put("title", chosen.optString("title")).put("artist", artistName)
                .put("album", album == null ? "" : album.optString("title")).put("duration", chosen.optInt("duration"))
                .put("cover", album == null ? "" : album.optString("cover_medium")).put("preview", chosen.optString("preview"))
                .put("year", chosenYear == null ? JSONObject.NULL : chosenYear);
    }

    /** Nouveau lien d'extrait : ceux de Deezer expirent au bout d'une vingtaine de minutes. */
    static String freshPreview(long trackId, String artist, String title) {
        try {
            if (trackId > 0) return call("track/" + trackId).optString("preview");
            JSONArray found = call("search?limit=5&q=" + q(artist + " " + title)).optJSONArray("data");
            for (int i = 0; found != null && i < found.length(); i++) {
                JSONObject t = found.getJSONObject(i);
                JSONObject a = t.optJSONObject("artist");
                if (sameTrack(a == null ? "" : a.optString("name"), t.optString("title"), artist, title)
                        || titleKey(t.optString("title")).equals(titleKey(title))) return t.optString("preview");
            }
            if (found != null && found.length() > 0) return found.getJSONObject(0).optString("preview");
        } catch (Exception ignored) {
            // Deezer ne repond pas : extrait iTunes
        }
        return itunesPreview(artist, title);
    }

    /** Extrait de secours (iTunes : gratuit, sans compte), seulement s'il s'agit bien du meme titre. */
    private static String itunesPreview(String artist, String title) {
        if (artist == null || artist.isEmpty() || title == null || title.isEmpty()) return "";
        try {
            JSONArray found = fetch("https://itunes.apple.com/search?entity=song&limit=8&country=FR&term="
                    + q(artist + " " + simpleTitle(title))).optJSONArray("results");
            for (int i = 0; found != null && i < found.length(); i++) {
                JSONObject t = found.getJSONObject(i);
                if (sameTrack(t.optString("artistName"), t.optString("trackName"), artist, title)) return t.optString("previewUrl");
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    /** Lundi de la semaine en cours : le mix change chaque lundi. */
    static String weekKey() {
        java.util.Calendar c = java.util.Calendar.getInstance();
        int shift = (c.get(java.util.Calendar.DAY_OF_WEEK) + 5) % 7;  // lundi = 0
        c.add(java.util.Calendar.DAY_OF_MONTH, -shift);
        return String.format(Locale.ROOT, "%04d-%02d-%02d", c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH) + 1,
                c.get(java.util.Calendar.DAY_OF_MONTH));
    }

    /** "Ta decouverte de la semaine" : 10 titres, les memes toute la semaine. */
    static JSONObject weekly(Context context, JSONArray seeds) throws Exception {
        Library lib = Library.get(context);
        String week = weekKey();
        Object saved = lib.opt("suggest_weekly");
        JSONObject mix = saved instanceof JSONObject ? (JSONObject) saved : null;
        boolean oldFormat = false;  // sans id : extraits impossibles a renouveler
        JSONArray savedItems = mix == null ? null : mix.optJSONArray("items");
        for (int i = 0; savedItems != null && i < savedItems.length(); i++) oldFormat |= savedItems.optJSONObject(i).optLong("id") == 0;
        if (mix == null || !week.equals(mix.optString("week")) || savedItems == null || savedItems.length() == 0 || oldFormat) {
            List<JSONArray> lists = new ArrayList<>();
            boolean failed = false;
            for (int i = 0; i < Math.min(4, seeds.length()); i++) {
                try {
                    JSONArray a = forArtist(context, seeds.optString(i), null, 0), b = forArtist(context, seeds.optString(i), null, 1);
                    for (int j = 0; j < b.length(); j++) a.put(b.get(j));
                    lists.add(a);
                } catch (Exception e) {
                    failed = true;
                }
            }
            JSONArray items = new JSONArray();
            Set<String> seen = new HashSet<>();
            for (int i = 0; i < 10 && items.length() < 10; i++) {
                for (JSONArray found : lists) {
                    JSONObject s = found.optJSONObject(i);
                    if (s != null && items.length() < 10 && seen.add(trackKey(s.optString("artist"), s.optString("title")))) items.put(s);
                }
            }
            if (items.length() == 0 && failed) {
                // Deezer ne repond pas : le mix precedent en attendant (on reessaiera la prochaine fois).
                JSONObject previous = filterOwned(context, saved instanceof JSONObject ? (JSONObject) saved : new JSONObject());
                return previous.put("stale", previous.optJSONArray("items").length() > 0).put("error", UNAVAILABLE);
            }
            mix = new JSONObject().put("week", week).put("items", items).put("seeds", seeds);
            if (items.length() > 0) {
                lib.put("suggest_weekly", mix);
                lib.save();
            }
        }
        return filterOwned(context, mix);
    }

    /** Le mix sans ce qu'on a recupere ou refuse depuis. */
    private static JSONObject filterOwned(Context context, JSONObject mix) throws Exception {
        Owned owned = owned(context);
        JSONArray kept = new JSONArray();
        JSONArray items = mix.optJSONArray("items");
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject s = items.getJSONObject(i);
            if (!owned.has(s.optString("artist"), s.optString("title"))) kept.put(s);
        }
        return new JSONObject().put("week", mix.optString("week")).put("items", kept);
    }

    /** "Suggestions pour toi" : un peu de chaque artiste du moment. */
    static JSONArray forHome(Context context, JSONArray seeds, int page) {
        List<JSONArray> lists = new ArrayList<>();
        for (int i = 0; i < Math.min(3, seeds.length()); i++) {
            try {
                lists.add(forArtist(context, seeds.optString(i), null, page));
            } catch (Exception ignored) {
            }
        }
        JSONArray mixed = new JSONArray();
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < COUNT && mixed.length() < COUNT; i++) {
            for (JSONArray items : lists) {
                JSONObject s = items.optJSONObject(i);
                if (s != null && seen.add(trackKey(s.optString("artist"), s.optString("title"))) && mixed.length() < COUNT) mixed.put(s);
            }
        }
        return mixed;
    }
}
