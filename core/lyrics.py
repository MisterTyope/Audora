"""Paroles des chansons, synchronisees ligne par ligne quand c'est possible.

Source : LRCLIB (lrclib.net), base libre et gratuite. Les paroles sont gardees dans la base
d'Audora : une seule recherche par titre. Les paroles synchronisees ne sont gardees que si la
version trouvee a la meme duree que notre fichier (sinon les lignes seraient decalees) ;
a defaut, on affiche les paroles simples.

Recalage : quand Audora a coupe des passages du fichier (blancs, intro parlee du clip...), on
regarde lesquels existent aussi dans la version des paroles (en comparant les durees) et on
decale les lignes d'autant. S'y ajoute le decalage regle a la main pour le titre.
"""

import json
import logging
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from .genres import _key, _simple_title
from .titles import UNKNOWN_ARTIST, split_artists

log = logging.getLogger("audora")
API = "https://lrclib.net/api/search"
SYNC_TOLERANCE = 3  # secondes d'ecart de duree au-dela desquelles la synchro ne colle plus
_STAMP = re.compile(r"\[(\d+):(\d+(?:\.\d+)?)\]")


def _variants(duration, cuts):
    """Facons dont la version des paroles peut correspondre a notre fichier :
    [(sa duree attendue, passages coupes qui existent dans cette version)]."""
    duration = duration or 0
    silences = [c for c in cuts if str(c[2]).startswith("silence")]
    variants = [(duration, [])]
    if silences:
        variants.append((duration + sum(b - a for a, b, _ in silences), silences))
    if len(silences) < len(cuts):
        variants.append((duration + sum(b - a for a, b, _ in cuts), list(cuts)))
    return variants


def _gap(source_duration, duration, cuts):
    return min(abs(source_duration - d) for d, _ in _variants(duration, cuts))


def to_file_time(t, cuts, present):
    """Temps dans la version des paroles -> temps dans notre fichier (coupe)."""
    present = {(a, b) for a, b, _ in present}
    original = t  # temps dans le fichier d'origine (avant decoupe)
    for a, b, _ in sorted(cuts):
        if (a, b) not in present and a <= original:
            original += b - a  # passage absent de la version des paroles (ex. intro du clip)
    removed = sum(max(0.0, min(b, original) - a) for a, b, _ in cuts)
    return max(0.0, original - removed)


def shift_lrc(lrc, convert):
    def stamp(match):
        t = max(0.0, convert(int(match.group(1)) * 60 + float(match.group(2))))
        return f"[{int(t // 60):02d}:{t % 60:05.2f}]"
    return _STAMP.sub(stamp, lrc)


def _search(params):
    request = urllib.request.Request(f"{API}?{urllib.parse.urlencode(params)}",
                                     headers={"User-Agent": "Audora (lecteur de musique personnel)"})
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.load(response)


def fetch(artist, title, duration, cuts=()):
    """{"synced": texte LRC ou None, "plain": texte ou None, "source_duration"}.
    Leve une exception si pas de reseau."""
    artist = split_artists(artist or "")[0] or artist or ""
    title = _simple_title(title or "")
    if not title or artist == UNKNOWN_ARTIST:
        return {"synced": None, "plain": None, "source_duration": 0}
    wanted_artist, wanted_title = _key(artist), _key(title)
    results = _search({"track_name": title, "artist_name": artist}) or _search({"q": f"{artist} {title}"})
    candidates = []
    for r in results:
        name, got = _key(r.get("artistName")), _key(_simple_title(r.get("trackName") or ""))
        if not (name and (name == wanted_artist or name in wanted_artist or wanted_artist in name)):
            continue
        if not (got and (got == wanted_title or got in wanted_title or wanted_title in got)):
            continue
        candidates.append(r)
    if not candidates:
        return {"synced": None, "plain": None, "source_duration": 0}
    gap = lambda r: _gap(r.get("duration") or 0, duration, cuts) if duration else 0  # noqa: E731
    synced = [r for r in candidates if r.get("syncedLyrics") and gap(r) <= SYNC_TOLERANCE]
    plain = [r for r in candidates if r.get("plainLyrics")]
    best_synced = min(synced, key=gap) if synced else None
    best_plain = min(plain, key=gap) if plain else None
    return {
        "synced": best_synced["syncedLyrics"] if best_synced else None,
        "plain": (best_synced or best_plain or {}).get("plainLyrics"),
        "source_duration": (best_synced or {}).get("duration") or 0,
    }


def adjusted(library, track_id):
    """Paroles a afficher (PC et telephone) : recalees sur notre fichier, decalage manuel compris."""
    row = library.get_lyrics(track_id)
    if not row:
        return None
    synced, offset = row["synced"], row.get("offset") or 0
    if synced:
        track = library.get_track(track_id) or {}
        cuts = library.get_cuts(track_id)
        present = []
        if cuts and row.get("source_duration"):
            _, present = min(_variants(track.get("duration"), cuts),
                             key=lambda v: abs(row["source_duration"] - v[0]))
        if cuts or offset:
            synced = shift_lrc(synced, lambda t: to_file_time(t, cuts, present) + offset)
    return {"synced": synced, "plain": row["plain"], "offset": offset, "checked_at": row["checked_at"]}


def refresh_lyrics(library, track_id):
    track = library.get_track(track_id)
    if not track:
        return
    found = fetch(track["artist"], track["title"], track.get("duration"), library.get_cuts(track_id))
    library.set_lyrics(track_id, found["synced"], found["plain"], found["source_duration"])


def lyrics_for(library, track_id, refresh=False):
    """Paroles d'un titre (depuis la base, sinon recherchees maintenant)."""
    cached = library.get_lyrics(track_id)
    if not cached or refresh:
        refresh_lyrics(library, track_id)
    elif cached["source_duration"] is None:
        try:  # trouvees avant la v1.4 : on revérifie une fois avec le choix plus precis
            refresh_lyrics(library, track_id)
        except (urllib.error.URLError, OSError, ValueError) as exc:
            log.warning("LRCLIB injoignable : %s", exc)
    return adjusted(library, track_id) or {"synced": None, "plain": None, "offset": 0}


def set_offset(library, track_id, offset):
    """Decalage manuel (en secondes, positif = paroles plus tard)."""
    if not library.get_lyrics(track_id):
        raise ValueError("Pas de paroles pour ce titre.")
    library.set_lyrics_offset(track_id, max(-30.0, min(30.0, float(offset))))
    return adjusted(library, track_id)


class LyricsFinder:
    """Cherche en arriere-plan les paroles des titres du telephone (pour les avoir hors ligne)."""

    def __init__(self, library, on_update):
        self._library = library
        self._on_update = on_update
        self._lock = threading.Lock()
        self._running = False

    def start(self):
        with self._lock:
            if self._running:
                return
            self._running = True
        threading.Thread(target=self._run, daemon=True, name="paroles").start()

    def _run(self):
        try:
            found = 0
            todo = self._library.phone_tracks_without_lyrics() + self._library.phone_lyrics_to_recheck()
            for track_id in todo:
                try:
                    refresh_lyrics(self._library, track_id)
                    found += 1
                except (urllib.error.URLError, OSError, ValueError) as exc:
                    log.warning("LRCLIB injoignable : %s", exc)
                    break  # on reessaiera plus tard
                time.sleep(0.5)  # service gratuit : on reste discret
            if found:
                self._on_update()
        finally:
            with self._lock:
                self._running = False
