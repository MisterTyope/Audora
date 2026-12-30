"""Amis : s'envoyer des musiques et ecouter ensemble, entre Audora de maisons differentes.

Relais : ntfy.sh, service libre et gratuit de messages. N'y passent que des messages chiffres
(AES-256-GCM) : references YouTube des titres, reactions, commandes de lecture. Jamais de
fichiers de musique : chacun ecoute ou telecharge de son cote.

Chaque paire d'amis a une cle secrete, et un canal ("topic") qui en est derive : personne
d'autre ne peut le trouver ni lire ce qui y passe. Une seance d'ecoute a sa propre cle et son
canal, transmis aux invites par leur canal d'amis. Seul celui qui lance la seance la pilote.

Devenir amis : l'un cree un code (10 caracteres, valable 15 minutes), l'autre le saisit. Le code
sert a trouver et dechiffrer un message depose sur le relais, qui contient la cle de l'amitie.
"""

import base64
import hashlib
import json
import logging
import os
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import config
from .fileutil import replace_patiently

log = logging.getLogger("audora")

RELAY = "https://ntfy.sh"
STATE_PATH = os.path.join(config.DATA_DIR, "amis.json")
MESSAGE_TTL = 12 * 3600         # duree de conservation des messages par le relais (fixee par ntfy.sh)
INVITE_TTL = 15 * 60            # code d'ami pas utilise a temps : l'invitation s'annule
SESSION_INVITE_TTL = 15 * 60    # invitation a une seance pas acceptee a temps : elle disparait
STATE_MAX_AGE = 120             # commande de lecture plus ancienne : ignoree (rattrapage)
DAILY_LIMIT = 250               # messages par jour et par connexion internet sur ntfy.sh (sans compte)
LIMIT_MESSAGE = ("Le relais des Amis (ntfy.sh) a atteint sa limite du jour : 250 messages par connexion "
                 "internet. Partages et écoute ensemble reprennent demain.")
HEARTBEAT = 300                 # l'hote rappelle ou il en est (petits ecarts) ; rare : 250 messages/jour sur ntfy.sh
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # sans 0/O ni 1/I : rien a confondre
REACTIONS = {"like", "dislike", "downloaded"}
EMOJIS = ["❤️", "🔥", "😂", "😍", "👏", "🎶"]
MAX_ITEMS = 200
MAX_RECAPS = 30
RECAP_MAX_CHARS = 2600  # un message ntfy.sh fait au plus 4 Ko, chiffrement compris


def _b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def topic_for(secret):
    return "audora-" + hashlib.sha256(b"audora-topic|" + secret).hexdigest()[:40]


def key_for(secret):
    return hashlib.sha256(b"audora-key|" + secret).digest()


def normalize_code(code):
    return "".join(c for c in (code or "").upper() if c in CODE_ALPHABET)


def invite_topic(code):
    return "audora-i-" + hashlib.sha256(b"audora-invite|" + normalize_code(code).encode()).hexdigest()[:40]


def invite_key(code):
    return hashlib.sha256(b"audora-invite-key|" + normalize_code(code).encode()).digest()


def seal(key, payload):
    nonce = secrets.token_bytes(12)
    return _b64(nonce + AESGCM(key).encrypt(nonce, json.dumps(payload, ensure_ascii=False).encode(), None))


def unseal(key, text):
    """Message dechiffre, ou None (autre cle, message abime ou trafique)."""
    try:
        raw = _unb64(text.strip())
        return json.loads(AESGCM(key).decrypt(raw[:12], raw[12:], None))
    except Exception:
        return None


class RelayLimit(Exception):
    """ntfy.sh refuse : limite de messages du jour atteinte."""


class Relay:
    """Acces a ntfy.sh (remplace par un faux relais dans les tests)."""

    def publish(self, topic, text):
        request = urllib.request.Request(f"{RELAY}/{topic}", data=text.encode(), method="POST",
                                         headers={"User-Agent": "Audora", "Title": "Audora"})
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                response.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                raise RelayLimit(LIMIT_MESSAGE) from None
            raise

    def poll(self, topic):
        with urllib.request.urlopen(f"{RELAY}/{topic}/json?poll=1&since=all", timeout=20) as response:
            return [json.loads(line) for line in response.read().decode().splitlines() if line.strip()]

    def stream(self, topics, since):
        """Messages en direct ; s'arrete quand la connexion tombe."""
        url = f"{RELAY}/{','.join(topics)}/json?since={urllib.parse.quote(str(since))}"
        response = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Audora"}), timeout=120)
        try:
            for line in response:
                if line.strip():
                    yield json.loads(line)
        finally:
            response.close()


class Social:
    def __init__(self, emit, notify=lambda text: None, relay=None, path=None, default_name="Moi"):
        self._emit = emit
        self._notify = notify
        self._relay = relay or Relay()
        self._path = path or STATE_PATH
        self._lock = threading.RLock()
        self._wake = threading.Event()
        self._running = False
        self._generation = 0  # change a chaque nouvelle liste de canaux
        self.session = None       # seance en cours (hote ou invite)
        self._last_state = None   # dernier etat envoye (hote)
        self._last_beat = 0
        self.data = self._load(default_name)

    # --- Donnees ---

    def _load(self, default_name):
        try:
            with open(self._path, encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = {}
        data.setdefault("me", {"id": secrets.token_hex(8), "name": default_name, "aliases": []})
        data.setdefault("device", secrets.token_hex(8))
        for key in ("friends", "inbox", "sent", "session_invites", "recaps"):
            data.setdefault(key, [])
        data.setdefault("since", 0)  # heure du dernier message recu (rattrapage apres une coupure)
        data.setdefault("seen", [])   # derniers messages traites : jamais deux fois le meme
        return data

    def _save(self):
        with self._lock:
            os.makedirs(os.path.dirname(self._path), exist_ok=True)
            tmp = self._path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.data, f, ensure_ascii=False, indent=1)
            replace_patiently(tmp, self._path)  # fichier tenu un instant par Windows : on reessaie

    def _friend(self, fid):
        return next((f for f in self.data["friends"] if f["id"] == fid), None)

    def _my_ids(self):
        me = self.data["me"]
        return {me["id"], *me.get("aliases", [])}

    def _expire_invites(self):
        """Code d'ami pas utilise a temps : l'invitation s'annule (une minute de marge pour la reponse)."""
        with self._lock:
            limit = time.time() - INVITE_TTL - 60
            kept = [f for f in self.data["friends"] if f.get("confirmed") or f.get("added", 0) > limit]
            if len(kept) != len(self.data["friends"]):
                self.data["friends"] = kept
                self._save()
                return True
        return False

    def state(self):
        """Ce que l'interface affiche (jamais les cles)."""
        self._expire_invites()
        with self._lock:
            now = time.time()
            friends = [{"id": f["id"], "name": f.get("name") or "", "confirmed": f.get("confirmed", False),
                        "code": f.get("code") if not f.get("confirmed") else None,
                        "expires": None if f.get("confirmed") else f.get("added", now) + INVITE_TTL} for f in self.data["friends"]]
            session = None
            if self.session:
                s = self.session
                session = {"sid": s["sid"], "host": s["host"], "host_name": s.get("host_name", ""),
                           "members": sorted(s.get("members", {}).values()), "state": s.get("state")}
            invites = [{"sid": i["sid"], "fid": i["fid"], "name": i.get("name", "")}
                       for i in self.data["session_invites"] if now - i["received"] < SESSION_INVITE_TTL]
            return {"me": {"name": self.data["me"]["name"]}, "friends": friends,
                    "inbox": self.data["inbox"][:MAX_ITEMS], "sent": self.data["sent"][:MAX_ITEMS],
                    "session": session, "session_invites": invites, "emojis": EMOJIS, "relay": self.relay_usage(),
                    "recaps": [{k: r[k] for k in ("mid", "from_name", "year", "received")} for r in self.data["recaps"]]}

    def set_name(self, name):
        name = " ".join((name or "").split())[:40]
        if not name:
            raise ValueError("Choisis un nom.")
        with self._lock:
            self.data["me"]["name"] = name
            self._save()
        return self.state()

    # --- Meme personne sur le PC et le telephone ---

    def export_for_phone(self):
        """Envoye au telephone par la synchro (canal chiffre et epingle) : memes amis, meme identite."""
        with self._lock:
            return {"me": dict(self.data["me"]),
                    "friends": [{k: f.get(k) for k in ("id", "name", "secret", "confirmed", "code")} for f in self.data["friends"]],
                    "removed": list(self.data.get("removed_friends", []))}

    def merge_from_phone(self, data):
        """Amis ajoutes (ou retires) sur le telephone."""
        if not isinstance(data, dict):
            return
        changed = False
        with self._lock:
            removed = set(self.data.get("removed_friends", []))
            for fid in data.get("removed") or []:
                if self._friend(fid):
                    self.data["friends"] = [f for f in self.data["friends"] if f["id"] != fid]
                    removed.add(fid)
                    changed = True
            for f in data.get("friends") or []:
                if not isinstance(f, dict) or not f.get("id") or not f.get("secret") or f["id"] in removed:
                    continue
                mine = self._friend(f["id"])
                if mine is None:
                    self.data["friends"].append({"id": str(f["id"]), "name": str(f.get("name") or "")[:40],
                                                 "secret": str(f["secret"]), "confirmed": bool(f.get("confirmed")),
                                                 "code": f.get("code"), "added": time.time()})
                    changed = True
                elif f.get("confirmed") and not mine.get("confirmed"):
                    mine["confirmed"] = True
                    mine.pop("code", None)
                    mine["name"] = mine.get("name") or str(f.get("name") or "")[:40]
                    changed = True
            phone_id = data.get("me_id")
            if phone_id and phone_id not in self._my_ids():
                self.data["me"].setdefault("aliases", []).append(str(phone_id))
                changed = True
            self.data["removed_friends"] = sorted(removed)[-200:]
            if changed:
                self._save()
        if changed:
            self._changed(restart=True)

    # --- Envoi ---

    def _envelope(self, kind, **fields):
        me = self.data["me"]
        return {"v": 1, "type": kind, "from": me["id"], "dev": self.data["device"], "name": me["name"],
                "t": int(time.time() * 1000), **fields}

    def _publish(self, topic, text):
        """Envoi au relais, compte par jour (ntfy.sh : 250 messages par jour et par connexion)."""
        today = time.strftime("%Y-%m-%d")
        with self._lock:
            usage = self.data.get("relay_usage") or {}
            if usage.get("day") != today:
                usage = {"day": today, "count": 0, "limited": False}
            self.data["relay_usage"] = usage
        try:
            self._relay.publish(topic, text)
        except RelayLimit:
            with self._lock:
                first = not usage["limited"]
                usage["limited"] = True
                self._save()
            if first:
                self._emit("toast", {"message": LIMIT_MESSAGE})
                self._changed()
            raise
        with self._lock:
            usage["count"] += 1
            self._save()

    def relay_usage(self):
        usage = self.data.get("relay_usage") or {}
        if usage.get("day") != time.strftime("%Y-%m-%d"):
            return {"count": 0, "limit": DAILY_LIMIT, "limited": False}
        return {"count": usage.get("count", 0), "limit": DAILY_LIMIT, "limited": bool(usage.get("limited"))}

    def _send(self, secret, kind, **fields):
        self._publish(topic_for(secret), seal(key_for(secret), self._envelope(kind, **fields)))

    def _send_friend(self, fid, kind, **fields):
        friend = self._friend(fid)
        if not friend:
            raise ValueError("Ami inconnu.")
        self._send(_unb64(friend["secret"]), kind, **fields)

    # --- Devenir amis ---

    def create_invite(self):
        """Code a donner a un ami (valable 15 minutes)."""
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(10))
        secret = secrets.token_bytes(32)
        fid = secrets.token_hex(8)
        me = self.data["me"]
        self._publish(invite_topic(code), seal(invite_key(code), {
            "secret": _b64(secret), "fid": fid, "name": me["name"], "person": me["id"], "t": time.time()}))
        pretty = f"{code[:5]}-{code[5:]}"
        with self._lock:
            self.data["friends"].append({"id": fid, "name": "", "secret": _b64(secret), "confirmed": False,
                                         "code": pretty, "added": time.time()})
            self._save()
        self._changed(restart=True)
        return pretty

    def join_invite(self, code):
        if len(normalize_code(code)) != 10:
            raise ValueError("Le code fait 10 caractères (ex. ABCDE-FGH23).")
        found = None
        for message in self._relay.poll(invite_topic(code)):
            if message.get("event") == "message":
                found = unseal(invite_key(code), message.get("message", "")) or found
        if not found or time.time() - found.get("t", 0) > INVITE_TTL:
            raise ValueError("Code inconnu ou expiré : demande un nouveau code (il est valable 15 minutes).")
        if found.get("person") in self._my_ids():
            raise ValueError("C'est ton propre code : envoie-le à ton ami.")
        with self._lock:
            if self._friend(found["fid"]) or any(f["secret"] == found["secret"] for f in self.data["friends"]):
                raise ValueError("Vous êtes déjà amis.")
            self.data["friends"].append({"id": found["fid"], "name": found.get("name") or "Ami", "secret": found["secret"],
                                         "confirmed": True, "added": time.time()})
            self._save()
        self._send_friend(found["fid"], "hello")
        self._changed(restart=True)
        return found.get("name") or "Ami"

    def remove_friend(self, fid):
        with self._lock:
            self.data["friends"] = [f for f in self.data["friends"] if f["id"] != fid]
            self.data["removed_friends"] = (self.data.get("removed_friends", []) + [fid])[-200:]
            self._save()
        self._changed(restart=True)

    # --- Partager un titre ---

    @staticmethod
    def _clean_track(track):
        track = track or {}
        video = str(track.get("yt") or "")
        if not (6 <= len(video) <= 20 and all(c.isalnum() or c in "-_" for c in video)):
            video = ""
        return {"yt": video, "title": str(track.get("title") or "")[:200], "artist": str(track.get("artist") or "")[:200],
                "duration": float(track.get("duration") or 0)}

    def share(self, fids, track, note=""):
        track = self._clean_track(track)
        if not track["title"]:
            raise ValueError("Titre inconnu.")
        fids = [fid for fid in fids if (self._friend(fid) or {}).get("confirmed")]
        if not fids:
            raise ValueError("Choisis au moins un ami.")
        mid = secrets.token_hex(8)
        note = str(note or "")[:280]
        for fid in fids:
            self._send_friend(fid, "share", mid=mid, track=track, note=note)
        with self._lock:
            self.data["sent"].insert(0, {"mid": mid, "fids": fids, "track": track, "note": note,
                                         "sent": time.time(), "reactions": {}})
            del self.data["sent"][MAX_ITEMS:]
            self._save()
        self._changed()
        return mid

    def share_recap(self, fids, recap):
        """Envoie son recap de l'annee (deja resume : web/shared/stats.js, compactRecap)."""
        if not isinstance(recap, dict) or not recap.get("year"):
            raise ValueError("Récap inconnu.")
        if len(json.dumps(recap, ensure_ascii=False)) > RECAP_MAX_CHARS:
            raise ValueError("Ce récap est trop long pour être envoyé.")
        fids = [fid for fid in fids if (self._friend(fid) or {}).get("confirmed")]
        if not fids:
            raise ValueError("Choisis au moins un ami.")
        mid = secrets.token_hex(8)
        for fid in fids:
            self._send_friend(fid, "recap", mid=mid, recap=recap)
        return mid

    def recap(self, mid):
        """Recap recu d'un ami (pour le regarder en story)."""
        with self._lock:
            item = next((r for r in self.data["recaps"] if r["mid"] == mid), None)
            return dict(item) if item else None

    def react(self, mid, value):
        if value not in REACTIONS:
            raise ValueError("Réaction inconnue.")
        with self._lock:
            item = next((i for i in self.data["inbox"] if i["mid"] == mid), None)
            if not item:
                raise ValueError("Ce partage n'existe plus.")
            item["status"] = value
            self._save()
        self._send_friend(item["fid"], "reaction", mid=mid, value=value)
        self._changed()

    def dismiss(self, mid):
        with self._lock:
            self.data["inbox"] = [i for i in self.data["inbox"] if i["mid"] != mid]
            self._save()
        self._changed()

    # --- Ecouter ensemble ---

    def start_session(self, fids):
        fids = [fid for fid in fids if (self._friend(fid) or {}).get("confirmed")]
        if not fids:
            raise ValueError("Choisis au moins un ami.")
        if self.session:
            raise ValueError("Une séance est déjà en cours.")
        key = secrets.token_bytes(32)
        sid = secrets.token_hex(8)
        with self._lock:
            self.session = {"sid": sid, "host": True, "key": _b64(key), "members": {}, "invited": fids,
                            "host_name": self.data["me"]["name"]}
        for fid in fids:
            self._send_friend(fid, "session_invite", sid=sid, key=_b64(key))
        self._changed(restart=True)
        return self.state()

    def invite_to_session(self, fids):
        s = self.session
        if not s or not s["host"]:
            raise ValueError("Lance d'abord une séance.")
        for fid in fids:
            if (self._friend(fid) or {}).get("confirmed") and fid not in s["invited"]:
                s["invited"].append(fid)
                self._send_friend(fid, "session_invite", sid=s["sid"], key=s["key"])
        self._changed()

    def join_session(self, sid):
        with self._lock:
            invite = next((i for i in self.data["session_invites"] if i["sid"] == sid), None)
            if not invite:
                raise ValueError("Cette séance est terminée.")
            if self.session:
                self.leave_session()
            self.session = {"sid": sid, "host": False, "key": invite["key"], "fid": invite["fid"],
                            "host_name": invite.get("name", ""), "members": {}, "state": None}
        self._changed(restart=True)
        self._session_send("join")
        return self.state()

    def leave_session(self):
        """Invite : quitte la seance. Hote : y met fin pour tout le monde."""
        s = self.session
        if not s:
            return self.state()
        try:
            if s["host"]:
                self._session_send("end")
                for fid in s["invited"]:
                    try:
                        self._send_friend(fid, "session_end", sid=s["sid"])
                    except Exception:
                        pass
            else:
                self._session_send("leave")
        except Exception as exc:
            log.warning("Seance : depart non transmis (%s)", exc)
        with self._lock:
            self.session = None
            self._last_state = None
            self.data["session_invites"] = [i for i in self.data["session_invites"] if i["sid"] != s["sid"]]
            self._save()
        self._changed(restart=True)
        return self.state()

    def _session_send(self, kind, **fields):
        s = self.session
        if s:
            secret = _unb64(s["key"])
            self._publish(topic_for(secret), seal(key_for(secret), {**self._envelope(kind, **fields), "sid": s["sid"]}))

    def host_update(self, state):
        """L'hote a lance, mis en pause, avance ou change de titre : tout le monde suit."""
        s = self.session
        if not s or not s["host"]:
            return
        track = self._clean_track((state or {}).get("track"))
        payload = {"track": track if track["title"] else None, "pos": max(0.0, float(state.get("pos") or 0)),
                   "playing": bool(state.get("playing"))}
        self._last_state = payload
        self._last_beat = time.time()
        self._session_send("state", **payload)

    def _current_state(self):
        """Dernier etat de l'hote, avance du temps ecoule depuis."""
        state = dict(self._last_state)
        if state["playing"]:
            state["pos"] += time.time() - self._last_beat
        return state

    def send_emoji(self, emoji):
        if emoji not in EMOJIS or not self.session:
            return
        self._session_send("emoji", value=emoji)
        self._emit("social_emoji", {"name": self.data["me"]["name"], "value": emoji, "me": True})

    # --- Reception ---

    def handle(self, topic, text, message_time=None):
        """Un message arrive du relais (sur un canal d'amis ou de seance)."""
        with self._lock:
            keys = {topic_for(_unb64(f["secret"])): ("friend", f) for f in self.data["friends"]}
            if self.session:
                keys[topic_for(_unb64(self.session["key"]))] = ("session", None)
        where, friend = keys.get(topic, (None, None))
        if where is None:
            return
        secret = _unb64(friend["secret"]) if friend else _unb64(self.session["key"])
        msg = unseal(key_for(secret), text)
        if not msg or msg.get("v") != 1:
            return
        if msg.get("dev") == self.data["device"]:
            return  # notre propre message
        mine = msg.get("from") in self._my_ids()  # envoye depuis notre autre appareil (PC <-> telephone)
        age = time.time() - (msg.get("t") or 0) / 1000
        if where == "session":
            self._on_session(msg, age, mine)
        else:
            self._on_friend(friend, msg, age, mine)

    def _on_friend(self, friend, msg, age, mine):
        kind = msg.get("type")
        if not mine and msg.get("name") and msg["name"] != friend.get("name"):
            with self._lock:
                friend["name"] = str(msg["name"])[:40]
                self._save()
        name = friend.get("name") or "Ton ami"
        if kind == "hello" and not mine:
            with self._lock:
                was = friend.get("confirmed")
                friend["confirmed"] = True
                friend.pop("code", None)
                self._save()
            if not was:
                self._notify(f"{name} a accepté ton invitation : vous êtes amis sur Audora.")
        elif kind == "recap":
            recap, mid = msg.get("recap"), str(msg.get("mid") or "")
            if mine or not isinstance(recap, dict) or not str(recap.get("year") or "").isdigit():
                return
            with self._lock:
                if any(r["mid"] == mid for r in self.data["recaps"]):
                    return
                self.data["recaps"].insert(0, {"mid": mid, "fid": friend["id"], "from_name": name,
                                               "year": int(recap["year"]), "recap": recap, "received": time.time()})
                del self.data["recaps"][MAX_RECAPS:]
                self._save()
            if age < MESSAGE_TTL:
                self._notify(f"{name} t'envoie son récap {int(recap['year'])} !")
        elif kind == "share":
            track = self._clean_track(msg.get("track"))
            mid = str(msg.get("mid") or "")
            with self._lock:
                if mine:  # partage fait depuis notre autre appareil : on le range dans "Envoyés"
                    if not any(i["mid"] == mid for i in self.data["sent"]):
                        self.data["sent"].insert(0, {"mid": mid, "fids": [friend["id"]], "track": track,
                                                     "note": msg.get("note", ""), "sent": msg["t"] / 1000, "reactions": {}})
                elif not any(i["mid"] == mid for i in self.data["inbox"]):
                    self.data["inbox"].insert(0, {"mid": mid, "fid": friend["id"], "from_name": name, "track": track,
                                                  "note": str(msg.get("note") or "")[:280], "received": time.time(),
                                                  "status": None})
                    del self.data["inbox"][MAX_ITEMS:]
                    if age < MESSAGE_TTL:
                        self._notify(f"{name} t'envoie « {track['title']} »{' (' + track['artist'] + ')' if track['artist'] else ''}.")
                else:
                    return
                self._save()
        elif kind == "reaction" and msg.get("value") in REACTIONS:
            with self._lock:
                if mine:  # reaction donnee depuis notre autre appareil
                    item = next((i for i in self.data["inbox"] if i["mid"] == msg.get("mid")), None)
                    if item:
                        item["status"] = msg["value"]
                else:
                    item = next((i for i in self.data["sent"] if i["mid"] == msg.get("mid")), None)
                    if not item:
                        return
                    item["reactions"][friend["id"]] = msg["value"]
                    word = {"like": "a aimé ❤️", "dislike": "n'a pas trop aimé", "downloaded": "a téléchargé"}[msg["value"]]
                    self._notify(f"{name} {word} « {item['track']['title']} ».")
                self._save()
        elif kind == "session_invite" and not mine and age < SESSION_INVITE_TTL:
            with self._lock:
                self.data["session_invites"] = [i for i in self.data["session_invites"] if i["sid"] != msg.get("sid")]
                self.data["session_invites"].insert(0, {"sid": str(msg.get("sid")), "key": str(msg.get("key")),
                                                        "fid": friend["id"], "name": name, "received": time.time()})
                self._save()
            self._notify(f"{name} t'invite à écouter de la musique ensemble : ouvre Audora > Amis.")
        elif kind == "session_end":
            with self._lock:
                self.data["session_invites"] = [i for i in self.data["session_invites"] if i["sid"] != msg.get("sid")]
                self._save()
        else:
            return
        self._changed()

    def _on_session(self, msg, age, mine):
        s = self.session
        if not s or msg.get("sid") != s["sid"] or mine:
            return
        kind = msg.get("type")
        name = str(msg.get("name") or "")[:40]
        if s["host"]:
            if kind == "join":
                s["members"][msg["from"]] = name
                if self._last_state:
                    self._session_send("state", **self._current_state())  # le nouveau venu se cale tout de suite
            elif kind == "leave":
                s["members"].pop(msg.get("from"), None)
            elif kind == "emoji" and msg.get("value") in EMOJIS:
                self._emit("social_emoji", {"name": name, "value": msg["value"]})
                return
            else:
                return
            self._changed()
            return
        if kind == "state" and age < STATE_MAX_AGE:
            state = {"track": msg.get("track"), "pos": float(msg.get("pos") or 0), "playing": bool(msg.get("playing")),
                     "at": msg["t"] / 1000}
            s["state"] = state
            self._emit("social_state", state)
        elif kind == "emoji" and msg.get("value") in EMOJIS:
            self._emit("social_emoji", {"name": name, "value": msg["value"]})
        elif kind == "end":
            with self._lock:
                self.session = None
                self.data["session_invites"] = [i for i in self.data["session_invites"] if i["sid"] != s["sid"]]
                self._save()
            self._emit("social_ended", {"name": s.get("host_name", "")})
            self._changed(restart=True)

    def _changed(self, restart=False):
        self._emit("social_changed", None)
        if restart:
            self._wake.set()

    # --- Ecoute du relais (fil a part) ---

    def topics(self):
        with self._lock:
            topics = [topic_for(_unb64(f["secret"])) for f in self.data["friends"]]
            if self.session:
                topics.append(topic_for(_unb64(self.session["key"])))
            return topics

    def start(self):
        if self._running:
            return
        self._running = True
        threading.Thread(target=self._listen, daemon=True, name="amis").start()
        threading.Thread(target=self._heartbeat, daemon=True, name="amis-seance").start()

    def _listen(self):
        """Une connexion au relais par liste de canaux. Quand la liste change (nouvel ami, seance),
        on en ouvre tout de suite une nouvelle : l'ancienne, ignoree, se ferme d'elle-meme
        (sous Windows, une connexion chiffree en attente ne se laisse pas couper)."""
        while True:
            topics = self.topics()
            self._generation += 1
            if topics:
                threading.Thread(target=self._stream, args=(self._generation, topics), daemon=True, name="amis-relais").start()
            self._wake.wait()
            self._wake.clear()

    def _stream(self, generation, topics):
        backoff = 5
        while generation == self._generation:
            since = int(self.data.get("since") or 0) or "12h"
            try:
                for event in self._relay.stream(topics, since):
                    if generation != self._generation:
                        return  # remplacee par une connexion plus recente
                    backoff = 5
                    if event.get("event") != "message":
                        continue
                    with self._lock:
                        if event.get("id") in self.data["seen"]:
                            continue
                        self.data["seen"] = (self.data["seen"] + [event.get("id")])[-300:]
                        self.data["since"] = max(int(self.data.get("since") or 0), int(event.get("time") or 0))
                    try:
                        self.handle(event.get("topic"), event.get("message", ""))
                    except Exception:
                        log.exception("Amis : message illisible")
                    self._save()
            except Exception as exc:
                if generation != self._generation:
                    return
                log.info("Amis : relais injoignable (%s), nouvel essai dans %d s", exc, backoff)
                end = time.time() + backoff
                while time.time() < end and generation == self._generation:
                    time.sleep(1)
                backoff = min(backoff * 2, 300)

    def _heartbeat(self):
        while True:
            time.sleep(5)
            if self._expire_invites():
                self._changed(restart=True)
            s = self.session
            if s and s["host"] and s["members"] and self._last_state and time.time() - self._last_beat > HEARTBEAT:
                try:
                    self.host_update(self._current_state())
                except Exception:
                    pass
