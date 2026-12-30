// Statistiques et recap (web/shared/stats.js), lances avec : node --test tests
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

createRequire(import.meta.url)("../web/shared/stats.js");
const { compute, recap, recapYear, recapBannerYear, periodRange, formatDuration } = globalThis.AudoraStats;

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000;
const L = (t, s, ar, ti, extra = {}) => ({ t, s, ar, ti, c: s >= 150, src: "pc", g: "Pop", tid: null, ...extra });

const listens = [
  L(at(2027, 3, 1), 200, "Céline Dion", "Pour que tu m'aimes encore", { tid: 1, al: "D'eux", dev: "JBL Flip", bt: true }),
  L(at(2027, 3, 1, 23), 200, "Céline Dion", "Pour que tu m'aimes encore", { tid: 1, al: "D'eux", dev: "JBL Flip", bt: true }),
  L(at(2027, 3, 2), 180, "Garou", "Sous le vent", { g: "Variété", src: "phone", dev: "Haut-parleur du téléphone" }),
  L(at(2027, 3, 3), 20, "Garou", "Seul", { g: "Variété" }),  // passe
  L(at(2027, 3, 5), 240, "Céline Dion", "My Heart Will Go On", { tid: 2, dev: "Casque Sony", bt: true }),
  L(at(2026, 12, 31), 100, "Ancien", "Avant"),  // hors de 2027
];

test("chiffres d'une annee", () => {
  const s = compute(listens, { ...periodRange("year", at(2027, 6, 1), 2027), now: at(2027, 6, 1) });
  assert.equal(s.listens, 5);
  assert.equal(s.seconds, 840);
  assert.equal(s.activeDays, 4);
  assert.equal(s.streak, 3);  // 1, 2 et 3 mars
  assert.equal(s.topTracks[0].title, "Pour que tu m'aimes encore");
  assert.equal(s.topTracks[0].count, 2);
  assert.equal(s.topArtists[0].name, "Céline Dion");
  assert.equal(s.topArtists[0].seconds, 640);
  assert.equal(s.genres[0].name, "Pop");
  assert.ok(Math.abs(s.genres.reduce((x, g) => x + g.share, 0) - 1) < 1e-9);
  assert.deepEqual(s.sources, { pc: 660, phone: 180 });
  assert.equal(s.bluetoothDevices, 2);
  assert.equal(s.topBluetooth.name, "JBL Flip");
  assert.equal(s.busiestMonth.label, "mars 2027");
  assert.equal(s.skipRate, 1 / 5);
  assert.deepEqual(s.discoveries.map((a) => a.name).sort(), ["Céline Dion", "Garou"]);  // "Ancien" date de 2026
});

test("telechargements par mois tires de la bibliotheque", () => {
  const tracks = [{ added_at: at(2027, 1, 10) }, { added_at: at(2027, 1, 20) }, { added_at: at(2027, 4, 2) }, { added_at: at(2025, 1, 1) }];
  const s = compute([], { ...periodRange("year", at(2027, 6, 1), 2027), tracks });
  assert.deepEqual(s.downloads.map((d) => [d.label, d.count]), [["janvier 2027", 2], ["avril 2027", 1]]);
  assert.equal(s.downloadCount, 3);
  assert.equal(s.seconds, 0);
  assert.equal(s.profile, null);
});

test("mini-recap quand l'annee n'a pas de journal", () => {
  const tracks = [
    { id: 1, title: "A", artist: "X", genre: "Rap", duration: 200, play_count: 30, added_at: at(2026, 2, 1), kind: "audio" },
    { id: 2, title: "B", artist: "Y", genre: "Pop", duration: 180, play_count: 5, added_at: at(2026, 2, 3), kind: "audio" },
    { id: 3, title: "C", artist: "X", genre: "Rap", duration: 100, play_count: 0, added_at: at(2025, 5, 1), kind: "audio" },
  ];
  const r = recap([], tracks, 2026, at(2026, 12, 29));
  assert.equal(r.mini, true);
  assert.equal(r.downloadCount, 2);
  assert.equal(r.busiestMonth.label, "février 2026");
  assert.equal(r.topTracks[0].title, "A");
  assert.equal(r.topArtists[0].name, "X");
  assert.equal(r.genres[0].name, "Rap");
  assert.equal(r.plays, 35);
});

test("vrai recap des qu'il y a assez d'ecoutes", () => {
  const many = Array.from({ length: 12 }, (_, i) => L(at(2027, 5, 1 + i), 200, "Garou", `T${i % 3}`));
  const r = recap(many, [], 2027, at(2027, 12, 5));
  assert.equal(r.mini, false);
  assert.equal(r.listens, 12);
  assert.match(r.comparison, /chansons|films|jours/);
});

test("annee du recap et durees lisibles", () => {
  assert.equal(recapYear(at(2026, 12, 29)), 2026);
  assert.equal(recapYear(at(2026, 12, 15)), 2026);
  assert.equal(recapYear(at(2026, 12, 14)), null);  // trop tot
  assert.equal(recapYear(at(2027, 1, 15)), 2026);
  assert.equal(recapYear(at(2027, 1, 16)), null);   // trop tard
  assert.equal(recapYear(at(2027, 6, 1)), null);
  assert.equal(formatDuration(45 * 60), "45 min");
  assert.equal(formatDuration(3 * 3600 + 5 * 60), "3 h 05");
  assert.equal(formatDuration(7200), "2 h");
});

test("bandeau du recap : pas pour les nouveaux venus", () => {
  const now = at(2026, 12, 29);
  const old = [{ added_at: at(2026, 10, 1) }];
  const fresh = [{ added_at: at(2026, 12, 10) }];
  assert.equal(recapBannerYear([], old, now), 2026);
  assert.equal(recapBannerYear([], fresh, now), null);  // depuis 19 jours
  assert.equal(recapBannerYear([{ t: at(2026, 11, 1), s: 60 }], fresh, now), 2026);  // ecoutait deja avant
  assert.equal(recapBannerYear([], [], now), null);     // bibliotheque vide
  assert.equal(recapBannerYear([], old, at(2027, 2, 1)), null);  // hors periode
});

test("extraits des suggestions comptes a part", () => {
  const range = periodRange("year", at(2027, 6, 1), 2027);
  const mix = listens.concat([
    { t: at(2027, 3, 9), s: 30, src: "pc-suggest", ch: "yes", ar: "Lara Fabian", ti: "Je t'aime" },
    { t: at(2027, 3, 9), s: 12, src: "phone-suggest", ch: "no", ar: "Tina Arena", ti: "Aller plus haut" },
    { t: at(2027, 3, 9), s: 3, src: "pc-suggest", ch: "later", ar: "Fiori", ti: "Belle" },
  ]);
  const s = compute(mix, { ...range, now: at(2027, 6, 1) });
  assert.equal(s.seconds, 840);  // le temps d'ecoute ne bouge pas
  assert.equal(s.listens, 5);
  assert.ok(!s.topArtists.some((a) => a.name === "Lara Fabian"));
  assert.deepEqual(s.suggestions, { previews: 3, seconds: 45, kept: 1, dismissed: 1, later: 1 });
});

test("récap résumé pour un ami : petit, même avec des noms très longs", () => {
  const long = "x".repeat(300);
  const r = { year: 2026, seconds: 123456.7, plays: 900, comparison: "soit 1,4 jours", topTracks: Array.from({ length: 10 }, (_, i) => ({ tid: i, title: long, artist: long, count: 9 })),
    topArtists: Array.from({ length: 10 }, () => ({ name: long, seconds: 5000 })), genres: [{ name: "Pop", share: 0.5, seconds: 9 }],
    discoveries: [{ name: long, seconds: 3 }], profile: { name: "Fidèle", text: "Tu restes fidèle." } };
  const c = globalThis.AudoraStats.compactRecap(r);
  assert.ok(JSON.stringify(c).length <= 2400);
  assert.equal(c.year, 2026);
  assert.ok(c.topTracks.length >= 1 && !("tid" in c.topTracks[0]));
  assert.equal(c.profile.name, "Fidèle");
});
