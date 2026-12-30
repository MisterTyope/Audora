"""
Audora - bibliotheque musicale + lecteur + telechargements YouTube.

Le moteur (yt-dlp, bibliotheque, serveur local) est en Python ; l'interface est
une page web (dossier web/) affichee dans une fenetre native par pywebview.
"""

import ctypes
import json
import os
import re
import subprocess
import sys
import threading
import time
import traceback
import urllib.request

from core import config


def _post_to_running_instance(path, payload=None):
    """Envoie une commande a Audora s'il tourne deja. True si ca a marche."""
    try:
        data = json.dumps(payload or {}).encode("utf-8")
        request = urllib.request.Request(f"http://127.0.0.1:{config.BRIDGE_PORT}{path}", data=data, method="POST",
                                         headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=2) as response:
            return response.status == 200
    except Exception:
        return False


# Lance par Windows au demarrage du PC : on demarre reduit dans la barre des taches.
_START_MINIMIZED = "--startup" in sys.argv

# Les entrees de la liste de raccourcis (clic droit sur l'icone) relancent Audora avec
# "--action ..." : on transmet la commande a l'instance ouverte et on s'arrete aussitot,
# avant de charger les modules lourds, pour que la reaction soit immediate.
_STARTUP_ACTION = None
if __name__ == "__main__" and "--action" in sys.argv:
    _index = sys.argv.index("--action")
    _STARTUP_ACTION = sys.argv[_index + 1] if _index + 1 < len(sys.argv) else ""
    if _post_to_running_instance("/action", {"action": _STARTUP_ACTION}) or _STARTUP_ACTION == "quit":
        sys.exit(0)
    # Audora n'etait pas ouvert : on le demarre, puis on executera la commande.

# Relance demandee par Audora lui-meme (ex. nouveau moteur YouTube) : l'ancienne instance
# est en train de se fermer, on attend qu'elle libere la place au lieu de lui passer la main.
_RESTARTED = "--restarted" in sys.argv

from core import engine, journal  # noqa: E402

journal.setup()  # journal des erreurs, avant tout le reste
engine.activate()  # yt-dlp a jour (telecharge en arriere-plan), a charger avant tout import de yt_dlp

import pystray  # noqa: E402
import webview  # noqa: E402
from PIL import Image  # noqa: E402

from core import search as youtube
from core.downloads import DownloadManager
from core import audio_device, relocate
from core.titles import safe_filename
from core.library import VIDEOS_FOLDER_NAME, Library, _move_to_recycle_bin
from core.loudness import LoudnessAnalyzer
from core import lyrics as lyrics_mod
from core.lyrics import LyricsFinder, lyrics_for
from core.mini import MiniPlayer
from core import startup
from core import genres
from core.genres import FAMILY_ORDER, CoverFinder, GenreFinder
from core.trim import LibraryTrimmer
from core.updater import Updater, enabled as updater_enabled
from core.version import VERSION
from core.phone import PhoneSync
from core.social import RelayLimit, Social
from core.suggestions import UNAVAILABLE, Suggestions, track_key
from core.server import start_server
from core.taskbar import THUMB_ACTIONS, Taskbar
from core.window_chrome import CustomTitleBar, enable_drag_regions, set_app_id

APP_TITLE = "Audora"
APP_ID = "Audora.MusicPlayer"
BG_COLOR = "#17121F"
# Page de demarrage vide : la zone de deplacement (app-region) de WebView2 ne s'active
# qu'a la navigation suivante, donc on l'active ici avant de charger la vraie interface.
_BOOT_HTML = f"<html><body style='margin:0;background:{BG_COLOR}'></body></html>"


def _read_clipboard_text():
    if sys.platform != "win32":
        return ""
    user32, kernel32 = ctypes.windll.user32, ctypes.windll.kernel32
    user32.GetClipboardData.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    if not user32.OpenClipboard(None):
        return ""
    try:
        handle = user32.GetClipboardData(13)  # CF_UNICODETEXT
        if not handle:
            return ""
        pointer = kernel32.GlobalLock(handle)
        if not pointer:
            return ""
        try:
            return ctypes.wstring_at(pointer)
        finally:
            kernel32.GlobalUnlock(handle)
    finally:
        user32.CloseClipboard()


_WEBVIEW2_KEY = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"


def _webview2_installed():
    """WebView2 (le moteur d'affichage de Microsoft) est-il installe ? Deja dans Windows 11
    et presque tous les Windows 10 ; l'installateur d'Audora l'ajoute sinon."""
    if sys.platform != "win32":
        return True
    import winreg
    for root, key in ((winreg.HKEY_LOCAL_MACHINE, "SOFTWARE\\WOW6432Node\\" + _WEBVIEW2_KEY),
                      (winreg.HKEY_LOCAL_MACHINE, "SOFTWARE\\" + _WEBVIEW2_KEY),
                      (winreg.HKEY_CURRENT_USER, "Software\\" + _WEBVIEW2_KEY)):
        try:
            with winreg.OpenKey(root, key) as k:
                version = winreg.QueryValueEx(k, "pv")[0]
            if version and version != "0.0.0.0":
                return True
        except OSError:
            continue
    return False


def _explain_missing_webview2():
    journal.log.error("WebView2 absent : interface impossible a afficher")
    text = ("Audora a besoin de « WebView2 », un composant gratuit de Microsoft qui affiche son interface "
            "(il est deja dans Windows 11 et presque tous les Windows 10).\n\n"
            "Clique sur OK pour ouvrir la page de Microsoft, installe « Evergreen Bootstrapper », puis relance Audora.")
    if ctypes.windll.user32.MessageBoxW(None, text, "Audora", 0x40 | 0x1) == 1:  # information, OK / Annuler
        os.startfile("https://developer.microsoft.com/microsoft-edge/webview2/")


def _media_foundation():
    """Lecteurs video/AAC de Windows presents ? Absents sur les editions "N" sans Media Feature Pack."""
    if sys.platform != "win32":
        return True
    return os.path.exists(os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "mfplat.dll"))


def _default_name():
    """Nom propose aux amis au depart (modifiable dans Amis) : le prenom du compte Windows."""
    import getpass
    try:
        name = getpass.getuser()
    except Exception:
        name = ""
    return (name[:1].upper() + name[1:])[:40] if name else "Moi"


class Api:
    """Fonctions appelables depuis l'interface (window.pywebview.api.<nom>)."""

    def __init__(self, app):
        self._app = app

    # --- Etat ---

    def get_state(self):
        app = self._app
        return {
            "tracks": app.library.list_tracks(),
            "playlists": app.library.list_playlists(),
            "downloads": app.downloads.list(),
            "config": app.config.public(),
            "bridge": app.bridge_enabled,
            "autostart": startup.is_autostart_enabled(),
            "phone": app.phone.state(),
            "genres": FAMILY_ORDER,
            "engine": engine.status(),
            "tools": {"ffmpeg": bool(config.FFMPEG), "node": bool(config.NODE), "media": _media_foundation()},
            "app": {"version": VERSION, "updates": updater_enabled(),
                    "available": (self._app.updater.available or {}).get("version"),
                    "updated_to": self._app.updated_to},
        }

    # --- Moteur YouTube ---

    def engine_check(self):
        engine.check_for_update(self._app.on_engine_update, force=True)

    # --- Mini-lecteur ---

    def toggle_mini(self):
        self._app.toggle_mini()

    def mini_state(self, state):
        if self._app.mini is not None and isinstance(state, dict):
            self._app.mini.push(state)

    # --- Paroles ---

    def get_lyrics(self, track_id, refresh=False):
        try:
            return lyrics_for(self._app.library, int(track_id), refresh=bool(refresh))
        except Exception as exc:
            journal.log.warning("Paroles indisponibles : %s", exc)
            raise ValueError("Paroles indisponibles : pas de connexion à internet ?")

    def set_lyrics_offset(self, track_id, offset):
        """Paroles recalees a la main pour ce titre (PC et telephone)."""
        return lyrics_mod.set_offset(self._app.library, int(track_id), offset)

    # --- Sauvegardes et journal ---

    def backups_info(self):
        return {"backups": journal.backups(), "folder": journal.BACKUP_DIR}

    def backup_now(self):
        journal.backup_library(config.DB_PATH, force=True)
        return self.backups_info()

    def open_data_folder(self, which="sauvegardes"):
        folder = journal.BACKUP_DIR if which == "sauvegardes" else config.DATA_DIR
        os.makedirs(folder, exist_ok=True)
        os.startfile(folder)

    def log_js_error(self, message):
        journal.log.error("Interface : %s", str(message)[:2000])

    def save_image(self, data_url, name):
        """Carte du recap : enregistree dans Images\\Audora, puis montree dans l'explorateur."""
        import base64
        header, _, data = str(data_url).partition(",")
        if not header.startswith("data:image/png;base64"):
            raise ValueError("Image invalide")
        folder = os.path.join(os.path.expanduser("~"), "Pictures", "Audora")
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, safe_filename(os.path.splitext(str(name))[0], "Audora") + ".png")
        with open(path, "wb") as f:
            f.write(base64.b64decode(data))
        subprocess.Popen(["explorer", "/select,", path])
        return path

    def open_youtube(self, video_id):
        """Clip refuse dans Audora : on l'ouvre sur YouTube (seulement une adresse de video YouTube)."""
        if re.fullmatch(r"[\w-]{11}", str(video_id or "")):
            os.startfile(f"https://www.youtube.com/watch?v={video_id}")

    def open_project_page(self, which="projet"):
        """Page du projet sur GitHub (seules ces adresses peuvent etre ouvertes d'ici)."""
        from core.updater import PROJECT_URL
        if PROJECT_URL:
            os.startfile(PROJECT_URL + ("/releases" if which == "versions" else ""))

    # --- Amis (voir core/social.py) ---

    def social_state(self):
        return self._app.social.state()

    def social_set_name(self, name):
        return self._app.social.set_name(name)

    def social_create_invite(self):
        return self._relay_call(self._app.social.create_invite)

    def social_join(self, code):
        return self._relay_call(self._app.social.join_invite, code)

    def social_remove_friend(self, fid):
        self._app.social.remove_friend(str(fid))

    def social_share(self, fids, track_id=None, yt=None, note=""):
        """Envoie un titre de la bibliotheque (track_id) ou un resultat YouTube (yt = {...})."""
        if track_id is not None:
            t = self._app.library.get_track(int(track_id)) or {}
            source = next((x.get("source_id") for x in self._app.library.list_tracks() if x["id"] == int(track_id)), None)
            track = {"yt": source, "title": t.get("title"), "artist": t.get("artist"), "duration": t.get("duration")}
        else:
            track = yt or {}
        return self._relay_call(self._app.social.share, list(fids or []), track, note)

    def social_share_recap(self, fids, recap):
        return self._relay_call(self._app.social.share_recap, list(fids or []), recap)

    def social_recap(self, mid):
        return self._app.social.recap(str(mid))

    def social_react(self, mid, value):
        return self._relay_call(self._app.social.react, str(mid), str(value))

    def social_dismiss(self, mid):
        self._app.social.dismiss(str(mid))

    def social_start_session(self, fids):
        return self._relay_call(self._app.social.start_session, list(fids or []))

    def social_invite_more(self, fids):
        return self._relay_call(self._app.social.invite_to_session, list(fids or []))

    def social_join_session(self, sid):
        return self._relay_call(self._app.social.join_session, str(sid))

    def social_leave_session(self):
        return self._relay_call(self._app.social.leave_session)

    def social_host_update(self, state):
        try:
            self._app.social.host_update(state or {})
        except Exception as exc:
            journal.log.warning("Seance : etat non transmis (%s)", exc)

    def social_emoji(self, emoji):
        try:
            self._app.social.send_emoji(str(emoji))
        except Exception:
            pass

    @staticmethod
    def _relay_call(fn, *args):
        try:
            return fn(*args)
        except ValueError:
            raise
        except RelayLimit as exc:
            raise ValueError(str(exc))  # limite du jour de ntfy.sh : message clair
        except Exception as exc:
            journal.log.warning("Amis : relais injoignable (%s)", exc)
            raise ValueError("Impossible de joindre le relais des amis : vérifie ta connexion à internet.")

    def check_app_update(self):
        self._app.updater.check_in_background(force=True)

    def install_app_update(self):
        try:
            return self._app.updater.install(self._app.quit)
        except Exception as exc:
            journal.log.exception("Mise a jour d'Audora impossible")
            raise ValueError(str(exc) or "Mise à jour impossible")

    def engine_status(self):
        return engine.status()

    def restart_app(self):
        self._app.restart()

    def get_library(self):
        return {"tracks": self._app.library.list_tracks(), "playlists": self._app.library.list_playlists()}

    def rescan(self):
        result = self._app.library.scan(self._app.config.library_roots())
        return {**result, **self.get_library()}

    def set_config(self, key, value):
        if key not in config.EDITABLE_KEYS:
            raise ValueError(f"Réglage inconnu : {key}")
        if key == "sidebar":  # barre de gauche : seulement des elements connus, dans l'ordre choisi
            value = [{"id": str(x.get("id"))[:20], "visible": bool(x.get("visible", True))}
                     for x in (value if isinstance(value, list) else [])[:30] if isinstance(x, dict)]
        self._app.config.set(key, value)
        return self._app.config.public()

    def _current_folder(self, which):
        return self._app.config.video_folder() if which == "videos" else self._app.config.get("library_folder")

    def choose_move_destination(self, which):
        """Choix du nouvel endroit, puis ce que le deplacement va faire (rien n'est deplace ici)."""
        dialog_type = getattr(getattr(webview, "FileDialog", None), "FOLDER", None) or webview.FOLDER_DIALOG
        current = self._current_folder(which)
        result = self._app.window.create_file_dialog(dialog_type, directory=os.path.dirname(current))
        if not result:
            return None
        dest = os.path.normpath(result[0] if isinstance(result, (list, tuple)) else result)
        if os.path.isdir(dest) and os.listdir(dest) and os.path.basename(dest) != os.path.basename(current):
            # Dossier choisi deja rempli (ex. "D:\") : on y cree un dossier du meme nom que l'actuel.
            dest = os.path.join(dest, os.path.basename(current))
        skip = self._app.config.get("video_folder") if which == "music" else None  # videos a part : elles restent
        info = relocate.preview(current, dest, skip=[skip])
        return {**info, "which": which, "src": current, "dest": dest}

    def move_folder(self, which, dest):
        """Deplace tout le dossier (en arriere-plan, avancement par l'evenement "folder_move")."""
        app = self._app
        if app.downloads.busy():
            raise ValueError("Un téléchargement est en cours : attends qu'il se termine, puis recommence.")
        if not app.folder_move_lock.acquire(blocking=False):
            raise ValueError("Un déplacement est déjà en cours.")
        src = self._current_folder(which)
        skip = app.config.get("video_folder") if which == "music" else None
        info = relocate.preview(src, dest, skip=[skip])
        if info["error"]:
            app.folder_move_lock.release()
            raise ValueError(info["error"])

        def run():
            app.downloads.hold(True)
            try:
                def progress(done, total):
                    app.emit("folder_move", {"which": which, "done": done, "total": total})
                result = relocate.move_folder(app.library, src, dest, progress, skip=[skip])
                if which == "music":
                    app.config.set("library_folder", dest)
                else:
                    default = os.path.join(app.config.get("library_folder"), VIDEOS_FOLDER_NAME)
                    same = os.path.normcase(os.path.abspath(dest)) == os.path.normcase(os.path.abspath(default))
                    app.config.set("video_folder", "" if same else dest)
                app.library.scan(app.config.library_roots())
                app.emit("folder_move", {"which": which, "finished": True, "moved": result["moved"],
                                         "failed": len(result["failed"]), "config": app.config.public()})
                app.emit("library_changed")
            except Exception as exc:
                journal.log.exception("Deplacement du dossier")
                app.emit("folder_move", {"which": which, "finished": True, "error": str(exc)})
            finally:
                app.downloads.hold(False)
                app.folder_move_lock.release()

        threading.Thread(target=run, daemon=True, name="deplacement").start()
        return {"started": True, "total": info["files"]}

    # --- Telephone ---

    def phone_state(self):
        return self._app.phone.state()

    def phone_enable(self, enabled):
        return self._app.phone.set_enabled(bool(enabled))

    def phone_start_pairing(self):
        return self._app.phone.start_pairing()

    def phone_cancel_pairing(self):
        self._app.phone.cancel_pairing()

    def phone_remove_device(self, device_id):
        return self._app.phone.remove_device(device_id)

    def phone_install_qr(self):
        return self._app.phone.install_qr_svg()

    def phone_send(self, kind, ids):
        """Ajoute des titres ("track") ou des playlists ("playlist") a la synchro du telephone."""
        if kind not in ("track", "playlist"):
            raise ValueError("Type inconnu")
        self._app.library.phone_add(kind, [int(i) for i in ids])
        if kind == "playlist":
            self._app.phone.note_playlists([int(i) for i in ids], sent=True)
        return self._app.library.phone_items()

    def phone_unsend(self, kind, ids):
        if kind not in ("track", "playlist"):
            raise ValueError("Type inconnu")
        self._app.library.phone_remove(kind, [int(i) for i in ids])
        if kind == "playlist":
            self._app.phone.note_playlists([int(i) for i in ids], sent=False)
        return self._app.library.phone_items()

    def phone_all_playlists(self, enabled):
        return self._app.phone.set_all_playlists(enabled)

    def set_autostart(self, enabled):
        return startup.set_autostart(bool(enabled))

    def create_desktop_shortcut(self):
        startup.create_desktop_shortcut(app_id=APP_ID)
        return True

    def open_library_folder(self, which="music"):
        folder = self._current_folder(which)
        os.makedirs(folder, exist_ok=True)
        os.startfile(folder)

    def reveal_track(self, track_id):
        path = self._app.library.get_track_path(int(track_id))
        if path and os.path.exists(path):
            subprocess.Popen(["explorer", "/select,", path])

    # --- Fenetre (barre de titre sur mesure) ---

    def win_minimize(self):
        self._app.window.minimize()

    def win_toggle_maximize(self):
        if self._app.is_maximized():
            self._app.window.restore()
        else:
            self._app.window.maximize()

    def win_close(self):
        self._app.hide_to_tray()

    def win_is_maximized(self):
        return self._app.is_maximized()

    def read_clipboard(self):
        try:
            return (_read_clipboard_text() or "").strip()
        except Exception:
            return ""

    # --- YouTube ---

    def search(self, query):
        return youtube.search(query, known_artists=self._app.library.known_artist_keys())

    def search_details(self, ids):
        return youtube.details(ids)

    def preview_stream(self, video_id):
        return youtube.stream_url(video_id)

    def preview(self, url, as_playlist=False):
        return youtube.preview(url, as_playlist)

    def download(self, options):
        allowed = {"url", "format", "quality", "playlist", "start", "end", "title", "thumb"}
        return self._app.downloads.add(**{k: v for k, v in (options or {}).items() if k in allowed})

    def cancel_download(self, job_id):
        self._app.downloads.cancel(job_id)

    def retry_download(self, job_id):
        return self._app.downloads.retry(job_id)

    def clear_downloads(self):
        return self._app.downloads.clear_finished()

    # --- Bibliotheque ---

    def update_track(self, track_id, title, artist, album):
        return self._app.library.update_track(int(track_id), title, artist, album)

    def delete_track(self, track_id):
        self._app.library.delete_track(int(track_id), self._app.config.get("library_folder"))

    def set_track_genre(self, track_id, genre, whole_artist=False):
        self._app.library.set_track_genre(int(track_id), genre, bool(whole_artist))
        return self.get_library()

    # --- Seulement la musique (blancs et passages parles) ---

    def trim_state(self):
        return self._app.trimmer.snapshot()

    def trim_scan(self):
        return self._app.trimmer.scan()

    def trim_apply(self, selection):
        return self._app.trimmer.apply(selection)

    # --- Pochettes manquantes : choisir parmi celles trouvees chez Deezer et iTunes ---

    def missing_covers(self):
        return self._app.library.missing_covers()

    def cover_candidates(self, track_id):
        track = next((t for t in self._app.library.missing_covers() if t["id"] == int(track_id)), None)
        if not track:
            return []
        return genres.cover_candidates(track["artist"], track["title"])

    def apply_cover(self, track_id, url):
        data = genres.download_cover(str(url))
        self._app.library.set_found_cover(int(track_id), data)
        self._app.emit("library_changed")
        self._app.emit("phone_changed", None)

    def find_duplicates(self):
        return self._app.library.find_duplicates(self._app.config.get("library_folder"))

    def delete_tracks(self, track_ids):
        """Suppression groupee (doublons). Retourne le nombre supprime et les erreurs eventuelles."""
        deleted, errors = 0, []
        for track_id in track_ids:
            try:
                self._app.library.delete_track(int(track_id), self._app.config.get("library_folder"))
                deleted += 1
            except Exception as exc:
                errors.append(str(exc))
        return {"deleted": deleted, "errors": errors}

    def phone_unsend_all(self):
        """Retire toutes les musiques du telephone : il les efface a sa prochaine synchro."""
        items = self._app.library.phone_items()
        self._app.config.set("phone_all_playlists", False)  # sinon elles reviendraient a la synchro suivante
        self._app.library.phone_remove("track", items["tracks"])
        self._app.library.phone_remove("playlist", items["playlists"])
        return self._app.library.phone_items()

    def record_play(self, track_id):
        self._app.library.record_play(int(track_id))

    # --- Suggestions "Tu aimeras peut-etre" (voir core/suggestions.py) ---

    def suggestions_for(self, artist, title=None, page=0):
        """Titres d'artistes proches de `artist` ; avec `title`, de la meme epoque si possible."""
        year = None
        if title:
            try:
                year = self._app.suggestions.seed_year(artist, title)
            except Exception:
                year = None
        try:
            return self._app.suggestions.for_artist(str(artist), year, int(page))
        except Exception as exc:
            journal.log.info("Suggestions impossibles : %s", exc)
            raise ValueError(UNAVAILABLE)

    def suggestions_home(self, page=0):
        """"Suggestions pour toi" : a partir des derniers artistes telecharges et ecoutes."""
        tracks = [t for t in self._app.library.list_tracks() if t["kind"] == "audio" and t["artist"] != "Artiste inconnu"]
        recent = sorted(tracks, key=lambda t: t.get("added_at") or 0, reverse=True)
        played = sorted(tracks, key=lambda t: t.get("last_played") or 0, reverse=True)
        seeds = []
        for t in [x for pair in zip(recent[:6], played[:6]) for x in pair]:
            if t["artist"] not in seeds:
                seeds.append(t["artist"])
        try:
            return self._app.suggestions.for_home(seeds[:3], int(page))
        except Exception as exc:
            journal.log.info("Suggestions impossibles : %s", exc)
            return []

    def suggestions_weekly(self):
        """"Ta decouverte de la semaine", d'apres ce que tu as le plus ecoute ces 30 derniers jours."""
        since = time.time() - 30 * 86400
        listened = {}
        for l in self._app.library.listens():
            if l["t"] >= since and l.get("ar") and l["ar"] != "Artiste inconnu":
                listened[l["ar"]] = listened.get(l["ar"], 0) + l["s"]
        seeds = sorted(listened, key=listened.get, reverse=True)
        tracks = [t for t in self._app.library.list_tracks() if t["kind"] == "audio" and t["artist"] != "Artiste inconnu"]
        # Pas encore assez d'ecoutes notees : les plus ecoutes et les derniers telecharges.
        for t in sorted(tracks, key=lambda t: (t.get("play_count") or 0, t.get("added_at") or 0), reverse=True):
            if len(seeds) >= 4:
                break
            if t["artist"] not in seeds:
                seeds.append(t["artist"])
        try:
            return self._app.suggestions.weekly(seeds[:4])
        except Exception as exc:
            journal.log.info("Mix de la semaine impossible : %s", exc)
            return {"week": "", "items": [], "seeds": [], "error": UNAVAILABLE}

    def suggestion_preview(self, track_id=None, artist="", title=""):
        try:
            return self._app.suggestions.fresh_preview(track_id, str(artist), str(title))
        except Exception:
            return ""

    def suggestion_dismiss(self, artist, title, item=None):
        self._app.suggestions.dismiss(str(artist), str(title), item if isinstance(item, dict) else None)

    def suggestion_undismiss(self, artist, title):
        self._app.suggestions.undismiss(str(artist), str(title))

    def suggestions_dismissed(self):
        return self._app.suggestions.dismissed()

    def forget_listen(self, uid):
        self._app.library.forget_listen(uid)

    def suggestion_download(self, items):
        """Telecharge une ou plusieurs suggestions (une recherche YouTube par titre, espacees)."""
        items = [i for i in (items or []) if isinstance(i, dict) and i.get("title")][:10]
        if not items:
            return 0
        if len(items) == 1:
            self._download_suggestion(items[0])
            return 1

        def run():
            for n, item in enumerate(items):
                if n:
                    time.sleep(4)  # YouTube : pas de rafale de recherches
                try:
                    self._download_suggestion(item)
                except Exception as exc:
                    self._app.emit("toast", {"message": f"« {item.get('title')} » introuvable sur YouTube ({exc})"})
        threading.Thread(target=run, daemon=True, name="suggestions").start()
        return len(items)

    def _download_suggestion(self, item):
        artist, title = str(item.get("artist") or ""), str(item.get("title") or "")
        self._app.suggestions.keep(artist, title)  # plus jamais propose, meme si le telechargement echoue
        results = youtube.search(f"{artist} {title}", limit=5, known_artists=self._app.library.known_artist_keys())
        if not results:
            raise ValueError("introuvable sur YouTube")
        wanted = track_key(artist, "").split("|")[0]
        best = next((r for r in results if wanted and wanted in track_key(r.get("artist") or "", "").split("|")[0]), results[0])
        self._app.downloads.add(best["url"], format="mp3", title=best.get("raw_title") or f"{artist} - {title}", thumb=best.get("thumb"))

    # --- Statistiques ---

    def log_listen(self, entry):
        """Fin d'une ecoute dans le lecteur (titre change, fini, ou Audora ferme)."""
        entry = dict(entry or {})
        output = audio_device.current_output()
        if output:
            entry.update(device=output["name"], bluetooth=output["bluetooth"])
        tid = entry.get("track_id")
        entry["track_id"] = int(tid) if isinstance(tid, (int, float)) or (isinstance(tid, str) and tid.isdigit()) else None
        entry["source"] = "pc-suggest" if entry.get("source") == "suggest" else "pc"
        self._app.library.log_listen(entry)

    def get_listens(self):
        return self._app.library.listens()
        self._app.schedule_jump_list_update()

    def set_playback_state(self, playing, title=None, artist=None):
        """L'interface previent quand la lecture demarre ou s'arrete (boutons de la barre des taches)."""
        if self._app.taskbar:
            tooltip = f"{title} – {artist}" if title else "Audora"
            self._app.taskbar.set_playing(bool(playing), tooltip)

    def create_playlist(self, name, track_ids=None):
        return self._app.library.create_playlist(name, track_ids or [])

    def rename_playlist(self, playlist_id, name):
        self._app.library.rename_playlist(int(playlist_id), name)

    def delete_playlist(self, playlist_id):
        self._app.library.delete_playlist(int(playlist_id))

    def add_to_playlist(self, playlist_id, track_ids):
        self._app.library.add_to_playlist(int(playlist_id), track_ids)

    def remove_from_playlist(self, playlist_id, index):
        self._app.library.remove_from_playlist(int(playlist_id), int(index))

    def set_playlist_order(self, playlist_id, track_ids):
        """Nouvel ordre d'une playlist (glisser-deposer) ; le telephone le recoit a la synchro."""
        self._app.library.set_playlist_tracks(int(playlist_id), [int(t) for t in track_ids])


class App:
    def __init__(self, startup_action=None):
        config.migrate_legacy_data()  # anciennes versions : donnees dans data/ a cote de l'appli
        os.makedirs(config.COVERS_DIR, exist_ok=True)
        self.config = config.Config()
        self.library = Library()
        self.folder_move_lock = threading.Lock()
        self.downloads = DownloadManager(self.library, self.config.get, self.emit,
                                         os.path.join(os.path.dirname(config.DB_PATH), "file_attente.json"),
                                         video_folder=self.config.video_folder)
        self.window = None
        self.bridge_enabled = False
        self._tray = None
        self.mini = None  # mini-lecteur flottant (cree au lancement de la fenetre)
        self._quitting = False
        self._page_ready = threading.Event()
        self._title_bar = None
        self._ui_url = None
        self._startup_action = startup_action
        self._jump_list_timer = None
        self.taskbar = Taskbar(APP_ID) if sys.platform == "win32" else None
        self.social = Social(self.emit, self._notify_friend, default_name=_default_name())
        self.phone = PhoneSync(self.library, self.config, self.emit, self.downloads, social=self.social)
        self.genres = GenreFinder(self.library, lambda: self.emit("library_changed"))
        self.suggestions = Suggestions(self.library)
        self.covers = CoverFinder(self.library, lambda: self.emit("library_changed"))
        self.loudness = LoudnessAnalyzer(self.library, lambda: self.emit("library_changed"))
        self.lyrics = LyricsFinder(self.library, lambda: None)
        self.trimmer = LibraryTrimmer(self.library, self.emit, _move_to_recycle_bin)
        self.updater = Updater(self._on_update_found)
        # Mise a jour faite depuis le dernier lancement : la barre fine l'annonce une fois.
        previous = self.config.get("last_version")
        self.updated_to = VERSION if previous and previous != VERSION else None
        if previous != VERSION:
            self.config.set("last_version", VERSION)

    # --- Communication avec l'interface ---

    def emit(self, name, payload=None):
        if name == "download":
            self._update_download_progress()
        if name == "library_changed":
            self.genres.start()  # nouveaux artistes : on cherche leur genre
            self.covers.start()  # et les pochettes qui manquent
            self.loudness.start()  # et le volume des nouveaux titres
            self.lyrics.start()  # et les paroles des titres du telephone
        if not self.window or not self._page_ready.is_set():
            return
        script = (f"window.onBackendEvent && window.onBackendEvent("
                  f"{json.dumps(name)}, {json.dumps(payload, ensure_ascii=False)})")
        try:
            self.window.evaluate_js(script)
        except Exception:
            pass

    def handle_external_download(self, url, fmt):
        """Demande venant de l'extension navigateur : ajout direct a la file."""
        self.downloads.add(url, format=fmt, quality=self.config.get("quality"))
        self.emit("toast", {"message": "Ajouté aux téléchargements depuis le navigateur"})
        if self._tray is not None and self._is_minimized():
            try:
                self._tray.notify("Téléchargement ajouté depuis le navigateur.", APP_TITLE)
            except Exception:
                pass

    def handle_action(self, action):
        """Commandes venant de la barre des taches (liste de raccourcis, boutons sous l'apercu)."""
        if action == "quit":
            self.quit()
        elif action == "show":
            self.show_window()
        elif action == "mini":
            self.toggle_mini()
        elif action in ("toggle", "next", "prev", "shuffle", "repeat"):
            self.emit("player_action", {"action": action})
        elif action.startswith("play:") and action[5:].isdigit():
            self.emit("player_action", {"action": "play", "track": int(action[5:])})

    # --- Barre des taches ---

    def schedule_jump_list_update(self, delay=15.0):
        """Met a jour "Ecoutes souvent" (regroupe les mises a jour rapprochees)."""
        if not self.taskbar:
            return
        if self._jump_list_timer is not None:
            self._jump_list_timer.cancel()
        self._jump_list_timer = threading.Timer(delay, lambda: self.taskbar.update_jump_list(self.library.frequent_tracks()))
        self._jump_list_timer.daemon = True
        self._jump_list_timer.start()

    def _update_download_progress(self):
        if not self.taskbar:
            return
        active = [j for j in self.downloads.list() if j["status"] in ("queued", "downloading", "processing")]
        self.taskbar.set_progress(sum(j["progress"] for j in active) / len(active) if active else None)

    def _on_thumb_button(self, button_id):
        action = THUMB_ACTIONS.get(button_id)
        if action:
            # Appele depuis la boucle de messages de la fenetre : on ne bloque pas ce thread.
            threading.Thread(target=self.handle_action, args=(action,), daemon=True).start()

    # --- Fenetre ---

    def _is_minimized(self):
        return bool(self._title_bar and ctypes.windll.user32.IsIconic(self._title_bar.hwnd))

    def show_window(self):
        try:
            self.window.show()
            if self._is_minimized():
                self.window.restore()
            if self._title_bar:
                ctypes.windll.user32.SetForegroundWindow(self._title_bar.hwnd)
        except Exception:
            journal.log.exception("Affichage de la fenetre impossible")

    def is_maximized(self):
        return bool(self._title_bar and self._title_bar.is_maximized())

    def hide_to_tray(self):
        """La croix cache Audora : plus de bouton dans la barre des taches, seulement l'icone dans
        les icones cachees (^) pres de l'horloge. La musique, les telechargements et la synchro
        continuent. Clic sur l'icone : Audora revient ; clic droit > Quitter : il s'arrete vraiment."""
        threading.Thread(target=self.window.hide, daemon=True).start()
        if not self.config.get("tray_hint_shown") and self._tray is not None:
            self.config.set("tray_hint_shown", True)
            try:
                self._tray.notify("Audora continue en arrière-plan : retrouve-le dans les icônes cachées (^), "
                                  "près de l'horloge. Clic droit sur son icône > Quitter pour l'arrêter.", APP_TITLE)
            except Exception:
                pass

    def _on_closing(self):
        if self._quitting:
            return True
        self.hide_to_tray()  # Alt+F4 ou "Fermer la fenetre" : meme comportement que la croix
        return False

    def _ensure_shortcut(self):
        try:
            import pythoncom
            pythoncom.CoInitialize()
            startup.ensure_start_menu_shortcut(APP_ID)
        except Exception:
            journal.log.exception("Raccourci du menu Demarrer impossible")

    def toggle_mini(self):
        if self.mini is not None:
            self.mini.toggle()

    def quit(self, icon=None, item=None):
        self._quitting = True
        if self.mini is not None and self.mini.window is not None:
            try:
                self.mini.window.destroy()  # sinon la fenetre restante garderait Audora ouvert
            except Exception:
                pass
        if self._tray is not None:
            self._tray.stop()
        self.window.destroy()

    def _start_tray(self):
        try:
            image = Image.open(config.ICON_PATH)
        except Exception:
            image = Image.new("RGB", (64, 64), "#FFB547")
        def action(name):
            return lambda icon, item: self.handle_action(name)

        menu = pystray.Menu(
            pystray.MenuItem("Ouvrir Audora", action("show"), default=True),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Lecture / Pause", action("toggle")),
            pystray.MenuItem("Titre précédent", action("prev")),
            pystray.MenuItem("Titre suivant", action("next")),
            pystray.MenuItem("Aléatoire", action("shuffle")),
            pystray.MenuItem("Répéter", action("repeat")),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Mini-lecteur", action("mini")),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Quitter Audora", self.quit),
        )
        self._tray = pystray.Icon("audora", image, APP_TITLE, menu)
        threading.Thread(target=self._tray.run, daemon=True).start()

    def _on_loaded(self):
        if not self._page_ready.is_set() and self.window.get_current_url() != self._ui_url:
            # 1er chargement = page vide : on installe la barre sur mesure puis on charge l'interface.
            if sys.platform == "win32":
                try:
                    hwnd = self.window.native.Handle.ToInt64()
                    self._title_bar = CustomTitleBar(
                        hwnd, on_thumb_button=self._on_thumb_button,
                        on_taskbar_button_created=lambda: self.taskbar and self.taskbar.taskbar_button_recreated())
                    enable_drag_regions(self.window)
                    if self.taskbar:
                        self.taskbar.attach(hwnd)
                except Exception:
                    journal.log.exception("Barre de titre ou barre des taches indisponible")
            self.window.load_url(self._ui_url)
            return
        if self._page_ready.is_set() and self.window.get_current_url() != self._ui_url:
            self.window.load_url(self._ui_url)  # l'interface a ete quittee (bouton "retour") : on y revient
            return
        self._page_ready.set()
        self.emit("window_state", {"maximized": self.is_maximized()})
        self.schedule_jump_list_update(delay=1.0)
        if self._startup_action and self._startup_action != "quit":
            action, self._startup_action = self._startup_action, None
            threading.Timer(1.5, self.handle_action, args=(action,)).start()  # laisse l'interface demarrer

    def _on_window_state(self):
        self.emit("window_state", {"maximized": self.is_maximized()})

    def _initial_scan(self):
        self.library.scan(self.config.library_roots())
        self.emit("library_changed")
        self.genres.start()
        self.covers.start()
        self.loudness.start()
        self.lyrics.start()
        engine.check_for_update(self.on_engine_update)
        journal.start_daily_backups(config.DB_PATH)
        self.updater.start_periodic()
        self.social.start()
        threading.Thread(target=self._auto_update, daemon=True, name="mise-a-jour-auto").start()

    def _notify_friend(self, text):
        """Nouvelle d'un ami (partage, reaction, invitation) : bulle dans Audora + notification Windows."""
        self.emit("toast", {"message": text})
        if self._tray is not None:
            try:
                self._tray.notify(text, APP_TITLE)
            except Exception:
                pass

    def _idle_for_update(self):
        """Personne n'utilise Audora : ni musique, ni telechargement, ni fenetre en cours d'utilisation."""
        if self.downloads.active_count() or self.folder_move_lock.locked() or self.updater.installing:
            return False
        try:
            playing = self.window.evaluate_js("typeof media !== 'undefined' && !media.paused")
        except Exception:
            return False
        if playing:
            return False
        if self._title_bar is None:
            return True
        user32 = ctypes.windll.user32
        hwnd = self._title_bar.hwnd
        if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
            return True  # cache pres de l'horloge, ou reduit

        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]
        info = LASTINPUTINFO(ctypes.sizeof(LASTINPUTINFO), 0)
        user32.GetLastInputInfo(ctypes.byref(info))
        idle_seconds = (ctypes.windll.kernel32.GetTickCount() - info.dwTime) / 1000
        return idle_seconds > 600  # fenetre ouverte mais PC inutilise depuis 10 min

    def _auto_update(self):
        """Installe la nouvelle version tout seul, au premier moment ou personne n'utilise Audora."""
        time.sleep(120)  # jamais juste apres le lancement
        while True:
            try:
                if (updater_enabled() and self.config.get("auto_update") is not False
                        and self.updater.available and self._idle_for_update()):
                    journal.log.info("Mise a jour automatique vers %s", self.updater.available["version"])
                    if self.updater.install(self.quit, silent=True, relaunch_args=startup.STARTUP_FLAG):
                        return
            except Exception:
                journal.log.exception("Mise a jour automatique impossible")
                time.sleep(3600)  # on reessaiera plus tard ; le bouton "Installer" reste la
            time.sleep(300)

    def _on_update_found(self, info):
        self.emit("app_update", {"version": info["version"], "notes": info["notes"]})
        # Notification Windows, une seule fois par version (utile quand Audora est cache pres de l'horloge).
        if self.config.get("update_notified") != info["version"] and self._tray is not None:
            self.config.set("update_notified", info["version"])
            try:
                self._tray.notify(f"Audora {info['version']} est disponible. Ouvre Audora pour l'installer.", APP_TITLE)
            except Exception:
                pass

    def on_engine_update(self):
        self.emit("engine", engine.status())

    def restart(self):
        """Relance Audora (nouveau moteur YouTube) : la file de telechargement est sauvegardee."""
        program, args = config.launcher()
        subprocess.Popen(f'"{program}" {args}--restarted', close_fds=True,
                         creationflags=getattr(subprocess, "DETACHED_PROCESS", 0))
        self.quit()

    # --- Lancement ---

    def run(self):
        if not _webview2_installed():
            _explain_missing_webview2()
            return
        server = start_server(self, config.BRIDGE_PORT)
        if server is None:
            # Deja ouvert : on l'affiche (sauf au demarrage du PC, ou on reste discret).
            if not _RESTARTED and (_START_MINIMIZED or _post_to_running_instance("/focus")):
                return
            # Le port est sans doute encore tenu par l'Audora qui vient de se fermer
            # (redemarrage, mise a jour) : on lui laisse quelques secondes pour le liberer.
            for _ in range(20):
                time.sleep(0.5)
                server = start_server(self, config.BRIDGE_PORT)
                if server is not None:
                    break
            else:
                # Pris par autre chose : on demarre quand meme, sans le pont pour l'extension.
                server = start_server(self, 0)
        self.bridge_enabled = server.server_address[1] == config.BRIDGE_PORT
        port = server.server_address[1]

        self._ui_url = f"http://127.0.0.1:{port}/"
        self.mini = MiniPlayer(self, self.config, self._ui_url)
        self.window = webview.create_window(
            APP_TITLE, html=_BOOT_HTML, js_api=Api(self),
            width=1280, height=820, min_size=(960, 620), background_color=BG_COLOR,
            hidden=_START_MINIMIZED,  # au demarrage du PC : directement dans les icones cachees
        )
        self.window.events.closing += self._on_closing
        self.window.events.loaded += self._on_loaded
        self.window.events.maximized += self._on_window_state
        self.window.events.restored += self._on_window_state
        self._start_tray()
        threading.Thread(target=self._initial_scan, daemon=True).start()
        threading.Thread(target=startup.refresh_autostart_command, daemon=True).start()
        threading.Thread(target=self._ensure_shortcut, daemon=True).start()
        if self.config.get("phone_sync"):
            self.phone.start()
        webview.start(private_mode=False, storage_path=config.WEBVIEW_STORAGE, icon=config.ICON_PATH)
        if self._tray is not None:
            self._tray.stop()


def main():
    set_app_id(APP_ID)
    try:
        App(_STARTUP_ACTION).run()
    except Exception:
        # Lance sans console (pythonw / .exe) : on garde une trace et on previent.
        os.makedirs(config.DATA_DIR, exist_ok=True)
        with open(os.path.join(config.DATA_DIR, "erreur.log"), "a", encoding="utf-8") as f:
            f.write(traceback.format_exc() + "\n")
        journal.log.critical("Audora n'a pas pu demarrer", exc_info=True)
        if sys.platform == "win32":
            ctypes.windll.user32.MessageBoxW(
                0, f"Audora n'a pas pu démarrer. Le détail est dans {os.path.join(config.DATA_DIR, 'erreur.log')}.", APP_TITLE, 0x10)
        raise


if __name__ == "__main__":
    main()
