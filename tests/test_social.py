"""Amis : invitations, partages, reactions et seances d'ecoute, avec un faux relais en memoire
(rien ne part sur internet)."""

import pytest

from core import social


class FakeRelay:
    """Relais partage par plusieurs Audora : les messages arrivent tout de suite a ceux qui ecoutent."""

    def __init__(self):
        self.store = {}      # topic -> [texte]
        self.clients = []
        self.published = []

    def connect(self, client):
        self.clients.append(client)
        return self

    def publish(self, topic, text):
        self.published.append((topic, text))
        self.store.setdefault(topic, []).append(text)
        for client in list(self.clients):
            if topic in client.topics():
                client.handle(topic, text)

    def poll(self, topic):
        return [{"event": "message", "message": t} for t in self.store.get(topic, [])]

    def close(self):
        pass


@pytest.fixture
def people(tmp_path):
    relay = FakeRelay()
    events = {"moi": [], "frere": [], "pote": []}
    notes = {"moi": [], "frere": [], "pote": []}

    def make(name):
        s = social.Social(lambda kind, data, n=name: events[n].append((kind, data)), notes[name].append,
                          relay=relay, path=str(tmp_path / f"{name}.json"), default_name=name.capitalize())
        relay.connect(s)
        return s
    return make("moi"), make("frere"), make("pote"), relay, events, notes


def befriend(a, b):
    code = a.create_invite()
    b.join_invite(code)


def test_devenir_amis_avec_un_code(people):
    moi, frere, _, relay, _, notes = people
    code = moi.create_invite()
    assert len(code) == 11 and code[5] == "-"
    assert moi.state()["friends"][0]["confirmed"] is False
    assert frere.join_invite(code.lower().replace("-", " ")) == "Moi"  # saisie approximative acceptee
    friend = moi.state()["friends"][0]
    assert (friend["name"], friend["confirmed"], friend["code"], friend["expires"]) == ("Frere", True, None, None)
    assert "Frere a accepté" in notes["moi"][0]
    # Rien de lisible ne passe par le relais.
    assert all("Frere" not in text and "Moi" not in text for _, text in relay.published)


def test_mauvais_code_ou_son_propre_code(people):
    moi, frere, _, _, _, _ = people
    with pytest.raises(ValueError, match="inconnu"):
        frere.join_invite("ABCDE-FGHJK")
    code = moi.create_invite()
    with pytest.raises(ValueError, match="propre code"):
        moi.join_invite(code)
    frere.join_invite(code)
    with pytest.raises(ValueError, match="déjà amis"):
        frere.join_invite(code)


def test_partage_puis_reaction(people):
    moi, frere, pote, _, _, notes = people
    befriend(moi, frere)
    befriend(moi, pote)
    fids = [f["id"] for f in moi.state()["friends"]]
    moi.share(fids, {"yt": "5NV6Rdv1a3I", "title": "Get Lucky", "artist": "Daft Punk", "duration": 248}, "Écoute ça !")
    item = frere.state()["inbox"][0]
    assert item["track"]["title"] == "Get Lucky" and item["note"] == "Écoute ça !" and item["from_name"] == "Moi"
    assert "Moi t'envoie « Get Lucky » (Daft Punk)." in notes["frere"]
    frere.react(item["mid"], "like")
    pote.react(pote.state()["inbox"][0]["mid"], "dislike")
    reactions = moi.state()["sent"][0]["reactions"]
    assert sorted(reactions.values()) == ["dislike", "like"]
    assert any("Frere a aimé" in n for n in notes["moi"])


def test_message_trafique_ou_d_un_inconnu_ignore(people):
    moi, frere, pote, relay, _, _ = people
    befriend(moi, frere)
    topic = moi.topics()[0]
    pote.handle(topic, relay.store[topic][-1])  # le pote n'a pas la cle : rien
    assert pote.state()["inbox"] == []
    before = len(frere.state()["inbox"])
    frere.handle(topic, relay.store[topic][-1][:-4] + "AAAA")  # message modifie en route
    assert len(frere.state()["inbox"]) == before


def test_seance_seul_l_hote_pilote(people):
    moi, frere, pote, _, events, _ = people
    befriend(moi, frere)
    befriend(moi, pote)
    moi.start_session([f["id"] for f in moi.state()["friends"]])
    invite = frere.state()["session_invites"][0]
    assert invite["name"] == "Moi"
    moi.host_update({"track": {"yt": "5NV6Rdv1a3I", "title": "Get Lucky", "artist": "Daft Punk"}, "pos": 12.5, "playing": True})
    frere.join_session(invite["sid"])
    # Le nouveau venu recoit tout de suite ou en est l'hote.
    state = frere.state()["session"]["state"]
    assert state["track"]["title"] == "Get Lucky" and state["pos"] == pytest.approx(12.5, abs=0.5) and state["playing"]
    assert moi.state()["session"]["members"] == ["Frere"]
    # Un invite ne peut pas piloter.
    frere.host_update({"track": {"title": "Autre"}, "pos": 0, "playing": True})
    assert frere.state()["session"]["state"]["track"]["title"] == "Get Lucky"
    frere.send_emoji("🔥")
    assert ("social_emoji", {"name": "Frere", "value": "🔥"}) in events["moi"]
    # L'hote arrete : tout le monde est prevenu, l'invitation du pote disparait.
    moi.leave_session()
    assert frere.state()["session"] is None
    assert pote.state()["session_invites"] == []


def test_partage_fait_depuis_mon_autre_appareil(people, tmp_path):
    moi, frere, _, relay, _, _ = people
    befriend(moi, frere)
    # Mon telephone : meme personne et memes amis, autre appareil.
    phone = social.Social(lambda *a: None, relay=relay, path=str(tmp_path / "tel.json"))
    phone.data["me"] = dict(moi.data["me"])
    phone.data["friends"] = [dict(f) for f in moi.data["friends"]]
    relay.connect(phone)
    phone.share([phone.data["friends"][0]["id"]], {"title": "Titre", "artist": "X"})
    assert moi.state()["sent"][0]["track"]["title"] == "Titre"   # visible aussi sur le PC
    assert moi.state()["inbox"] == []                              # pas recu comme un partage d'ami
    assert frere.state()["inbox"][0]["track"]["title"] == "Titre"


def test_invitations_annulees_apres_15_minutes(people, monkeypatch):
    moi, frere, pote, _, _, _ = people
    code = moi.create_invite()
    later = social.time.time() + 16 * 60
    monkeypatch.setattr(social.time, "time", lambda: later)
    with pytest.raises(ValueError, match="15 minutes"):
        frere.join_invite(code)
    assert moi.state()["friends"] == []  # le code pas utilise disparait


def test_invitation_a_une_seance_expire(people, monkeypatch):
    moi, frere, _, _, _, _ = people
    befriend(moi, frere)
    moi.start_session([moi.state()["friends"][0]["id"]])
    assert frere.state()["session_invites"]
    later = social.time.time() + 16 * 60
    monkeypatch.setattr(social.time, "time", lambda: later)
    assert frere.state()["session_invites"] == []


def test_limite_du_relais_comptee_et_signalee(tmp_path):
    from core import social as social_mod

    class Full:
        def __init__(self):
            self.n = 0

        def publish(self, topic, text):
            self.n += 1
            if self.n > 2:
                raise social_mod.RelayLimit(social_mod.LIMIT_MESSAGE)

    events = []
    relay = Full()
    s = social_mod.Social(lambda kind, payload: events.append((kind, payload)), relay=relay, path=str(tmp_path / "amis.json"))
    s.create_invite()
    s.create_invite()
    assert s.state()["relay"] == {"count": 2, "limit": 250, "limited": False}
    with pytest.raises(social_mod.RelayLimit):
        s.create_invite()
    with pytest.raises(social_mod.RelayLimit):
        s.create_invite()
    assert s.state()["relay"]["limited"]
    assert [p["message"] for k, p in events if k == "toast"] == [social_mod.LIMIT_MESSAGE]  # prevenu une seule fois



def test_recap_envoye_a_un_ami(people):
    moi, frere, _, _, _, notes = people
    befriend(moi, frere)
    recap = {"year": 2026, "seconds": 360000, "topArtists": [{"name": "Daft Punk", "seconds": 9000}]}
    mid = moi.share_recap([moi.state()["friends"][0]["id"]], recap)
    got = frere.state()["recaps"]
    assert [(r["mid"], r["from_name"], r["year"]) for r in got] == [(mid, "Moi", 2026)]
    assert frere.recap(mid)["recap"] == recap
    assert "Moi t'envoie son récap 2026 !" in notes["frere"]
    assert moi.state()["recaps"] == []  # pas chez celui qui l'envoie
    with pytest.raises(ValueError, match="trop long"):
        moi.share_recap([moi.state()["friends"][0]["id"]], {"year": 2026, "x": "a" * 5000})
