"""Lance une copie isolee d'Audora pour les tests (voir README.md)."""
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.path.join(HERE, "testdata")

if "--child" in sys.argv:
    sys.path.insert(0, ROOT)
    from core import config
    config.BRIDGE_PORT = 47940
    config.DATA_DIR = DATA  # journal, sauvegardes, moteur : jamais dans les vraies donnees
    config.DB_PATH = os.path.join(DATA, "library.db")
    config.CONFIG_PATH = os.path.join(DATA, "config.json")
    config.WEBVIEW_STORAGE = os.path.join(DATA, "webview")
    from core import startup
    startup.refresh_autostart_command = lambda: None  # ne jamais toucher au demarrage auto du vrai Audora
    startup.ensure_start_menu_shortcut = lambda app_id: None
    import app
    app.APP_ID = "Audora.Test"
    app.set_app_id("Audora.Test")
    app.App(None).run()
    sys.exit(0)

fresh = "--keep" not in sys.argv
if fresh:
    shutil.rmtree(DATA, ignore_errors=True)
os.makedirs(os.path.join(DATA, "musique"), exist_ok=True)
real_db = os.path.join(os.environ["LOCALAPPDATA"], "Audora", "library.db")
if fresh and os.path.exists(real_db):
    shutil.copy(real_db, os.path.join(DATA, "library.db"))
if fresh:
    with open(os.path.join(DATA, "config.json"), "w", encoding="utf-8") as f:
        json.dump({"library_folder": os.path.join(DATA, "musique"), "tray_hint_shown": True}, f)
env = dict(os.environ, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9223")
subprocess.Popen([sys.executable, os.path.abspath(__file__), "--child"], env=env, cwd=ROOT,
                 stdout=open(os.path.join(DATA, "sortie.log"), "w"), stderr=subprocess.STDOUT, creationflags=0x00000008)
print("copie de test lancee (port 47940, debogage 9223)")
