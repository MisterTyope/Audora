// Statistiques d'ecoute et recap de fin d'annee, calcules a partir du journal des ecoutes.
// Fichier partage : le meme code sert sur le PC (web/) et dans l'appli Android (copie a la
// construction de l'APK), pour que les deux affichent les memes chiffres. Rien ne part sur
// internet : tout est calcule sur place.
//
// Une ecoute (format court envoye par le PC) : { t: debut (s), s: secondes ecoutees, c: jusqu'au
// bout, src: "pc" | "phone", dev: sortie audio, bt: Bluetooth, tid: titre, ti, ar, al, g, d }.
(function (global) {
  "use strict";

  const DAY = 86400;
  const OTHER = "Autres";
  const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

  const dayKey = (t) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  const monthKey = (t) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
  const trackKey = (l) => (l.tid != null ? `#${l.tid}` : `${(l.ar || "").toLowerCase()}|${(l.ti || "").toLowerCase()}`);

  /** Debut et fin d'une periode : "week" (7 jours), "month" (30 jours), "year" (annee civile), "all". */
  function periodRange(kind, now = Date.now() / 1000, year = null) {
    if (kind === "year") {
      const y = year || new Date(now * 1000).getFullYear();
      return { from: new Date(y, 0, 1).getTime() / 1000, to: new Date(y + 1, 0, 1).getTime() / 1000, label: String(y), year: y };
    }
    if (kind === "week") return { from: now - 7 * DAY, to: now, label: "7 derniers jours" };
    if (kind === "month") return { from: now - 30 * DAY, to: now, label: "30 derniers jours" };
    return { from: 0, to: Infinity, label: "Depuis toujours" };
  }

  function top(map, n, by = "seconds") {
    return [...map.values()].sort((a, b) => b[by] - a[by] || b.count - a.count).slice(0, n);
  }

  function add(map, key, base, l) {
    const item = map.get(key) || { ...base, seconds: 0, count: 0 };
    item.seconds += l.s;
    item.count += 1;
    map.set(key, item);
    return item;
  }

  /** Les chiffres d'une periode. tracks (bibliotheque) sert aux telechargements par mois. */
  const isSuggestion = (l) => String(l.src || "").endsWith("suggest");

  /** Extraits des suggestions ecoutes (comptes a part, jamais dans le temps d'ecoute). */
  function suggestionStats(listens, from, to) {
    const inside = (listens || []).filter((l) => l && isSuggestion(l) && l.t >= from && l.t < to);
    const count = (c) => inside.filter((l) => l.ch === c).length;
    return { previews: inside.length, seconds: inside.reduce((x, l) => x + (l.s || 0), 0),
      kept: count("yes"), dismissed: count("no"), later: count("later") };
  }

  function compute(listens, { from = 0, to = Infinity, tracks = [], now = Date.now() / 1000 } = {}) {
    const suggestions = suggestionStats(listens, from, to);
    const all = (listens || []).filter((l) => l && l.s > 0 && !isSuggestion(l));
    const inside = all.filter((l) => l.t >= from && l.t < to);
    const firstListen = new Map();  // premiere ecoute de chaque artiste, toutes periodes confondues
    for (const l of all) {
      const a = (l.ar || "").toLowerCase();
      if (a && (!firstListen.has(a) || l.t < firstListen.get(a))) firstListen.set(a, l.t);
    }

    const tracksMap = new Map(), artists = new Map(), albums = new Map(), genres = new Map(), devices = new Map();
    const months = new Map(), days = new Set(), hours = Array(24).fill(0), weekdays = Array(7).fill(0);
    const sources = { pc: 0, phone: 0 };
    let total = 0, skipped = 0, completed = 0;
    for (const l of inside) {
      total += l.s;
      add(tracksMap, trackKey(l), { tid: l.tid ?? null, title: l.ti || "Titre inconnu", artist: l.ar || "" }, l);
      if (l.ar) add(artists, l.ar.toLowerCase(), { name: l.ar }, l);
      if (l.al) add(albums, `${(l.ar || "").toLowerCase()}|${l.al.toLowerCase()}`, { name: l.al, artist: l.ar || "" }, l);
      add(genres, l.g || OTHER, { name: l.g || OTHER }, l);
      if (l.dev) add(devices, l.dev, { name: l.dev, bluetooth: !!l.bt }, l);
      add(months, monthKey(l.t), { key: monthKey(l.t) }, l);
      days.add(dayKey(l.t));
      const d = new Date(l.t * 1000);
      hours[d.getHours()] += l.s;
      weekdays[(d.getDay() + 6) % 7] += l.s;
      sources[l.src === "phone" ? "phone" : "pc"] += l.s;
      if (l.c) completed++;
      else if (l.s < 30) skipped++;
    }

    // Plus longue serie de jours d'affilee avec de la musique.
    const sortedDays = [...days].map((k) => { const [y, m, dd] = k.split("-").map(Number); return new Date(y, m - 1, dd).getTime(); }).sort((a, b) => a - b);
    let streak = 0, run = 0;
    for (let i = 0; i < sortedDays.length; i++) {
      run = i && Math.round((sortedDays[i] - sortedDays[i - 1]) / 864e5) === 1 ? run + 1 : 1;
      streak = Math.max(streak, run);
    }

    const span = Math.max(1, Math.ceil((Math.min(to, now) - Math.max(from, inside.length ? Math.min(...inside.map((l) => l.t)) : now)) / DAY));
    const genreList = top(genres, 12);
    const deviceList = top(devices, 10);
    const bluetooth = deviceList.filter((d) => d.bluetooth);
    const busiest = top(months, 1)[0] || null;
    const favoriteHour = total ? hours.indexOf(Math.max(...hours)) : null;

    const downloads = new Map();  // telechargements par mois (date d'ajout dans la bibliotheque)
    for (const t of tracks || []) {
      if (t.added_at && t.added_at >= from && t.added_at < to) downloads.set(monthKey(t.added_at), (downloads.get(monthKey(t.added_at)) || 0) + 1);
    }

    return {
      listens: inside.length,
      seconds: total,
      activeDays: days.size,
      perDay: total / span,
      topTracks: top(tracksMap, 10, "count"),
      topArtists: top(artists, 10),
      topAlbums: top(albums, 5),
      genres: genreList.map((g) => ({ ...g, share: total ? g.seconds / total : 0 })),
      hours, weekdays, streak,
      favoriteHour,
      favoriteWeekday: total ? WEEKDAYS[weekdays.indexOf(Math.max(...weekdays))] : null,
      busiestMonth: busiest ? { ...busiest, label: monthLabel(busiest.key) } : null,
      discoveries: top(artists, 50).filter((a) => firstListen.get(a.name.toLowerCase()) >= from).slice(0, 5),
      downloads: [...downloads.entries()].sort().map(([key, count]) => ({ key, label: monthLabel(key), count })),
      downloadCount: [...downloads.values()].reduce((a, b) => a + b, 0),
      suggestions,
      sources,
      devices: deviceList,
      bluetoothDevices: bluetooth.length,
      topBluetooth: bluetooth[0] ? { ...bluetooth[0], share: total ? bluetooth[0].seconds / total : 0 } : null,
      skipRate: inside.length ? skipped / inside.length : 0,
      completedRate: inside.length ? completed / inside.length : 0,
      profile: profile(inside, hours, total, top(artists, 1)[0], artists.size),
    };
  }

  function monthLabel(key) {
    const [y, m] = key.split("-").map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  }

  /** Petit portrait d'auditeur, pour le recap. */
  function profile(inside, hours, total, topArtist, artistCount) {
    if (!total) return null;
    const night = [22, 23, 0, 1, 2, 3, 4].reduce((s, h) => s + hours[h], 0) / total;
    const morning = [5, 6, 7, 8, 9].reduce((s, h) => s + hours[h], 0) / total;
    if (night > 0.3) return { name: "Oiseau de nuit", text: "Ta musique sort quand le soleil se couche." };
    if (morning > 0.3) return { name: "Lève-tôt", text: "Tu démarres tes journées en musique." };
    if (topArtist && topArtist.seconds / total > 0.25) return { name: "Fidèle", text: `${topArtist.name} t'accompagne partout.` };
    if (artistCount >= 30 && artistCount / Math.max(1, inside.length) > 0.3) return { name: "Explorateur", text: "Toujours à la recherche de nouveaux sons." };
    return { name: "Mélomane", text: "Un peu de tout, beaucoup de musique." };
  }

  /** "12 h 34 min", "3 min"... */
  function formatDuration(seconds) {
    const m = Math.round((seconds || 0) / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return m % 60 ? `${h} h ${String(m % 60).padStart(2, "0")}` : `${h} h`;
  }

  /** Comparaison parlante pour le recap. */
  function comparison(seconds) {
    const days = seconds / DAY;
    if (days >= 2) return `soit ${days.toFixed(1).replace(".", ",")} jours de musique non-stop`;
    const films = seconds / 7200;
    if (films >= 2) return `de quoi regarder ${Math.round(films)} films d'affilée`;
    return `l'équivalent de ${Math.max(1, Math.round(seconds / 210))} chansons`;
  }

  /**
   * Recap d'une annee. Avec le journal des ecoutes : le vrai recap. Sans (annee d'avant l'arrivee
   * des statistiques) : un mini-recap tire des compteurs d'ecoute et des dates de telechargement.
   */
  function recap(listens, tracks, year, now = Date.now() / 1000) {
    const range = periodRange("year", now, year);
    const s = compute(listens, { ...range, tracks, now });
    // "Decouverte" : seulement si on connait deja ce que tu ecoutais avant cette annee.
    const history = (listens || []).some((l) => l.t < range.from);
    if (s.listens >= 10) return { year, mini: false, ...s, discoveries: history ? s.discoveries : [], comparison: comparison(s.seconds) };

    const audio = (tracks || []).filter((t) => t.kind !== "video");
    const added = audio.filter((t) => t.added_at >= range.from && t.added_at < range.to);
    const byPlays = [...audio].filter((t) => t.play_count > 0).sort((a, b) => b.play_count - a.play_count);
    const artists = new Map(), genres = new Map();
    for (const t of audio) {
      if (!t.play_count) continue;
      const a = artists.get(t.artist) || { name: t.artist, count: 0, seconds: 0 };
      a.count += t.play_count;
      a.seconds += t.play_count * (t.duration || 0);
      artists.set(t.artist, a);
      const g = genres.get(t.genre || OTHER) || { name: t.genre || OTHER, count: 0, seconds: 0 };
      g.count += t.play_count;
      g.seconds += t.play_count * (t.duration || 0);
      genres.set(t.genre || OTHER, g);
    }
    const totalGenre = [...genres.values()].reduce((x, g) => x + g.seconds, 0);
    const estimated = [...artists.values()].reduce((x, a) => x + a.seconds, 0);
    return {
      year, mini: true,
      downloadCount: added.length,
      downloads: s.downloads,
      busiestMonth: s.downloads.length ? [...s.downloads].sort((a, b) => b.count - a.count)[0] : null,
      plays: audio.reduce((x, t) => x + (t.play_count || 0), 0),
      seconds: estimated,  // estimation : ecoutes x duree des titres
      comparison: comparison(estimated),
      topTracks: byPlays.slice(0, 5).map((t) => ({ tid: t.id, title: t.title, artist: t.artist, count: t.play_count })),
      topArtists: top(artists, 5, "count"),
      genres: top(genres, 6).map((g) => ({ ...g, share: totalGenre ? g.seconds / totalGenre : 0 })),
      profile: null,
    };
  }

  /** Annee du recap annonce : du 15 decembre au 15 janvier, l'annee qui se termine. */
  function recapYear(now = Date.now() / 1000) {
    const d = new Date(now * 1000);
    if (d.getMonth() === 11 && d.getDate() >= 15) return d.getFullYear();
    if (d.getMonth() === 0 && d.getDate() <= 15) return d.getFullYear() - 1;
    return null;
  }

  /** Debut de l'utilisation d'Audora : premier titre ajoute ou premiere ecoute. */
  function firstUse(listens, tracks) {
    let first = Infinity;
    for (const t of tracks || []) if (t.added_at && t.added_at < first) first = t.added_at;
    for (const l of listens || []) if (l.t && l.t < first) first = l.t;
    return first === Infinity ? null : first;
  }

  /** Faut-il annoncer le recap ? Pendant sa periode, et pas aux nouveaux venus (moins d'un mois). */
  function recapBannerYear(listens, tracks, now = Date.now() / 1000) {
    const year = recapYear(now);
    const since = firstUse(listens, tracks);
    if (!year || since == null || now - since < 30 * DAY) return null;
    return year;
  }

  /** Recap resume pour l'envoyer a un ami (un message du relais fait au plus 4 Ko). */
  function compactRecap(r, maxChars = 2400) {
    const pick = (o, keys) => (o ? Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]])) : null);
    const cut = (text) => (typeof text === "string" && text.length > 80 ? `${text.slice(0, 79)}…` : text);
    let sizes = [5, 5, 6, 3];
    for (;;) {
      const [tracks, artists, genres, discoveries] = sizes;
      const c = {
        year: r.year, mini: !!r.mini, seconds: Math.round(r.seconds || 0), plays: r.plays || 0, downloadCount: r.downloadCount || 0,
        comparison: r.comparison || "", favoriteHour: r.favoriteHour ?? null, bluetoothDevices: r.bluetoothDevices || 0,
        busiestMonth: pick(r.busiestMonth, ["label", "seconds", "count"]),
        topBluetooth: pick(r.topBluetooth, ["name", "share"]),
        profile: pick(r.profile, ["name", "text"]),
        topTracks: (r.topTracks || []).slice(0, tracks).map((t) => ({ ...pick(t, ["count"]), title: cut(t.title), artist: cut(t.artist) })),
        topArtists: (r.topArtists || []).slice(0, artists).map((a) => ({ ...pick(a, ["seconds", "count"]), name: cut(a.name) })),
        genres: (r.genres || []).slice(0, genres).map((g) => pick(g, ["name", "share"])),
        discoveries: (r.discoveries || []).slice(0, discoveries).map((a) => ({ ...pick(a, ["seconds"]), name: cut(a.name) })),
      };
      if (JSON.stringify(c).length <= maxChars || sizes.every((n) => n <= 1)) return c;
      sizes = sizes.map((n) => Math.max(1, n - 1));
    }
  }

  global.AudoraStats = { compute, recap, compactRecap, recapYear, recapBannerYear, firstUse, periodRange, formatDuration, comparison, monthLabel, MONTHS, WEEKDAYS };
})(typeof window !== "undefined" ? window : globalThis);
