"""Suggestions "Tu aimeras peut-etre" : des titres d'artistes similaires, via Deezer.

Apres un telechargement (ou sur l'Accueil, a partir de tes artistes du moment), on demande a
Deezer les artistes proches et leur titre phare, en ecartant ce que tu as deja et ce que tu as
refuse. Option "meme epoque" : on prefere un titre sorti a quelques annees pres.

Deezer (gratuit, sans compte, environ 50 requetes / 5 s : on fait des pauses). Ses extraits
de 30 s servent d'apercu ; s'il n'en donne pas, on essaie celui d'iTunes. YouTube n'est contacte
qu'au clic sur "Telecharger". Jamais rien n'est telecharge tout seul.

Si Deezer ne repond pas (panne, trop de demandes), on le dit clairement et on garde le mix de
la semaine precedente en attendant.
"""

import datetime
import json
import logging
import os
import threading
import time
import unicodedata
import urllib.parse

from . import config
from .fileutil import replace_patiently
from .genres import _PAUSE, _get, _key, _simple_title

log = logging.getLogger("audora")

STATE_PATH = os.path.join(config.DATA_DIR, "suggestions.json")
COUNT = 5            # suggestions demandees a la fois par artiste
WEEKLY_SIZE = 10     # titres du "mix decouverte de la semaine"
MAX_RELATED = 20     # artistes proches demandes a Deezer
ERA_YEARS = 6        # "meme epoque" : sorti a +/- 6 ans pres
CACHE_SECONDS = 6 * 3600
UNAVAILABLE = "Deezer, qui fournit les suggestions, ne répond pas pour le moment. Réessaie un peu plus tard."


class DeezerError(Exception):
    """Deezer a repondu par une erreur (trop de demandes, panne...), pas par "rien trouve"."""


def _check(data):
    error = data.get("error") if isinstance(data, dict) else None
    if error and (error.get("code") if isinstance(error, dict) else None) != 800:  # 800 = "aucune donnee"
        raise DeezerError(str(error.get("message") if isinstance(error, dict) else error))
    return data


def _plain(text):
    """Cle sans accents ni ponctuation : "Céline Dion" = "Celine Dion"."""
    text = unicodedata.normalize("NFKD", text or "")
    return _key("".join(c for c in text if not unicodedata.combining(c)))


def _title_key(title):
    # "Lucie - Remasterise", "Lucie (Clip officiel)", "Lucie feat. X" -> "lucie"
    return _plain(_simple_title((title or "").split(" - ")[0]))


def track_key(artist, title):
    return f"{_plain(artist)}|{_title_key(title)}"


def same_track(owned_artist, owned_title, artist, title):
    """Meme morceau, malgre les petites differences d'ecriture entre YouTube et Deezer."""
    a1, a2 = _plain(owned_artist), _plain(artist)
    t1, t2 = _title_key(owned_title), _title_key(title)
    if not (a1 and a2 and t1 and t2) or not (a1 in a2 or a2 in a1):
        return False
    return t1 == t2 or (min(len(t1), len(t2)) >= 5 and (t1 in t2 or t2 in t1))


class Suggestions:
    def __init__(self, library, path=None, get=None):
        self._library = library
        self._path = path or STATE_PATH
        self._get = get or _get  # remplace dans les tests
        self._lock = threading.Lock()
        self._artist_ids = {}
        self._related = {}      # id artiste -> [(id, nom)]
        self._tops = {}         # id artiste -> [titres]
        self._years = {}        # id album -> annee
        self._cache = {}        # (graine, annee, page) -> (moment, resultat)
        try:
            with open(self._path, encoding="utf-8") as f:
                self.data = json.load(f)
        except (OSError, ValueError):
            self.data = {}
        self.data.setdefault("dismissed", [])
        self.data.setdefault("kept", [])  # gardes (en cours de telechargement ou deja la)
        self.data.setdefault("dismissed_items", [])  # details des refus : liste "Titres refuses"

    def _save(self):
        try:
            os.makedirs(os.path.dirname(self._path), exist_ok=True)
            with open(self._path + ".tmp", "w", encoding="utf-8") as f:
                json.dump(self.data, f, ensure_ascii=False)
            replace_patiently(self._path + ".tmp", self._path)
        except OSError:
            pass

    def dismiss(self, artist, title, item=None):
        """"Pas interesse" : ce titre ne sera plus propose (il reste dans "Titres refuses")."""
        with self._lock:
            key = track_key(artist, title)
            if key not in self.data["dismissed"]:
                self.data["dismissed"] = (self.data["dismissed"] + [key])[-2000:]
            item = item or {}
            details = {"key": key, "title": title, "artist": artist, "at": time.time(),
                       **{k: item.get(k) for k in ("id", "cover", "album", "year", "duration") if item.get(k)}}
            self.data["dismissed_items"] = [x for x in self.data["dismissed_items"] if x.get("key") != key][-1999:] + [details]
            self._save()

    def undismiss(self, artist, title):
        """Erreur de manip : le titre redevient proposable."""
        with self._lock:
            key = track_key(artist, title)
            self.data["dismissed"] = [k for k in self.data["dismissed"] if k != key]
            self.data["dismissed_items"] = [x for x in self.data["dismissed_items"] if x.get("key") != key]
            self._save()

    def unkeep(self, artist, title):
        """"Garder" annule avant le telechargement."""
        with self._lock:
            key = track_key(artist, title)
            self.data["kept"] = [k for k in self.data["kept"] if k != key]
            self._save()

    def dismissed(self):
        """Titres refuses, le plus recent en premier (pour les reecouter ou les remettre)."""
        with self._lock:
            return list(reversed(self.data["dismissed_items"]))

    def keep(self, artist, title):
        """"Garder" : plus jamais propose, meme avant la fin du telechargement."""
        with self._lock:
            key = track_key(artist, title)
            if key not in self.data["kept"]:
                self.data["kept"] = (self.data["kept"] + [key])[-5000:]
                self._save()

    # --- Deezer (avec pauses, et memorise pour ne pas redemander) ---

    def _call(self, path):
        data = _check(self._get("https://api.deezer.com/" + path))
        time.sleep(_PAUSE)
        return data

    def _artist_id(self, name):
        key = _key(name)
        if key not in self._artist_ids:
            found = self._call("search/artist?limit=5&q=" + urllib.parse.quote(name)).get("data") or []
            exact = next((a for a in found if _key(a.get("name")) == key), None)
            self._artist_ids[key] = (exact or (found[0] if found else {})).get("id")
        return self._artist_ids[key]

    def _related_of(self, artist_id):
        if artist_id not in self._related:
            data = self._call(f"artist/{artist_id}/related?limit={MAX_RELATED}").get("data") or []
            self._related[artist_id] = [(a["id"], a["name"]) for a in data if a.get("id")]
        return self._related[artist_id]

    def _top_of(self, artist_id):
        if artist_id not in self._tops:
            self._tops[artist_id] = self._call(f"artist/{artist_id}/top?limit=5").get("data") or []
        return self._tops[artist_id]

    def _year_of(self, track):
        album = (track.get("album") or {}).get("id")
        if album is None:
            return None
        if album not in self._years:
            date = self._call(f"album/{album}").get("release_date") or ""
            self._years[album] = int(date[:4]) if date[:4].isdigit() else None
        return self._years[album]

    def seed_year(self, artist, title):
        """Annee de sortie d'origine : la plus ancienne des versions trouvees (Deezer met souvent en
        avant une compilation ou une reedition recente)."""
        wanted_artist, wanted_title = _key(artist), _key(_simple_title(title))
        if not wanted_artist or not wanted_title:
            return None
        found = self._call("search?limit=10&q=" + urllib.parse.quote(f"{artist} {_simple_title(title)}")).get("data") or []
        years = []
        for t in found:
            name, got = _key((t.get("artist") or {}).get("name")), _key(_simple_title(t.get("title") or ""))
            if name and (wanted_artist in name or name in wanted_artist) and got and (wanted_title in got or got in wanted_title):
                y = self._year_of(t)
                if y:
                    years.append(y)
            if len(years) >= 4:
                break
        return min(years) if years else None

    # --- Suggestions ---

    def _owned(self):
        """Test "on l'a deja" : bibliotheque (a peu pres meme titre et meme artiste), refuses, gardes."""
        refused = set(self.data["dismissed"]) | set(self.data["kept"])
        by_artist = {}
        for t in self._library.list_tracks():
            by_artist.setdefault(_plain(t["artist"]), []).append(t["title"])

        def owned(artist, title):
            if track_key(artist, title) in refused:
                return True
            wanted = _plain(artist)
            for owner, titles in by_artist.items():
                if owner and wanted and (owner in wanted or wanted in owner):
                    if any(same_track(owner, t, artist, title) for t in titles):
                        return True
            return False
        return owned

    def for_artist(self, artist, year=None, page=0):
        """Jusqu'a COUNT titres d'artistes proches de `artist` (page suivante : "Autres suggestions")."""
        cache_key = (_key(artist), year, page)
        with self._lock:
            hit = self._cache.get(cache_key)
        if hit and time.time() - hit[0] < CACHE_SECONDS:
            owned = self._owned()  # telecharge ou refuse depuis : on le retire
            return [x for x in hit[1] if not owned(x["artist"], x["title"])]
        artist_id = self._artist_id(artist)
        if not artist_id:
            return []
        owned = self._owned()
        picks = []  # toutes les pages jusqu'a celle-ci : jamais deux fois le meme titre
        for rel_id, rel_name in self._related_of(artist_id):
            pick = self._pick(rel_id, rel_name, owned, year)
            if pick:
                picks.append(pick)
            if len(picks) >= (page + 1) * COUNT:
                break
        results = picks[page * COUNT:(page + 1) * COUNT]
        with self._lock:
            self._cache[cache_key] = (time.time(), results)
        return results

    def _pick(self, artist_id, artist_name, owned, year):
        """Le titre phare de cet artiste qu'on n'a pas encore (de la meme epoque si possible)."""
        candidates = [t for t in self._top_of(artist_id) if t.get("title") and not owned(artist_name, t["title"])]
        if not candidates:
            return None
        chosen, chosen_year = candidates[0], None
        if year:
            for t in candidates[:3]:  # au plus 3 annees demandees par artiste
                y = self._year_of(t)
                if y and abs(y - year) <= ERA_YEARS:
                    chosen, chosen_year = t, y
                    break
        return {
            "id": chosen.get("id"),  # pour redemander l'extrait (ses liens expirent)
            "title": chosen["title"],
            "artist": artist_name,
            "album": (chosen.get("album") or {}).get("title") or "",
            "duration": chosen.get("duration") or 0,
            "cover": (chosen.get("album") or {}).get("cover_medium") or "",
            "preview": chosen.get("preview") or "",
            "year": chosen_year,
        }

    def fresh_preview(self, track_id=None, artist="", title=""):
        """Nouveau lien d'extrait (ceux de Deezer expirent au bout d'une vingtaine de minutes).
        Deezer d'abord, puis iTunes s'il ne repond pas ou n'a pas d'extrait."""
        try:
            url = self._deezer_preview(track_id, artist, title)
        except Exception as exc:
            log.info("Extrait Deezer impossible : %s", exc)
            url = ""
        return url or self._itunes_preview(artist, title)

    def _deezer_preview(self, track_id, artist, title):
        if track_id:
            return _check(self._get(f"https://api.deezer.com/track/{int(track_id)}")).get("preview") or ""
        found = self._call("search?limit=5&q=" + urllib.parse.quote(f"{artist} {title}")).get("data") or []
        wanted = _title_key(title)
        for t in found:  # meme titre (l'artiste credite peut differer : remix, featuring)
            if same_track((t.get("artist") or {}).get("name"), t.get("title"), artist, title) or _title_key(t.get("title")) == wanted:
                return t.get("preview") or ""
        return (found[0].get("preview") or "") if found else ""

    def _itunes_preview(self, artist, title):
        """Extrait de secours (iTunes : gratuit, sans compte), seulement s'il s'agit bien du meme titre."""
        if not artist or not title:
            return ""
        try:
            found = self._get("https://itunes.apple.com/search?entity=song&limit=8&country=FR&term="
                              + urllib.parse.quote(f"{artist} {_simple_title(title)}")).get("results") or []
        except Exception as exc:
            log.info("Extrait iTunes impossible : %s", exc)
            return ""
        for t in found:
            if same_track(t.get("artistName"), t.get("trackName"), artist, title):
                return t.get("previewUrl") or ""
        return ""

    @staticmethod
    def week_key(now=None):
        """Lundi de la semaine en cours : le mix change chaque lundi."""
        day = datetime.date.fromtimestamp(now or time.time())
        return (day - datetime.timedelta(days=day.weekday())).isoformat()

    def weekly(self, seeds, now=None):
        """"Ta decouverte de la semaine" : 10 titres, les memes toute la semaine (sans ce qu'on a
        recupere ou refuse depuis)."""
        week = self.week_key(now)
        saved = self.data.get("weekly") or {}
        old_format = any(not x.get("id") for x in saved.get("items") or [])  # sans id : extraits impossibles a renouveler
        if saved.get("week") != week or not saved.get("items") or old_format:
            lists, failed = [], False
            for artist in seeds[:4]:
                try:
                    lists.append(self.for_artist(artist) + self.for_artist(artist, page=1))
                except Exception as exc:
                    failed = True
                    log.info("Mix de la semaine : %s (%s)", artist, exc)
            items, seen = [], set()
            for i in range(WEEKLY_SIZE):
                for found in lists:
                    if i < len(found) and len(items) < WEEKLY_SIZE:
                        key = track_key(found[i]["artist"], found[i]["title"])
                        if key not in seen:
                            seen.add(key)
                            items.append(found[i])
            if not items:
                if not failed:
                    return {"week": week, "items": [], "seeds": seeds[:4]}
                # Deezer ne repond pas : le mix precedent en attendant (on reessaiera la prochaine fois).
                owned = self._owned()
                previous = [x for x in saved.get("items") or [] if not owned(x["artist"], x["title"])]
                return {"week": saved.get("week") or week, "items": previous, "seeds": seeds[:4],
                        "stale": bool(previous), "error": UNAVAILABLE}
            saved = {"week": week, "items": items, "seeds": seeds[:4]}
            with self._lock:
                self.data["weekly"] = saved
                self._save()
        owned = self._owned()
        return {**saved, "items": [x for x in saved["items"] if not owned(x["artist"], x["title"])]}

    def for_home(self, seeds, page=0):
        """"Suggestions pour toi" : un peu de chaque artiste du moment, sans doublon."""
        lists = []
        for artist in seeds[:3]:
            try:
                lists.append(self.for_artist(artist, page=page))
            except Exception as exc:
                log.info("Suggestions : %s (%s)", artist, exc)
        mixed, seen = [], set()
        for i in range(COUNT):
            for items in lists:
                if i < len(items) and track_key(items[i]["artist"], items[i]["title"]) not in seen:
                    seen.add(track_key(items[i]["artist"], items[i]["title"]))
                    mixed.append(items[i])
        return mixed[:COUNT]
