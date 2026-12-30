"""Suggestions "Tu aimeras peut-etre", avec un faux Deezer (rien ne part sur internet)."""

import datetime

import pytest

from core import suggestions


def fake_deezer(monkeypatch):
    monkeypatch.setattr(suggestions.time, "sleep", lambda s: None)
    artists = {"celine dion": 1}
    related = [(10 + i, name) for i, name in enumerate(
        ["Garou", "Lara Fabian", "Tina Arena", "Patrick Fiori", "Natasha St-Pier", "Isabelle Boulay", "Roch Voisine", "Hélène Ségara"])]
    tops = {aid: [{"title": f"{name} récent", "album": {"id": aid * 10 + 1, "title": "Nouveau"}, "preview": "p", "duration": 200},
                  {"title": f"{name} classique", "album": {"id": aid * 10 + 2, "title": "Ancien"}, "preview": "p", "duration": 210}]
            for aid, name in related}
    tops[10][0]["title"] = "Sous le vent"
    years = {aid * 10 + 1: "2024-01-01" for aid, _ in related} | {aid * 10 + 2: "1998-05-01" for aid, _ in related}
    years[777] = "2023-03-01"
    years[778] = "1996-03-25"
    calls = []

    def get(url):
        calls.append(url)
        path = url.split("api.deezer.com/", 1)[1]
        if path.startswith("search/artist"):
            return {"data": [{"id": 1, "name": "Céline Dion"}]}
        if path.startswith("search?"):  # titre de depart : une compilation recente, et l'original
            return {"data": [{"title": "Pour que tu m'aimes encore", "artist": {"name": "Céline Dion"}, "album": {"id": 777}},
                             {"title": "Pour que tu m'aimes encore", "artist": {"name": "Céline Dion"}, "album": {"id": 778}}]}
        if "/related" in path:
            return {"data": [{"id": aid, "name": name} for aid, name in related]}
        if "/top" in path:
            return {"data": tops[int(path.split("/")[1])]}
        if path.startswith("album/"):
            return {"release_date": years.get(int(path.split("/")[1]), "")}
        raise AssertionError(path)
    return get, calls


class Lib:
    def list_tracks(self):
        return [{"artist": "Garou", "title": "Sous le vent"}]


def test_artistes_similaires_sans_ce_qu_on_a_deja(monkeypatch, tmp_path):
    get, _ = fake_deezer(monkeypatch)
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    page1 = s.for_artist("Céline Dion")
    assert len(page1) == 5
    assert page1[0] == {"id": None, "title": "Garou classique", "artist": "Garou", "album": "Ancien", "duration": 210,
                        "cover": "", "preview": "p", "year": None}  # "Sous le vent" : deja dans la bibliotheque
    page2 = s.for_artist("Céline Dion", page=1)
    assert {x["artist"] for x in page1}.isdisjoint({x["artist"] for x in page2})  # jamais deux fois le meme


def test_meme_epoque_et_annee_d_origine(monkeypatch, tmp_path):
    get, _ = fake_deezer(monkeypatch)
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    year = s.seed_year("Céline Dion", "Pour que tu m'aimes encore")
    assert year == 1996  # l'original, pas la compilation de 2023
    picks = s.for_artist("Céline Dion", year)
    assert all(p["year"] == 1998 and p["title"].endswith("classique") for p in picks)


def test_pas_interesse_retenu(monkeypatch, tmp_path):
    get, _ = fake_deezer(monkeypatch)
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    first = s.for_artist("Céline Dion")[0]
    s.dismiss(first["artist"], first["title"])
    again = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)  # Audora relance
    assert first["title"] not in [x["title"] for x in again.for_artist("Céline Dion")]


def test_accueil_mélange_sans_doublon_et_peu_de_requetes(monkeypatch, tmp_path):
    get, calls = fake_deezer(monkeypatch)
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    home = s.for_home(["Céline Dion", "Céline Dion"])
    assert len(home) == 5 and len({(x["artist"], x["title"]) for x in home}) == 5
    before = len(calls)
    s.for_artist("Céline Dion")  # deja demande : rien de plus a Deezer
    assert len(calls) == before


def test_mix_de_la_semaine_stable_puis_renouvele_le_lundi(monkeypatch, tmp_path):
    get, calls = fake_deezer(monkeypatch)
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    monday = suggestions.datetime.datetime(2027, 1, 4, 10).timestamp()
    first = s.weekly(["Céline Dion"], now=monday)
    assert first["week"] == "2027-01-04" and len(first["items"]) == 8  # les 8 artistes proches du faux Deezer
    asked = len(calls)
    friday = s.weekly(["Céline Dion"], now=monday + 4 * 86400)
    assert friday["items"] == first["items"] and len(calls) == asked  # meme mix, rien redemande
    s.dismiss(first["items"][0]["artist"], first["items"][0]["title"])
    assert len(s.weekly(["Céline Dion"], now=monday + 4 * 86400)["items"]) == 7  # refuse : retire du mix
    assert s.weekly(["Céline Dion"], now=monday + 7 * 86400)["week"] == "2027-01-11"


def test_deja_chez_moi_malgre_les_variantes_d_ecriture(monkeypatch, tmp_path):
    get, _ = fake_deezer(monkeypatch)

    class MyLib:
        tracks = [{"artist": "Garou", "title": "Garou classique - Remasterisé 2012"},   # " - ..." en plus
                  {"artist": "Lara Fabiàn", "title": "Lara Fabian classique (Clip officiel)"}]  # accent different
        def list_tracks(self):
            return self.tracks
    lib = MyLib()
    s = suggestions.Suggestions(lib, path=str(tmp_path / "s.json"), get=get)
    titles = [x["title"] for x in s.for_artist("Céline Dion")]
    assert "Garou classique" not in titles and "Lara Fabian classique" not in titles
    assert "Sous le vent" in titles  # Garou : un autre de ses titres est propose a la place
    # Telecharge entre-temps : retire meme des suggestions gardees en memoire.
    lib.tracks = lib.tracks + [{"artist": "Tina Arena", "title": "Tina Arena classique"}]
    assert "Tina Arena classique" not in [x["title"] for x in s.for_artist("Céline Dion")]


def test_garde_jamais_repropose_meme_avant_la_fin_du_telechargement(monkeypatch, tmp_path):
    get, _ = fake_deezer(monkeypatch)
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    first = s.for_artist("Céline Dion")[0]
    s.keep(first["artist"], first["title"])
    s2 = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)  # Audora relance
    assert first["title"] not in [x["title"] for x in s2.for_artist("Céline Dion")]


def test_refus_annule_et_liste_des_titres_refuses(monkeypatch, tmp_path):
    get, _ = fake_deezer(monkeypatch)
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    first, second = s.for_artist("Céline Dion")[:2]
    s.dismiss(first["artist"], first["title"], first)
    s.dismiss(second["artist"], second["title"], second)
    assert [x["title"] for x in s.dismissed()] == [second["title"], first["title"]]  # le plus recent d'abord
    s.undismiss(first["artist"], first["title"])  # erreur de manip
    again = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    assert [x["title"] for x in again.dismissed()] == [second["title"]]
    titles = [x["title"] for x in again.for_artist("Céline Dion")]
    assert first["title"] in titles and second["title"] not in titles
    s.keep(first["artist"], first["title"])
    s.unkeep(first["artist"], first["title"])  # "Garder" annule
    assert first["title"] in [x["title"] for x in suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get).for_artist("Céline Dion")]


def test_deezer_en_panne_garde_le_mix_precedent_et_le_dit(monkeypatch, tmp_path):
    get, _ = fake_deezer(monkeypatch)
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    last_week = s.weekly(["Céline Dion"], now=datetime.datetime(2026, 12, 21).timestamp())
    assert last_week["items"] and not last_week.get("error")

    def down(url):
        return {"error": {"type": "Exception", "message": "Quota limit exceeded", "code": 4}}
    s2 = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=down)
    this_week = s2.weekly(["Céline Dion"], now=datetime.datetime(2026, 12, 28).timestamp())
    assert this_week["stale"] and this_week["error"] == suggestions.UNAVAILABLE
    assert [x["title"] for x in this_week["items"]] == [x["title"] for x in last_week["items"]]
    with pytest.raises(suggestions.DeezerError):
        s2.for_artist("Céline Dion")


def test_extrait_de_secours_itunes(monkeypatch, tmp_path):
    def get(url):
        if "deezer" in url:
            raise OSError("hors ligne")
        return {"results": [{"artistName": "Autre", "trackName": "Pas ça", "previewUrl": "https://x/faux.m4a"},
                            {"artistName": "Garou", "trackName": "Seul (Remastered)", "previewUrl": "https://x/seul.m4a"}]}
    s = suggestions.Suggestions(Lib(), path=str(tmp_path / "s.json"), get=get)
    assert s.fresh_preview(123, "Garou", "Seul") == "https://x/seul.m4a"
    assert s.fresh_preview(None, "Garou", "Inconnu") == ""
