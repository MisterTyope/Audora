"""Deplacement complet du dossier de la bibliotheque (Reglages > Deplacer)."""

import os

from conftest import add_track
from core import relocate


def test_tout_le_dossier_part_et_la_bibliotheque_suit(library, tmp_path):
    src, dst = tmp_path / "YouTube", tmp_path / "D" / "Musique"
    (src / "Queen").mkdir(parents=True)
    a = add_track(library, src / "Queen", "Bohemian.mp3")
    b = add_track(library, src, "Seul.mp3")
    (src / "notes.txt").write_text("a moi")  # meme ce qui n'est pas de la musique part
    library.record_play(a)
    playlist = library.create_playlist("Route", [a, b])

    plan = relocate.preview(str(src), str(dst))
    assert plan["error"] is None and plan["files"] == 3
    result = relocate.move_folder(library, str(src), str(dst))
    assert result == {"moved": 3, "failed": []}

    assert not src.exists()  # l'ancien dossier, vide, est retire
    assert (dst / "Queen" / "Bohemian.mp3").exists() and (dst / "notes.txt").exists()
    assert library.get_track_path(a) == os.path.normpath(str(dst / "Queen" / "Bohemian.mp3"))
    assert library._one("SELECT play_count FROM tracks WHERE id = ?", (a,))["play_count"] == 1  # ecoutes gardees
    assert next(p for p in library.list_playlists() if p["id"] == playlist)["track_ids"] == [a, b]
    # Un nouveau scan du nouveau dossier ne cree pas de doublons.
    assert library.scan([str(dst)]) == {"added": 0, "removed": 0}


def test_fichier_deja_present_a_l_arrivee_on_garde_les_deux(library, tmp_path):
    src, dst = tmp_path / "a", tmp_path / "b"
    src.mkdir(), dst.mkdir()
    add_track(library, src, "Titre.mp3")
    (dst / "Titre.mp3").write_bytes(b"autre")
    relocate.move_folder(library, str(src), str(dst))
    assert (dst / "Titre.mp3").read_bytes() == b"autre"
    assert (dst / "Titre (2).mp3").exists()


def test_le_dossier_videos_choisi_a_part_ne_bouge_pas(library, tmp_path):
    src, dst = tmp_path / "Musique", tmp_path / "Nouveau"
    (src / "Vidéos").mkdir(parents=True)
    add_track(library, src, "Titre.mp3")
    add_track(library, src / "Vidéos", "Clip.mp4", kind="video")
    relocate.move_folder(library, str(src), str(dst), skip=[str(src / "Vidéos")])
    assert (src / "Vidéos" / "Clip.mp4").exists() and (dst / "Titre.mp3").exists()


def test_destinations_impossibles_refusees(tmp_path):
    src = tmp_path / "Musique"
    src.mkdir()
    assert relocate.preview(str(src), str(src))["error"]
    assert relocate.preview(str(src), str(src / "dedans"))["error"]
    assert relocate.preview(str(src), str(tmp_path))["error"]
    assert relocate.preview(str(tmp_path / "absent"), str(tmp_path / "x"))["error"]


def test_fichier_ouvert_reste_a_l_ancien_endroit(library, tmp_path):
    src, dst = tmp_path / "a", tmp_path / "b"
    src.mkdir()
    add_track(library, src, "Ouvert.mp3")
    add_track(library, src, "Libre.mp3")
    with open(src / "Ouvert.mp3", "rb"):  # en cours de lecture : Windows refuse de le deplacer
        result = relocate.move_folder(library, str(src), str(dst))
    assert result["moved"] == 1 and len(result["failed"]) == 1
    assert os.listdir(dst) == ["Libre.mp3"]  # pas de copie en double a l'arrivee
    for track in library.list_tracks():
        assert os.path.exists(library.get_track_path(track["id"]))  # tout reste lisible


def test_vers_un_autre_disque_copie_puis_suppression(library, tmp_path, monkeypatch):
    monkeypatch.setattr(relocate, "_same_drive", lambda a, b: False)  # comme vers D: ou une cle USB
    src, dst = tmp_path / "a", tmp_path / "b"
    src.mkdir()
    track = add_track(library, src, "Titre.mp3")
    add_track(library, src, "Ouvert.mp3")
    with open(src / "Ouvert.mp3", "rb"):
        result = relocate.move_folder(library, str(src), str(dst))
    assert result["moved"] == 1
    assert sorted(os.listdir(dst)) == ["Titre.mp3"]  # ni doublon ni morceau de copie
    assert (src / "Ouvert.mp3").exists() and not (src / "Titre.mp3").exists()
    assert library.get_track_path(track) == os.path.normpath(str(dst / "Titre.mp3"))
