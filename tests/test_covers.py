"""Pochettes manquantes : secours iTunes et choix a la main (faux services, rien ne part sur internet)."""

import pytest

from core import genres


def fake_get(url):
    if "deezer" in url:
        return {"data": [{"title": "Le Boudin", "artist": {"name": "Musique de la Légion"},
                          "album": {"title": "Chants", "cover_xl": "https://e-cdns-images.dzcdn.net/b.jpg", "cover_medium": "https://e-cdns-images.dzcdn.net/m.jpg"}}]}
    return {"results": [
        {"artistName": "Autre", "trackName": "Pas ça", "collectionName": "X", "artworkUrl100": "https://is1.mzstatic.com/x/100x100bb.jpg"},
        {"artistName": "Chants militaires", "trackName": "Le Boudin (Remastered)", "collectionName": "Marches",
         "artworkUrl100": "https://is1.mzstatic.com/a/100x100bb.jpg"}]}


def test_itunes_secours_verifie_artiste_et_titre():
    assert genres.itunes_cover("Chants militaires", "Le Boudin", get=fake_get) == "https://is1.mzstatic.com/a/1000x1000bb.jpg"
    assert genres.itunes_cover("Chants militaires", "Inconnu", get=fake_get) is None


def test_choix_a_la_main_le_bon_artiste_d_abord(monkeypatch):
    monkeypatch.setattr(genres.time, "sleep", lambda s: None)
    found = genres.cover_candidates("Chants militaires", "Le Boudin", get=fake_get)
    assert found[0]["url"] == "https://is1.mzstatic.com/a/1000x1000bb.jpg"  # meme artiste
    assert {c["source"] for c in found} == {"Deezer", "iTunes"}
    assert len({c["url"] for c in found}) == len(found)


def test_pochette_seulement_depuis_deezer_ou_apple():
    for url in ("http://e-cdns-images.dzcdn.net/a.jpg", "https://evil.example/a.jpg", "https://dzcdn.net.evil.com/a.jpg", "file:///c:/x"):
        with pytest.raises(ValueError):
            genres.download_cover(url)
