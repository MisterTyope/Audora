"""Paroles synchronisees : choix de la bonne version et recalage sur notre fichier (coupe ou non)."""

from conftest import add_track
from core import lyrics

LRC = "[00:10.00] Premiere ligne\n[00:20.00] Deuxieme\n[01:00.50] Refrain"


def times(lrc):
    return [round(int(m) * 60 + float(s), 2) for m, s in lyrics._STAMP.findall(lrc)]


def fake_lrclib(monkeypatch, *versions):
    """versions : (duree, paroles synchronisees)."""
    results = [{"artistName": "Queen", "trackName": "Titre", "duration": d, "syncedLyrics": lrc,
                "plainLyrics": "texte"} for d, lrc in versions]
    monkeypatch.setattr(lyrics, "_search", lambda params: results)


def test_blanc_du_debut_coupe_les_paroles_avancent(library, tmp_path, monkeypatch):
    # Version officielle de 200 s ; notre fichier avait 3 s de blanc au debut, coupees (2,7 s).
    track = add_track(library, tmp_path, "Titre.mp3", artist="Queen", title="Titre")
    library._exec("UPDATE tracks SET duration = 197.3 WHERE id = ?", (track,))
    library.set_trim_state(track, "trimmed", cuts=[{"start": 0.0, "end": 2.7, "kind": "silence_start"}])
    fake_lrclib(monkeypatch, (200, LRC))
    found = lyrics.lyrics_for(library, track)
    assert times(found["synced"]) == [7.3, 17.3, 57.8]


def test_intro_du_clip_coupee_absente_des_paroles_rien_ne_bouge(library, tmp_path, monkeypatch):
    # Clip : 30 s d'intro parlee (coupee) + le morceau officiel de 200 s -> deja cale.
    track = add_track(library, tmp_path, "Titre.mp3", artist="Queen", title="Titre")
    library._exec("UPDATE tracks SET duration = 200 WHERE id = ?", (track,))
    library.set_trim_state(track, "trimmed", cuts=[{"start": 0.0, "end": 30.0, "kind": "music_offtopic"}])
    fake_lrclib(monkeypatch, (200, LRC))
    assert times(lyrics.lyrics_for(library, track)["synced"]) == [10.0, 20.0, 60.5]


def test_blanc_au_milieu_seules_les_lignes_d_apres_bougent(library, tmp_path, monkeypatch):
    track = add_track(library, tmp_path, "Titre.mp3", artist="Queen", title="Titre")
    library._exec("UPDATE tracks SET duration = 190 WHERE id = ?", (track,))
    library.set_trim_state(track, "trimmed", cuts=[{"start": 30.0, "end": 40.0, "kind": "silence"}])
    fake_lrclib(monkeypatch, (200, LRC))
    assert times(lyrics.lyrics_for(library, track)["synced"]) == [10.0, 20.0, 50.5]


def test_la_version_de_la_bonne_duree_est_choisie(library, tmp_path, monkeypatch):
    track = add_track(library, tmp_path, "Titre.mp3", artist="Queen", title="Titre")  # 180 s
    fake_lrclib(monkeypatch, (185, "[00:05.00] Clip"), (181, "[00:01.00] Album"))
    assert lyrics.lyrics_for(library, track)["synced"].endswith("Album")


def test_version_trop_differente_pas_de_synchro(library, tmp_path, monkeypatch):
    # 5 s d'ecart : les lignes seraient decalees, on affiche les paroles simples.
    track = add_track(library, tmp_path, "Titre.mp3", artist="Queen", title="Titre")
    fake_lrclib(monkeypatch, (185, LRC))
    found = lyrics.lyrics_for(library, track)
    assert found["synced"] is None and found["plain"] == "texte"


def test_decalage_manuel_garde_meme_apres_nouvelle_recherche(library, tmp_path, monkeypatch):
    track = add_track(library, tmp_path, "Titre.mp3", artist="Queen", title="Titre")
    fake_lrclib(monkeypatch, (180, LRC))
    lyrics.lyrics_for(library, track)
    before = library.lyrics_versions()[track]
    found = lyrics.set_offset(library, track, 1.5)
    assert times(found["synced"]) == [11.5, 21.5, 62.0] and found["offset"] == 1.5
    assert library.lyrics_versions()[track] >= before  # le telephone les reprend
    found = lyrics.lyrics_for(library, track, refresh=True)  # "Chercher a nouveau"
    assert found["offset"] == 1.5 and times(found["synced"])[0] == 11.5


def test_paroles_d_avant_la_mise_a_jour_reverifiees_une_fois(library, tmp_path, monkeypatch):
    track = add_track(library, tmp_path, "Titre.mp3", artist="Queen", title="Titre")
    library._exec("INSERT INTO lyrics (track_id, synced, plain, checked_at) VALUES (?, '[00:01.00] Vieux', 'x', 1)",
                  (track,))
    calls = []
    monkeypatch.setattr(lyrics, "_search", lambda params: calls.append(1) or [
        {"artistName": "Queen", "trackName": "Titre", "duration": 180, "syncedLyrics": LRC, "plainLyrics": "t"}])
    assert lyrics.lyrics_for(library, track)["synced"].startswith("[00:10.00]")
    lyrics.lyrics_for(library, track)
    assert len(calls) == 1
