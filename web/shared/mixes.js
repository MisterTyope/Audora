// Mix automatiques et radio, calcules a partir de la bibliotheque (genres, ecoutes).
// Fichier partage : le meme code sert sur le PC (web/) et dans l'appli Android (copie a la
// construction de l'APK). Aucune requete reseau : tout est calcule sur place.
(function (global) {
  "use strict";

  const OTHER = "Autres";
  const MIX_SIZE = 40;
  const DAY = 86400;

  // Hasard "du jour" : les mix restent les memes toute la journee, et changent le lendemain.
  function seededRandom(text) {
    let h = 1779033703 ^ text.length;
    for (let i = 0; i < text.length; i++) {
      h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return ((h ^= h >>> 16) >>> 0) / 4294967296;
    };
  }

  const today = () => new Date().toISOString().slice(0, 10);

  function shuffled(list, rand) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Tirage sans remise, chaque titre ayant un poids (les plus ecoutes sortent plus souvent). */
  function weightedPick(list, size, weight, rand) {
    const pool = list.map((t) => ({ t, w: Math.max(0.01, weight(t)) }));
    const out = [];
    while (out.length < size && pool.length) {
      let total = 0;
      for (const p of pool) total += p.w;
      let r = rand() * total;
      let i = 0;
      while (i < pool.length - 1 && (r -= pool[i].w) > 0) i++;
      out.push(pool.splice(i, 1)[0].t);
    }
    return out;
  }

  /** Evite deux titres du meme artiste a la suite quand c'est possible. */
  function spreadArtists(list) {
    const out = [];
    const rest = list.slice();
    while (rest.length) {
      const last = out.length ? out[out.length - 1].artist : null;
      const i = rest.findIndex((t) => t.artist !== last);
      out.push(rest.splice(i < 0 ? 0 : i, 1)[0]);
    }
    return out;
  }

  const plays = (t) => t.play_count || 0;
  const audioOnly = (tracks) => tracks.filter((t) => t.kind === undefined || t.kind === "audio");

  /** Melange de favoris (ponderes par les ecoutes) et de titres moins ecoutes. */
  function blend(pool, rand, size = MIX_SIZE) {
    const favorites = weightedPick(pool, Math.round(size * 0.6), (t) => 1 + plays(t) * 2, rand);
    const chosen = new Set(favorites.map((t) => t.id));
    const others = shuffled(pool.filter((t) => !chosen.has(t.id)), rand).slice(0, size - favorites.length);
    return spreadArtists(shuffled(favorites.concat(others), rand));
  }

  /** Temps d'ecoute par titre sur une annee (journal des ecoutes, sans les extraits de suggestions). */
  function secondsByTrack(listens, year) {
    const from = new Date(year, 0, 1).getTime() / 1000, to = new Date(year + 1, 0, 1).getTime() / 1000;
    const total = new Map();
    for (const l of listens || []) {
      if (l.tid == null || l.t < from || l.t >= to || /suggest$/.test(l.src || "")) continue;
      total.set(l.tid, (total.get(l.tid) || 0) + (l.s || 0));
    }
    return total;
  }

  /**
   * Mix du jour, Jamais ecoutes, Ajoutes ce mois-ci, Tes 50 preferes de l'annee, Pepites oubliees.
   * `listens` : journal des ecoutes (format court de web/shared/stats.js), pour les preferes de l'annee.
   * Retourne [{ id, title, subtitle, tracks: [titres] }].
   */
  function buildMixes(allTracks, { listens = null, now: nowMs = Date.now() } = {}) {
    const tracks = audioOnly(allTracks);
    if (tracks.length < 8) return [];
    const seed = today();
    const now = nowMs / 1000;
    const mixes = [];

    mixes.push({ id: "daily", title: "Mix du jour", subtitle: "Tes favoris et quelques surprises",
      tracks: blend(tracks, seededRandom(seed + "daily")) });

    const unplayed = tracks.filter((t) => !plays(t));
    if (unplayed.length >= 8) {
      mixes.push({ id: "discover", title: "Jamais écoutés", subtitle: `${unplayed.length} titres pas encore écoutés`,
        tracks: spreadArtists(shuffled(unplayed, seededRandom(seed + "discover")).slice(0, MIX_SIZE)) });
    }

    const date = new Date(nowMs);
    const monthStart = new Date(date.getFullYear(), date.getMonth(), 1).getTime() / 1000;
    const recent = tracks.filter((t) => (t.added_at || 0) >= monthStart).sort((a, b) => (b.added_at || 0) - (a.added_at || 0));
    if (recent.length >= 5) {
      mixes.push({ id: "recent", title: "Ajoutés ce mois-ci", subtitle: `${recent.length} nouveaux titres, du plus récent au plus ancien`,
        tracks: recent.slice(0, 100) });
    }

    // Debut janvier, l'annee commence a peine : on garde encore les preferes de l'annee passee.
    let year = date.getFullYear(), seconds = secondsByTrack(listens, year);
    if (seconds.size < 10 && date.getMonth() === 0) {
      year -= 1;
      seconds = secondsByTrack(listens, year);
    }
    let favorites = tracks.filter((t) => seconds.get(t.id) > 0).sort((a, b) => seconds.get(b.id) - seconds.get(a.id));
    if (favorites.length < 10) {  // journal encore vide (avant la 1.5.5) : les plus joues cette annee
      const from = new Date(year, 0, 1).getTime() / 1000;
      favorites = tracks.filter((t) => plays(t) && (t.last_played || 0) >= from).sort((a, b) => plays(b) - plays(a));
    }
    if (favorites.length >= 10) {
      mixes.push({ id: "top-year", title: "Tes 50 préférés de l'année", subtitle: `Ce que tu as le plus écouté en ${year}`,
        tracks: favorites.slice(0, 50) });
    }

    const forgotten = tracks.filter((t) => plays(t) >= 2 && (!t.last_played || now - t.last_played > 30 * DAY));
    if (forgotten.length >= 8) {
      mixes.push({ id: "forgotten", title: "Pépites oubliées", subtitle: "Tu les aimais, ça fait un moment",
        tracks: spreadArtists(weightedPick(forgotten, MIX_SIZE, (t) => plays(t), seededRandom(seed + "forgotten"))) });
    }
    return mixes;
  }

  /** Radio a partir d'un titre : le titre, un peu du meme artiste, beaucoup du meme genre. */
  function radio(seedTrack, allTracks, size = 50) {
    const tracks = audioOnly(allTracks).filter((t) => t.id !== seedTrack.id);
    const rand = seededRandom(`${seedTrack.id}:${Date.now()}`);
    const sameArtist = shuffled(tracks.filter((t) => t.artist === seedTrack.artist), rand).slice(0, 6);
    const taken = new Set(sameArtist.map((t) => t.id));
    const genre = seedTrack.genre || OTHER;
    const sameGenre = tracks.filter((t) => !taken.has(t.id) && (t.genre || OTHER) === genre);
    let rest = weightedPick(sameGenre, size - 1 - sameArtist.length, (t) => 1 + plays(t), rand);
    if (rest.length + sameArtist.length < size - 1) {  // genre trop petit : on complete avec le reste
      const used = new Set([...taken, ...rest.map((t) => t.id)]);
      rest = rest.concat(weightedPick(tracks.filter((t) => !used.has(t.id)),
        size - 1 - sameArtist.length - rest.length, (t) => 1 + plays(t), rand));
    }
    return [seedTrack].concat(spreadArtists(shuffled(sameArtist.concat(rest), rand)));
  }

  global.AudoraMixes = { buildMixes, radio };
})(typeof window !== "undefined" ? window : globalThis);
