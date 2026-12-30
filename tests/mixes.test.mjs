// Mix automatiques et radio (web/shared/mixes.js), lances avec : node --test tests
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

createRequire(import.meta.url)("../web/shared/mixes.js");
const { buildMixes, radio } = globalThis.AudoraMixes;

const GENRES = ["Rock", "Rap", "Pop", "Électro", "Autres"];
const now = Date.now() / 1000;
const tracks = Array.from({ length: 120 }, (_, i) => ({
  id: i, title: `T${i}`, artist: `A${i % 15}`, genre: GENRES[i % 5], kind: "audio",
  play_count: i % 7 === 0 ? 0 : i % 9, last_played: i % 3 ? now - 40 * 86400 : now,
}));

test("les mix n'ont jamais deux fois le même titre", () => {
  for (const mix of buildMixes(tracks)) {
    assert.equal(new Set(mix.tracks.map((t) => t.id)).size, mix.tracks.length, mix.title);
  }
});

test("Tes mix : du jour, jamais écoutés, ajoutés ce mois-ci, préférés de l'année, pépites ; plus de mix par genre", () => {
  const nowMs = new Date(2026, 11, 30, 12).getTime();
  const fresh = tracks.map((t) => ({ ...t, added_at: t.id < 12 ? nowMs / 1000 - t.id * 3600 : nowMs / 1000 - 90 * 86400 }));
  const listens = fresh.slice(20, 80).map((t) => ({ t: nowMs / 1000 - 10 * 86400, s: t.id * 10, tid: t.id, src: "pc" }))
    .concat([{ t: nowMs / 1000 - 86400, s: 99999, tid: 5, src: "pc-suggest" }]);  // extrait de suggestion : ne compte pas
  const mixes = buildMixes(fresh, { listens, now: nowMs });
  assert.deepEqual(mixes.map((m) => m.title),
    ["Mix du jour", "Jamais écoutés", "Ajoutés ce mois-ci", "Tes 50 préférés de l'année", "Pépites oubliées"]);
  const recent = mixes.find((m) => m.id === "recent").tracks;
  assert.deepEqual(recent.map((t) => t.id), [...Array(12).keys()]);  // du plus récent au plus ancien
  const top = mixes.find((m) => m.id === "top-year").tracks;
  assert.equal(top.length, 50);
  assert.equal(top[0].id, 79);  // le plus écouté d'abord
  assert.ok(!top.some((t) => t.id === 5));
});

test("les mix restent les mêmes toute la journée", () => {
  const ids = (m) => m.map((x) => x.tracks.map((t) => t.id).join(",")).join("|");
  assert.equal(ids(buildMixes(tracks)), ids(buildMixes(tracks)));
});

test("Jamais écoutés ne contient que des titres jamais écoutés", () => {
  const discover = buildMixes(tracks).find((m) => m.id === "discover");
  assert.ok(discover.tracks.every((t) => !t.play_count));
});

test("pas de mix pour une toute petite bibliothèque", () => {
  assert.deepEqual(buildMixes(tracks.slice(0, 5)), []);
});

test("la radio commence par le titre choisi et reste dans son genre", () => {
  const list = radio(tracks[3], tracks);
  assert.equal(list[0].id, 3);
  assert.equal(list.length, 50);
  assert.equal(new Set(list.map((t) => t.id)).size, 50);
  const sameGenre = list.filter((t) => t.genre === tracks[3].genre || t.artist === tracks[3].artist).length;
  assert.ok(sameGenre >= 24, `${sameGenre} titres du même genre`);
});

test("déplacer un titre dans une liste (glisser-déposer)", async () => {
  globalThis.document = { addEventListener() {} };  // reorder.js se branche sur la page ; ici, pas de page
  createRequire(import.meta.url)("../web/shared/reorder.js");
  const { move } = globalThis.AudoraReorder;
  assert.deepEqual(move([1, 2, 3, 4, 5], 0, 3), [2, 3, 4, 1, 5]);
  assert.deepEqual(move([1, 2, 3, 4, 5], 4, 1), [1, 5, 2, 3, 4]);
  const list = [1, 2, 3];
  move(list, 0, 2);
  assert.deepEqual(list, [1, 2, 3]);  // la liste d'origine n'est pas modifiée
});
