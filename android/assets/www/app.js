"use strict";

/* Audora (téléphone) — l'interface. La lecture, le stockage et la synchro sont faits par
   Android (window.Android), qui renvoie ses événements via window.onNative(nom, données). */

const A = window.Android;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
const byName = (a, b) => a.localeCompare(b, "fr", { sensitivity: "base" });

function fmtTime(sec) {
  if (sec == null || !isFinite(sec)) return "0:00";
  sec = Math.max(0, Math.floor(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function fmtSize(bytes) {
  if (!bytes) return "0 Mo";
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Go` : `${Math.round(bytes / 1024 ** 2)} Mo`;
}

// ---------- Icônes ----------

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  library: '<path d="M4 4v16M9 4v16"/><path d="m14 4.5 5 15"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  sync: '<path d="M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9"/><path d="M18.5 3v4.5H14M5.5 21v-4.5H10"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  next: '<path d="M5 5.5v13a1 1 0 0 0 1.5.86L16 13.5V18a1 1 0 0 0 2 0V6a1 1 0 0 0-2 0v4.5L6.5 4.64A1 1 0 0 0 5 5.5z"/>',
  prev: '<path d="M19 5.5v13a1 1 0 0 1-1.5.86L8 13.5V18a1 1 0 0 1-2 0V6a1 1 0 0 1 2 0v4.5l9.5-5.86A1 1 0 0 1 19 5.5z"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  queue: '<path d="M3 6h13M3 12h13M3 18h8"/><path d="m16 15 5 3-5 3z"/>',
  more: '<circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/>',
  "play-next": '<path d="M3 6h12M3 12h8M3 18h8"/><path d="m15 13 6 4-6 4z"/>',
  "list-plus": '<path d="M3 6h12M3 12h12M3 18h8M18 15v6M15 18h6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  radio: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
  grip: '<circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/>',
  lyrics: '<path d="M4 6h10M4 10h10M4 14h6"/><circle cx="17" cy="17" r="3"/><path d="M20 17V5l-3 1"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  battery: '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 11v2M6 10v4M10 10v4"/>',
};
const FILLED = new Set(["play", "pause", "next", "prev", "more"]);
const icon = (n) => `<svg class="ico${FILLED.has(n) ? " filled" : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;
const hydrate = (root = document) => $$("i[data-icon]", root).forEach((el) => (el.outerHTML = icon(el.dataset.icon)));

// ---------- Thèmes (mêmes que sur le PC) ----------

// Themes partages avec le PC (web/shared/themes.js), au format du telephone :
// [id, nom, fond, panneaux, relief, lignes, texte, texte 2, texte 3, accent, texte sur accent, sombre]
const THEMES = window.AudoraThemes.map((t) => [t.id, t.name, ...t.c.slice(0, 7),
  t.c[7] === "chameleon" ? "#ffb547" : t.c[7], t.c[9], t.dark ? 1 : 0]);
const themeById = (id) => THEMES.find((t) => t[0] === id) || THEMES.find((t) => t[0] === "prune");
const activeThemeId = () => S.lib.theme_override || S.lib.theme || "prune";
let chameleonAccent = null;  // couleur tiree de la pochette en cours
function applyTheme() {
  const t = themeById(activeThemeId());
  ["--bg", "--panel", "--raise", "--line", "--text", "--text-2", "--text-3", "--accent", "--accent-ink"]
    .forEach((name, i) => document.documentElement.style.setProperty(name, t[i + 2]));
  if (t[0] === "cameleon" && chameleonAccent) document.documentElement.style.setProperty("--accent", chameleonAccent);
  document.documentElement.style.colorScheme = t[11] ? "dark" : "light";
}

/** Caméléon : couleur dominante (vive) de la pochette, éclaircie pour rester lisible. */
function updateChameleon(track) {
  if (themeById(activeThemeId())[0] !== "cameleon") return;
  if (!track?.cover) { chameleonAccent = null; applyTheme(); return; }
  const img = new Image();
  img.onload = () => {
    try {
      const c = document.createElement("canvas");
      c.width = c.height = 24;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 24, 24);
      const d = ctx.getImageData(0, 0, 24, 24).data;
      let R = 0, G = 0, B = 0, W = 0;
      for (let i = 0; i < d.length; i += 4) {
        const max = Math.max(d[i], d[i + 1], d[i + 2]), min = Math.min(d[i], d[i + 1], d[i + 2]);
        const sat = max ? (max - min) / max : 0;
        const w = 0.04 + sat * sat * (max > 40 ? 1 : 0.1);
        R += d[i] * w; G += d[i + 1] * w; B += d[i + 2] * w; W += w;
      }
      const mix = (v) => Math.round((v / W) * 0.7 + 255 * 0.3);
      chameleonAccent = `rgb(${mix(R)}, ${mix(G)}, ${mix(B)})`;
      applyTheme();
    } catch { /* pochette illisible */ }
  };
  img.src = `/cover/${track.id}?v=${track.mtime || 0}`;
}

// ---------- État ----------

const S = {
  lib: { tracks: [], playlists: [] }, byId: new Map(),
  view: { name: "home", param: null }, stack: [], lists: {},
  libraryTab: "songs", filter: "",
  player: {},
  syncing: false, syncSilent: false, syncMsg: "", syncDone: 0, syncTotal: 0,
  found: null, chosenHost: null, discovering: false,
  search: { query: "", results: null, loading: false, error: null, details: {} },
  jobs: {},  // telechargements sur le telephone, par identifiant de video
  storage: null, moving: null,
};

function loadLibrary() {
  try { S.lib = JSON.parse(A.library()); } catch { S.lib = { tracks: [], playlists: [] }; }
  S.lib.tracks = S.lib.tracks || [];
  S.lib.playlists = S.lib.playlists || [];
  S.byId = new Map(S.lib.tracks.map((t) => [t.id, t]));
  applyTheme();
}

const tracksSorted = () => [...S.lib.tracks].sort((a, b) => (b.added_at || 0) - (a.added_at || 0));
const register = (key, list) => { S.lists[key] = list.map((t) => t.id); return key; };
function artists() {
  const map = new Map();
  for (const t of S.lib.tracks) {
    if (!map.has(t.artist)) map.set(t.artist, []);
    map.get(t.artist).push(t);
  }
  return [...map].map(([name, tracks]) => ({ name, tracks, cover: tracks.find((t) => t.cover) || tracks[0] }))
    .sort((a, b) => byName(a.name, b.name));
}

// ---------- Requêtes vers le PC (via Android, qui garde le jeton) ----------

let requestSeq = 0;
const pending = new Map();
function pc(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const id = String(++requestSeq);
    pending.set(id, { resolve, reject });
    A.pc(id, method, path, body ? JSON.stringify(body) : "");
  });
}

/** Recherche / apercu YouTube faits par le telephone lui-meme (sans le PC). */
function yt(method, ...args) {
  return new Promise((resolve, reject) => {
    const id = String(++requestSeq);
    pending.set(id, { resolve, reject });
    A[method](id, ...args);
  });
}

// Titre et artiste a partir du titre de la video (version simple : le PC refait mieux ensuite).
const TITLE_NOISE = /\s*[([【]\s*(?:official|officiel(?:le)?|clip|vid[eé]o|music video|audio|lyrics?|paroles|visuali[sz]er|hd|hq|4k|remaster(?:ed)?)\b[^)\]】]*[)\]】]/gi;
function cleanResult(r) {
  const raw = (r.raw_title || "").replace(TITLE_NOISE, "").replace(/\s+/g, " ").trim();
  const channel = (r.uploader || "").replace(/\s*-\s*topic$/i, "").replace(/vevo$/i, "").replace(/\s+(?:official|officiel)$/i, "").trim();
  const m = raw.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const artist = m ? m[1].trim() : channel;
  const title = (m ? m[2] : raw).replace(/[«"“]\s*([^"”»]+?)\s*[»"”]/, "$1").replace(/^["'“«]\s*|\s*["'”»]$/g, "").trim();
  return { ...r, artist: artist || "Artiste inconnu", title: title || raw };
}

// ---------- Morceaux d'interface ----------

const PALETTE = [[255, 181, 71], [146, 112, 214], [94, 170, 160], [230, 110, 130], [110, 150, 230], [200, 140, 90]];
function hashStr(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
function coverHTML(t, cls = "") {
  if (t && t.remote && t.thumb) return `<div class="cover ${cls}"><img src="${esc(t.thumb)}" alt="" loading="lazy"></div>`;
  if (t && t.cover) return `<div class="cover ${cls}"><img src="/cover/${t.id}?v=${t.mtime || 0}" alt="" loading="lazy"></div>`;
  const [r, g, b] = PALETTE[hashStr(t?.artist || t?.title || "") % PALETTE.length];
  return `<div class="cover ${cls}"><div class="cover-fallback" style="background:linear-gradient(135deg,rgb(${r} ${g} ${b} / .9),rgb(${r} ${g} ${b} / .3))">${esc((t?.title || "?").charAt(0).toUpperCase())}</div></div>`;
}

// Poignee pour remettre les titres dans l'ordre (glisser avec le doigt, voir shared/reorder.js).
const gripHTML = () => `<span class="grip" data-drag-handle tabindex="0" role="button" aria-label="Déplacer">${icon("grip")}</span>`;

function rowHTML(t, key, i, playlistId = null) {
  const playing = S.player.track === t.id ? " playing" : "";
  const pl = playlistId != null ? ` data-playlist="${playlistId}" data-pindex="${i}"` : "";
  return `<div class="row${playing}${playlistId != null ? " with-grip" : ""}" data-action="play" data-list="${key}" data-index="${i}" data-track="${t.id}"${playlistId != null ? " data-reorder-item" : ""}>
    ${coverHTML(t)}
    <div style="min-width:0"><div class="row-title">${esc(t.title)}</div><div class="row-sub">${t.provisional ? '<span class="provisional">Provisoire</span>' : ""}${esc(t.artist)}</div></div>
    <button class="icon-btn" data-action="menu" data-track="${t.id}"${pl} aria-label="Plus d'options">${icon("more")}</button>
    ${playlistId != null ? gripHTML() : ""}
  </div>`;
}

function cardHTML(t, key, i) {
  return `<button class="card" data-action="play" data-list="${key}" data-index="${i}">${coverHTML(t)}
    <div class="card-title">${esc(t.title)}</div><div class="card-sub">${esc(t.artist)}</div></button>`;
}

const settingsButton = `<button class="icon-btn" data-action="tab" data-view="settings" aria-label="Réglages">${icon("settings")}</button>`;
const pageHead = (title, sub = "") => `<div class="page-head"><div><h1 class="title">${esc(title)}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}</div>${settingsButton}</div>`;
const backButton = () => `<button class="back" data-action="back">${icon("back")}Retour</button>`;

function emptyLibrary() {
  const paired = !!S.lib.pc;
  return `<div class="empty"><h2>${paired ? "Aucune musique pour l'instant" : "Bienvenue dans Audora"}</h2>
    <p>${paired
      ? "Cherche une musique dans l'onglet Rechercher, ou envoie-en depuis Audora sur ton PC (clic droit, puis « Envoyer sur le téléphone »)."
      : "Associe ton PC dans les réglages pour y choisir les musiques à emporter sur ton téléphone."}</p>
    <button class="btn primary" data-action="tab" data-view="${paired ? "search" : "settings"}">${paired ? "Rechercher une musique" : "Associer mon PC"}</button></div>`;
}

// ---------- Vues ----------

const VIEWS = {};
const MOUNTS = {};

// "Tes mix" : Mix du jour, Jamais écoutés, Ajoutés ce mois-ci... (calculés sur le téléphone, même code que le PC).
function mixesShelfHTML(tracks) {
  const mixes = window.AudoraMixes ? AudoraMixes.buildMixes(tracks, { listens: statsListens() }) : [];
  if (!mixes.length) return "";
  return `<h2 class="section">Tes mix</h2><div class="shelf">${mixes.map((m) => {
    const key = register(`mix-${m.id}`, m.tracks);
    return `<button class="card mix-card" data-action="play-all" data-list="${key}">
      <div class="mix-art">${m.tracks.slice(0, 4).map((t) => coverHTML(t)).join("")}<span class="mix-name">${esc(m.title)}</span></div>
      <div class="card-title">${esc(m.title)}</div><div class="card-sub">${esc(m.subtitle)}</div></button>`;
  }).join("")}</div>`;
}

// Rangées par genre (le genre vient du PC ; choisi à la main ou trouvé automatiquement).
function genreShelvesHTML(tracks) {
  const OTHER = "Autres";
  const byGenre = new Map();
  for (const t of tracks) {
    const g = t.genre || OTHER;
    if (!byGenre.has(g)) byGenre.set(g, []);
    byGenre.get(g).push(t);
  }
  for (const [g, list] of [...byGenre]) {
    if (g !== OTHER && list.length < 3) {  // rangée presque vide : rejoint "Autres"
      if (!byGenre.has(OTHER)) byGenre.set(OTHER, []);
      byGenre.get(OTHER).push(...list);
      byGenre.delete(g);
    }
  }
  const genres = [...byGenre.keys()].sort((a, b) => (a === OTHER) - (b === OTHER) || byGenre.get(b).length - byGenre.get(a).length);
  return genres.map((g, i) => {
    const list = byGenre.get(g);
    const key = register(`genre-${i}`, list);
    return `<h2 class="section">${esc(g)}<button data-action="play-all" data-list="${key}">${icon("play")} Tout écouter</button></h2>
      <div class="shelf">${list.slice(0, 12).map((t, j) => cardHTML(t, key, j)).join("")}</div>`;
  }).join("");
}

/** Nouvelle version de l'appli disponible sur le PC ? */
function updateAvailable() {
  if (A.updateInfo) {
    try { const info = A.updateInfo(); return info ? JSON.parse(info) : null; } catch { return null; }
  }
  const apk = S.lib.apk;
  return apk && apk.version_code && A.versionCode && apk.version_code > A.versionCode() ? apk : null;
}

function bannersHTML() {
  let html = "";
  const apk = updateAvailable();
  if (apk) {
    const busy = S.updating === "downloading" || S.updating === "installing";
    html += `<div class="banner"><div><strong>Nouvelle version d'Audora</strong><div class="hint">${busy ? "Installation en cours…"
      : `Version ${esc(apk.version_name || "")} disponible. Une touche suffit, ta musique et tes réglages sont gardés.`}</div></div>
      <button class="btn primary" data-action="install-update"${busy ? " disabled" : ""}>Installer</button></div>`;
  }
  if (S.batteryRestricted && !S.batteryBannerHidden) {
    html += `<div class="banner"><div><strong>Musique coupée écran éteint ?</strong><div class="hint">Autorise Audora à ignorer l'économie de batterie.${oemTip() ? ` ${esc(oemTip())}` : ""}</div></div>
      <button class="btn" data-action="battery-exempt">Autoriser</button>
      <button class="icon-btn" data-action="hide-battery-banner" aria-label="Masquer">${icon("close")}</button></div>`;
  }
  return html;
}

VIEWS.home = () => {
  const all = tracksSorted();
  if (!all.length) return pageHead("Audora") + emptyLibrary();
  const played = [...S.lib.tracks].filter((t) => t.last_played).sort((a, b) => b.last_played - a.last_played);
  const hero = played[0] || all[0];
  const heroKey = register("hero", [hero, ...all.filter((t) => t.id !== hero.id)]);
  const recent = all.slice(0, 12);
  const rk = register("recent", recent);
  const ar = artists().sort((a, b) => b.tracks.length - a.tracks.length).slice(0, 10);
  let html = pageHead("Audora", `${plural(all.length, "titre")} sur ce téléphone`) + bannersHTML() + statsEntryHTML() + weeklyTileHTML() + `
    <div class="resume">${coverHTML(hero)}
      <div style="min-width:0"><div class="resume-label">${played.length ? "Reprendre l'écoute" : "Dernier ajout"}</div>
        <div class="resume-title">${esc(hero.title)}</div><div class="muted">${esc(hero.artist)}</div>
        <button class="btn primary" data-action="play" data-list="${heroKey}" data-index="0">${icon("play")}Lecture</button></div>
    </div>
    <div class="actions" style="margin-top:14px"><button class="btn block" data-action="shuffle-all" data-list="${register("all", all)}">${icon("shuffle")}Tout en aléatoire</button></div>`;
  html += mixesShelfHTML(all);
  html += genreShelvesHTML(all);
  if (S.lib.playlists.length) {
    html += `<h2 class="section">Playlists</h2><div class="shelf">${S.lib.playlists.map((p) => `
      <button class="card" data-action="open" data-view="playlist" data-param="${p.id}">${coverHTML(S.byId.get(p.track_ids[0]) || { title: p.name })}
        <div class="card-title">${esc(p.name)}</div><div class="card-sub">${plural(p.track_ids.length, "titre")}</div></button>`).join("")}</div>`;
  }
  if (ar.length) {
    html += `<h2 class="section">Artistes</h2><div class="shelf">${ar.map((a) => `
      <button class="card round" data-action="open" data-view="artist" data-param="${esc(a.name)}">${coverHTML(a.cover, "round")}
        <div class="card-title">${esc(a.name)}</div><div class="card-sub">${plural(a.tracks.length, "titre")}</div></button>`).join("")}</div>`;
  }
  return html;
};

// --- Bibliothèque : Titres / Artistes / Playlists ---

VIEWS.library = () => {
  const tab = S.libraryTab;
  const seg = (id, label) => `<button class="${tab === id ? "active" : ""}" data-action="library-tab" data-tab="${id}">${label}</button>`;
  let html = pageHead("Bibliothèque") + `<div class="segmented">${seg("songs", "Titres")}${seg("artists", "Artistes")}${seg("playlists", "Playlists")}</div>`;
  const all = tracksSorted();
  if (tab === "songs") {
    if (!all.length) return html + emptyLibrary();
    html += `<div class="actions"><button class="btn primary" data-action="play-all" data-list="${register("songs-all", all)}">${icon("play")}Lecture</button>
        <button class="btn" data-action="shuffle-all" data-list="songs-all">${icon("shuffle")}Aléatoire</button>
        <button class="btn" data-action="open" data-view="duplicates">${icon("copy")}Doublons</button></div>
      <input class="filter" id="filter" type="search" placeholder="Filtrer ${plural(all.length, "titre")}" value="${esc(S.filter)}">
      <div id="songs-list"></div>`;
  } else if (tab === "artists") {
    const ar = artists();
    html += ar.length ? `<div class="grid artists">${ar.map((a) => `<button class="card round" data-action="open" data-view="artist" data-param="${esc(a.name)}">
      ${coverHTML(a.cover, "round")}<div class="card-title">${esc(a.name)}</div><div class="card-sub">${plural(a.tracks.length, "titre")}</div></button>`).join("")}</div>`
      : emptyLibrary();
  } else {
    const pls = S.lib.playlists;
    html += `<div class="actions"><button class="btn primary" data-action="new-playlist">${icon("plus")}Nouvelle playlist</button></div>`;
    html += pls.length
      ? pls.map((p) => `<button class="list-item" data-action="open" data-view="playlist" data-param="${p.id}">
          ${coverHTML(S.byId.get(p.track_ids[0]) || { title: p.name })}
          <div style="min-width:0"><div class="row-title">${esc(p.name)}</div><div class="row-sub">${plural(p.track_ids.length, "titre")}</div></div></button>`).join("")
      : `<div class="empty"><h2>Aucune playlist</h2><p>Crée-en une ici, ou envoie-en depuis Audora sur ton PC. Elles se synchronisent dans les deux sens.</p></div>`;
  }
  return html;
};

MOUNTS.library = () => {
  const filter = $("#filter");
  if (!filter) return;
  filter.addEventListener("input", (e) => { S.filter = e.target.value; renderSongs(); });
  renderSongs();
};

function renderSongs() {
  const box = $("#songs-list");
  if (!box) return;
  const words = norm(S.filter).split(/\s+/).filter(Boolean);
  const list = tracksSorted().filter((t) => words.every((w) => norm(`${t.title} ${t.artist} ${t.album}`).includes(w)));
  const key = register("songs", list);
  box.innerHTML = list.length ? list.map((t, i) => rowHTML(t, key, i)).join("") : `<p class="muted">Aucun titre ne correspond.</p>`;
}

VIEWS.artist = (name) => {
  const tracks = tracksSorted().filter((t) => t.artist === name);
  if (!tracks.length) return backButton() + `<p class="muted">Plus aucun titre de cet artiste.</p>`;
  const key = register("artist", tracks);
  return backButton() + `<div class="collection-head">${coverHTML(tracks.find((t) => t.cover) || tracks[0], "round")}
    <h1>${esc(name)}</h1><div class="muted">${plural(tracks.length, "titre")}</div>
    <div class="actions"><button class="btn primary" data-action="play-all" data-list="${key}">${icon("play")}Lecture</button>
      <button class="btn" data-action="shuffle-all" data-list="${key}">${icon("shuffle")}Aléatoire</button></div></div>
    ${tracks.map((t, i) => rowHTML(t, key, i)).join("")}
    ${name !== "Artiste inconnu" ? discoverEntryHTML(name, tracks[0].title, `Découvrir des artistes comme ${name}`) : ""}`;
};

VIEWS.playlist = (id) => {
  const pl = S.lib.playlists.find((p) => String(p.id) === String(id));
  if (!pl) return backButton() + `<p class="muted">Playlist introuvable.</p>`;
  const tracks = pl.track_ids.map((tid) => S.byId.get(tid)).filter(Boolean);
  const key = register("playlist", tracks);
  return backButton() + `<div class="collection-head">${coverHTML(tracks[0] || { title: pl.name })}
    <h1>${esc(pl.name)}</h1><div class="muted">${plural(tracks.length, "titre")}</div>
    <div class="actions">${tracks.length ? `<button class="btn primary" data-action="play-all" data-list="${key}">${icon("play")}Lecture</button>
      <button class="btn" data-action="shuffle-all" data-list="${key}">${icon("shuffle")}Aléatoire</button>` : ""}
      <button class="icon-btn" data-action="rename-playlist" data-id="${pl.id}" aria-label="Renommer">${icon("edit")}</button>
      <button class="icon-btn" data-action="remove-playlist" data-id="${pl.id}" aria-label="Retirer du téléphone">${icon("trash")}</button></div></div>
    ${tracks.length ? `<div data-reorder="playlist" data-reorder-id="${pl.id}">${tracks.map((t, i) => rowHTML(t, key, i, pl.id)).join("")}</div>`
      : `<p class="muted" style="text-align:center">Ajoute des titres avec le menu ⋮ d'une chanson, puis « Ajouter à une playlist ».</p>`}`;
};

// --- Doublons (sur le téléphone) ---

function duplicateGroups() {
  const key = (t) => norm(t.artist).replace(/[\W_]+/g, "") + "|" + norm(t.title).replace(/\(.*?\)|\[.*?\]/g, "").replace(/[\W_]+/g, "");
  const groups = new Map();
  for (const t of S.lib.tracks) {
    const k = t.source_id ? `yt:${t.source_id}` : key(t);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

VIEWS.duplicates = () => {
  const groups = duplicateGroups();
  let html = backButton() + `<h1 class="title">Doublons</h1><p class="sub">Les chansons présentes plusieurs fois sur le téléphone. Coche celles à retirer.</p>`;
  if (!groups.length) return html + `<div class="empty"><h2>Aucun doublon</h2><p>Chaque chanson n'est qu'une seule fois sur ton téléphone.</p></div>`;
  if (!S.dupes) {  // par défaut : tout coché sauf le plus écouté de chaque groupe
    S.dupes = new Set();
    for (const g of groups) {
      const keep = [...g].sort((a, b) => (b.play_count || 0) - (a.play_count || 0))[0];
      g.filter((t) => t.id !== keep.id && t.direct).forEach((t) => S.dupes.add(t.id));
    }
  }
  html += `<button class="btn danger block" data-action="dupes-remove" ${S.dupes.size ? "" : "disabled"} style="margin-bottom:14px">${icon("trash")}Retirer ${plural(S.dupes.size, "titre")} du téléphone</button>`;
  html += groups.map((g) => `<div class="panel dupe-group"><div class="row-title" style="margin-bottom:6px">${esc(g[0].title)} <span class="muted">${esc(g[0].artist)}</span></div>
    ${g.map((t) => `<label class="dupe-row">
      <input type="checkbox" data-dupe="${t.id}"${S.dupes.has(t.id) ? " checked" : ""}${t.direct ? "" : " disabled"}>
      ${coverHTML(t)}<span style="min-width:0"><span class="row-title">${esc(t.title)}</span><span class="row-sub">${fmtTime(t.duration)}${t.play_count ? `, ${plural(t.play_count, "écoute")}` : ""}${t.direct ? "" : ", vient d'une playlist"}</span></span>
    </label>`).join("")}</div>`).join("");
  return html;
};

// --- Recherche YouTube (faite par le telephone, meme loin du PC) ---

VIEWS.search = () => {
  let html = pageHead("Rechercher", "Sur YouTube, directement depuis ton téléphone");
  html += `<form class="search-form" id="search-form"><input class="filter" id="search-input" type="search" enterkeyhint="search"
      placeholder="Artiste, titre…" value="${esc(S.search.query)}"><button class="btn primary" type="submit" aria-label="Rechercher">${icon("search")}</button></form>
    <div id="yt-results"></div>
    ${SUG.lastDownload ? discoverEntryHTML(SUG.lastDownload.artist, SUG.lastDownload.title, `Découvrir des titres comme « ${SUG.lastDownload.title} »`) : ""}`;
  return html;
};

MOUNTS.search = () => {
  $("#search-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    $("#search-input").blur();
    runSearch($("#search-input").value);
  });
  renderResults();
};

async function runSearch(query) {
  query = query.trim();
  if (!query) return;
  stopPreview();
  Object.assign(S.search, { query, results: null, loading: true, error: null, details: {} });
  renderResults();
  try {
    const data = await yt("ytSearch", query);
    if (S.search.query !== query) return;
    S.search.results = (data.results || []).map(cleanResult);
    S.search.loading = false;
    renderResults();
    const ids = S.search.results.map((r) => r.id).join(",");
    if (ids && S.lib.pc) {
      // A la maison, le PC ajoute l'annee de sortie (sinon tant pis).
      pc("GET", `/sync/details?ids=${ids}`).then((details) => {
        if (S.search.query === query) { S.search.details = details.details || {}; renderResults(); }
      }).catch(() => {});
    }
  } catch (e) {
    if (S.search.query !== query) return;
    S.search.loading = false;
    S.search.error = e.message;
    renderResults();
  }
}

function renderResults() {
  const box = $("#yt-results");
  if (!box) return;
  const s = S.search;
  if (s.loading) { box.innerHTML = `<p class="muted">Recherche…</p>`; return; }
  if (s.error) { box.innerHTML = `<p class="yt-status error">${esc(s.error)}</p>`; return; }
  if (!s.results) {
    box.innerHTML = `<p class="hint">Touche une miniature pour écouter un aperçu, puis télécharge : la musique s'écoute tout de suite, même loin de chez toi.${S.lib.pc ? " De retour à la maison, ton PC la remplace par sa version en qualité maximale (blancs coupés, pochette, paroles)." : ""}</p>`;
    return;
  }
  if (!s.results.length) { box.innerHTML = `<p class="muted">Aucun résultat.</p>`; return; }
  box.innerHTML = s.results.map(resultHTML).join("");
}

function resultHTML(r) {
  const year = S.search.details?.[r.id]?.year;
  const job = S.jobs[r.id];
  const onPhone = S.lib.tracks.some((t) => t.source_id === r.id);
  const previewing = preview.id === r.id;
  let action;
  if (onPhone) action = `<span class="tag" aria-label="Sur le téléphone">${icon("check")}</span>`;
  else if (job && job.status === "downloading") action = `<span class="tag"><span class="spinner" style="border-color:var(--line);border-top-color:var(--accent)"></span></span>`;
  else action = `<button class="icon-btn accent" data-action="yt-download" data-id="${esc(r.id)}" aria-label="Télécharger sur le téléphone">${icon("download")}</button>`;
  let status = "";
  if (job && !onPhone) status = `<div class="yt-status${job.status === "error" ? " error" : ""}">${esc(jobText(job))}</div>`;
  else if (onPhone) status = `<div class="yt-status">Sur le téléphone</div>`;
  return `<div class="yt-row${previewing ? " previewing" : ""}">
    <button class="yt-thumb" data-action="yt-preview" data-id="${esc(r.id)}" aria-label="${previewing ? "Arrêter l'aperçu" : "Écouter un aperçu"}">
      <img src="${esc(r.thumb)}" alt="" loading="lazy">
      <span class="badge">${previewing && preview.loading ? '<span class="spinner"></span>' : icon(previewing ? "pause" : "play")}</span></button>
    <div style="min-width:0"><div class="row-title">${esc(r.title)}</div><div class="row-sub">${esc(r.artist)}</div>
      <div class="yt-meta">${year ? `<span>${year}</span>` : ""}<span>${fmtTime(r.duration)}</span></div>${status}</div>
    ${action}</div>`;
}

function jobText(job) {
  if (job.status === "error") return job.error || "Échec du téléchargement";
  return job.progress ? `Téléchargement… ${Math.round(job.progress * 100)} %` : "Préparation…";
}

/** Avancement d'un telechargement sur le telephone (evenement "ytdl"). */
function onPhoneDownload(e) {
  S.jobs[e.id] = { ...(S.jobs[e.id] || {}), ...e };
  if (e.status === "done") {
    loadLibrary();
    const r = (S.search.results || []).find((x) => x.id === e.id);
    toast(`${r ? r.title : "Musique"} : prête à écouter`);
    const t = S.lib.tracks.find((x) => x.source_id === e.id);
    if (t && t.artist && t.artist !== "Artiste inconnu" && SUG.lastDownload?.title !== t.title) {
      SUG.lastDownload = { artist: t.artist, title: t.title };  // suggestions sous la recherche
      if (S.view.name === "search") refresh();
    }
    if (S.lib.pc && S.lib.auto_sync !== false) startSync(true);  // a la maison : le PC s'en occupe tout de suite
  } else if (e.status === "error") {
    toast(e.error || "Téléchargement impossible", "error");
  }
  if (S.view.name === "search") renderResults();
  else if (S.view.name === "friends" && e.status !== "downloading") refresh();
}

// --- Aperçu (30 secondes, sans télécharger) ---

const PREVIEW_SECONDS = 30;
const previewAudio = document.getElementById("preview");
const preview = { id: null, loading: false, stopAt: 0 };

/** L'apercu sert dans la recherche et dans les musiques recues d'amis. */
function renderPreviewTargets() {
  if (S.view.name === "search") renderResults();
  else if (S.view.name === "friends") refresh();
}

function stopPreview() {
  if (!preview.id) return;
  previewAudio.pause();
  previewAudio.removeAttribute("src");
  previewAudio.load();
  Object.assign(preview, { id: null, loading: false, stopAt: 0 });
  renderPreviewTargets();
}

async function startPreview(id, info = null) {
  if (isGuest()) { toast("Quitte d'abord la séance d'écoute"); return; }
  const r = info || (S.search.results || []).find((x) => x.id === id);
  if (!r) return;
  stopPreview();
  A.command("pause", 0);  // l'aperçu remplace la musique en cours
  Object.assign(preview, { id, loading: true });
  renderPreviewTargets();
  try {
    const data = await yt("ytStream", id);
    if (preview.id !== id) return;
    const start = r.duration ? Math.min(r.duration * 0.3, Math.max(0, r.duration - PREVIEW_SECONDS)) : 0;
    previewAudio.src = data.url;
    previewAudio.addEventListener("loadedmetadata", () => { previewAudio.currentTime = start; }, { once: true });
    await previewAudio.play();
    preview.loading = false;
    preview.stopAt = start + PREVIEW_SECONDS;
    renderPreviewTargets();
  } catch (e) {
    if (preview.id === id) { stopPreview(); toast(`Aperçu impossible : ${e.message || e}`, "error"); }
  }
}
previewAudio.addEventListener("timeupdate", () => { if (preview.stopAt && previewAudio.currentTime >= preview.stopAt) stopPreview(); });
previewAudio.addEventListener("ended", stopPreview);

// --- Réglages ---

VIEWS.settings = () => {
  const pc = S.lib.pc;
  const current = S.lib.theme_override || "";
  const pcTheme = themeById(S.lib.theme === "cameleon" ? "prune" : S.lib.theme);
  const card = (id, t, label) => `<button class="theme-card${current === id ? " active" : ""}" data-action="set-theme" data-theme="${id}">
      <div class="theme-swatch" style="background:${t[2]}"><b style="background:${t[6]}"></b><i style="background:${t[9]}"></i></div>
      <div class="theme-name">${esc(label)}</div></button>`;
  let html = `<h1 class="title">Réglages</h1><p class="sub">Audora ${esc(A.version ? A.version() : "")} pour Android</p>${statsSettingHTML()}`;

  html += `<section class="settings-section"><h2>Apparence</h2><div class="theme-grid">
    ${card("", pcTheme, "Comme le PC")}${THEMES.map((t) => card(t[0], t, t[1])).join("")}</div></section>`;

  html += `<section class="settings-section"><h2>PC et synchronisation</h2><div class="panel">`;
  if (pc) {
    const last = S.lib.last_sync ? new Date(S.lib.last_sync * 1000).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "jamais";
    const pct = S.syncTotal ? Math.round((S.syncDone / S.syncTotal) * 100) : 0;
    html += `<h3>${icon("pc")} ${esc(pc.name || "PC")}</h3><p>Dernière synchro : ${esc(last)}</p>
      ${S.syncing ? `<div class="bar"><span style="width:${pct}%"></span></div><p class="hint">${esc(S.syncMsg)}${S.syncTotal ? ` (${S.syncDone}/${S.syncTotal})` : ""}</p>`
        : S.syncMsg ? `<p class="hint">${esc(S.syncMsg)}</p>` : ""}
      <button class="btn primary block" data-action="sync" ${S.syncing ? "disabled" : ""}>${icon("sync")}${S.syncing ? "Synchronisation…" : "Synchroniser maintenant"}</button>
      <div class="setting-row" style="margin-top:8px"><div><div class="label">Synchroniser à l'ouverture</div>
        <div class="desc">Quand ton PC est allumé, sur le même Wi-Fi.</div></div>
        <button class="switch${S.lib.auto_sync !== false ? " on" : ""}" data-action="toggle-auto-sync" aria-label="Synchroniser à l'ouverture"></button></div>
      <div class="setting-row"><div><div class="label">Synchroniser en arrière-plan</div>
        <div class="desc">Toutes les 15 minutes environ, sur Wi-Fi, même appli fermée.</div></div>
        <button class="switch${S.lib.background_sync !== false ? " on" : ""}" data-action="toggle-background-sync" aria-label="Synchroniser en arrière-plan"></button></div>
      ${(S.lib.pending_downloads || []).length ? `<p class="hint">${plural(S.lib.pending_downloads.length, "téléchargement")} en attente du PC : envoyé${S.lib.pending_downloads.length > 1 ? "s" : ""} à la prochaine synchro.</p>` : ""}
      <button class="link-btn" data-action="unpair">Dissocier ce PC</button>`;
  } else {
    html += `<h3>Associer ton PC</h3>
      <ol class="steps"><li>Sur le PC, ouvre Audora, puis la page « Téléphone ».</li>
        <li>Active la synchronisation et touche « Afficher un code d'association ».</li>
        <li>Ici, choisis ton PC puis saisis le code.</li></ol>
      <button class="btn block" data-action="discover" ${S.discovering ? "disabled" : ""}>${S.discovering ? "Recherche…" : "Rechercher mon PC"}</button>
      <div id="found" style="margin-top:12px">${foundHTML()}</div>
      <input class="field code-field" id="code" inputmode="numeric" maxlength="7" placeholder="000000" autocomplete="off">
      <button class="btn primary block" data-action="pair">Associer</button>
      <button class="link-btn" data-action="manual-host">Mon PC n'apparaît pas : saisir son adresse</button>
      <input class="field" id="manual-host" placeholder="Adresse du PC, ex. 192.168.1.20" hidden>`;
  }
  html += `</div></section>`;

  const st = S.storage;
  const fade = S.lib.crossfade || 0;
  html += `<section class="settings-section"><h2>Lecture</h2><div class="panel">
    <div class="setting-row"><div><div class="label">Fondu enchaîné</div><div class="desc">Le titre suivant démarre en fondu pendant que l'actuel se termine.</div></div></div>
    <div class="segmented fade-choice">${[[0, "Non"], [3, "3 s"], [5, "5 s"], [8, "8 s"]].map(([v, l]) =>
      `<button class="${fade === v ? "active" : ""}" data-action="set-crossfade" data-value="${v}">${l}</button>`).join("")}</div>
    <div class="setting-row"><div><div class="label">Volume égalisé</div>
      <div class="desc">Tous les morceaux sonnent aussi fort (mesurés par Audora sur ton PC).</div></div>
      <button class="switch${S.lib.normalize !== false ? " on" : ""}" data-action="toggle-normalize" aria-label="Volume égalisé"></button></div>
    <div class="setting-row"><div><div class="label">Mode Spatial</div>
      <div class="desc">Élargit le son stéréo, pour plus d'espace au casque.</div></div>
      <button class="switch${S.lib.spatial ? " on" : ""}" data-action="toggle-spatial" aria-label="Mode Spatial"></button></div>
    <div class="setting-row"><div><div class="label">Lecture sans interruption</div>
      <div class="desc">${S.batteryRestricted ? "Android peut couper la musique écran éteint pour économiser la batterie." : "Audora est autorisé à jouer écran éteint."}</div></div>
      ${S.batteryRestricted ? `<button class="btn" data-action="battery-exempt">Autoriser</button>` : `<span class="tag">${icon("check")}</span>`}</div>
  </div></section>`;
  const apk = updateAvailable();
  if (apk) html += `<section class="settings-section"><h2>Mise à jour</h2><div class="banner"><div><strong>Version ${esc(apk.version_name || "")} disponible</strong>
    <div class="hint">Elle s'installe par-dessus : tes musiques et réglages restent.</div></div><button class="btn primary" data-action="install-update">Installer</button></div></section>`;
  html += `<section class="settings-section"><h2>Stockage</h2>`;
  if (st) {
    html += st.options.map((o) => `<button class="storage-option${o.index === st.current ? " active" : ""}" data-action="move-storage" data-index="${o.index}" ${S.moving ? "disabled" : ""}>
        <span class="radio"></span><span><span class="label" style="font-weight:700">${esc(o.label)}</span><br>
        <span class="hint">${fmtSize(o.free)} libres sur ${fmtSize(o.total)}</span></span></button>`).join("");
    if (st.options.length < 2) html += `<p class="hint">Aucune carte SD détectée : les musiques sont dans la mémoire du téléphone.</p>`;
    html += S.moving
      ? `<div class="bar"><span style="width:${S.moving.total ? Math.round((S.moving.done / S.moving.total) * 100) : 0}%"></span></div><p class="hint">Déplacement des musiques…</p>`
      : `<p class="hint">Audora utilise ${fmtSize(st.used)} pour ${plural(st.count, "titre")}.</p>`;
  } else {
    html += `<p class="hint">Calcul de la place utilisée…</p>`;
  }
  html += `<button class="btn danger block" data-action="remove-all" style="margin-top:10px" ${S.lib.tracks.length ? "" : "disabled"}>${icon("trash")}Supprimer toutes les musiques</button>
    <p class="hint" style="margin-top:8px">Supprime du téléphone toutes les musiques reçues d'Audora. Elles restent sur ton PC.</p></section>`;
  html += `<section class="settings-section"><h2>À propos</h2>
    <p class="hint">Audora pour Android est un logiciel libre (licence GPL v3). La recherche et le téléchargement sur le téléphone
      utilisent NewPipe Extractor (GPL v3). Code source :</p>
    <button class="btn block" data-action="open-source">github.com/MisterTyope/Audora</button></section>`;
  return html;
};

MOUNTS.settings = () => {
  // Calcul de la place utilisee en arriere-plan : la page s'affiche tout de suite
  // (avec les chiffres de la derniere fois), puis se met a jour.
  if (A.requestStorageInfo) { A.requestStorageInfo(); return; }
  try { S.storage = JSON.parse(A.storageInfo()); } catch { S.storage = null; }
  if (S.storage && !$(".storage-option")) refresh();
};

function foundHTML() {
  if (S.found === null) return "";
  if (!S.found.length) return `<p class="hint">Aucun PC trouvé. Vérifie qu'Audora est ouvert, que la synchronisation est activée, et que tu es sur le même Wi-Fi.</p>`;
  return S.found.map((p) => `<button class="pc-choice${S.chosenHost === p.host ? " selected" : ""}" data-action="choose-pc" data-host="${esc(p.host)}">
    ${icon("pc")}<span>${esc(p.name)}<br><span class="hint">${esc(p.host)}</span></span></button>`).join("");
}

// ---------- Navigation ----------

function go(name, param = null, push = false) {
  if (name !== "search") stopPreview();
  if (push) S.stack.push({ ...S.view, scroll: $("#view").scrollTop });
  else S.stack = [];
  if (name === "duplicates") S.dupes = null;  // sélection recalculée à chaque ouverture
  S.view = { name, param };
  render();
  $("#view").scrollTop = 0;
}

function render() {
  if (S.view.name !== "refused") stopRefused();
  S.lists = {};
  $("#view").innerHTML = VIEWS[S.view.name](S.view.param);
  MOUNTS[S.view.name]?.();
  const tab = { artist: "library", playlist: "library", duplicates: "library" }[S.view.name] || S.view.name;
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === tab));
}

/** Re-rend la vue sans perdre le défilement ni la saisie en cours. */
function refresh() {
  const el = $("#view");
  const scroll = el.scrollTop;
  const active = document.activeElement;
  const focusId = active && el.contains(active) && active.id ? active.id : null;
  const values = {};
  $$("input[id]", el).forEach((i) => (values[i.id] = i.value));
  render();
  for (const [id, v] of Object.entries(values)) { const i = document.getElementById(id); if (i && !i.value) i.value = v; }
  el.scrollTop = scroll;
  if (focusId) document.getElementById(focusId)?.focus();
}

window.onBack = () => {
  if ($("#sheet-root").firstChild) { closeSheet(); return true; }
  if (!$("#player").hidden) { $("#player").hidden = true; return true; }
  if (S.stack.length) {
    const prev = S.stack.pop();
    S.view = { name: prev.name, param: prev.param };
    render();
    $("#view").scrollTop = prev.scroll || 0;
    return true;
  }
  if (S.view.name !== "home") { go("home"); return true; }
  return false;
};

// ---------- Lecteur ----------

const current = () => (S.player.remote ? { id: S.player.track, remote: true, ...S.player.remote } : S.byId.get(S.player.track));

function sleepText(p) {
  if (p.sleep_end_of_track) return "Arrêt à la fin du titre";
  if (p.sleep_at > 0) return `Arrêt dans ${Math.max(1, Math.ceil((p.sleep_at - Date.now()) / 60000))} min`;
  return "";
}

function updatePlayer() {
  const p = S.player;
  const t = current();
  if (t?.id !== S.lastChameleonTrack) { S.lastChameleonTrack = t?.id; updateChameleon(t); }
  const sleep = sleepText(p);
  $("#sleep-status").textContent = sleep;
  $("#btn-sleep").classList.toggle("on", !!sleep);
  document.body.classList.toggle("has-mini", !!t);
  $("#mini").hidden = !t;
  const playIcon = icon(p.playing ? "pause" : "play");
  $("#mini-play").innerHTML = playIcon;
  $("#btn-play").innerHTML = playIcon;
  if (t) {
    $("#mini-title").textContent = t.title;
    $("#mini-artist").textContent = t.artist;
    $("#mini-cover").innerHTML = coverHTML(t);
    $("#player-title").textContent = t.title;
    $("#player-artist").textContent = t.artist;
    $("#player-cover").innerHTML = coverHTML(t);
    $("#player-bg").style.backgroundImage = t.remote ? (t.thumb ? `url("${t.thumb}")` : "none") : t.cover ? `url("/cover/${t.id}?v=${t.mtime || 0}")` : "none";
  }
  if (p.playing) stopPreview();
  $("#btn-shuffle").classList.toggle("on", !!p.shuffle);
  $("#btn-repeat").classList.toggle("on", p.repeat === "all");
  $("#btn-repeat").classList.toggle("on-one", p.repeat === "one");
  updateTime();
  $$(".row[data-track]").forEach((r) => r.classList.toggle("playing", +r.dataset.track === p.track));
  if (!$("#queue").hidden) renderQueue();
}

let seeking = false;
function updateTime() {
  const p = S.player;
  const dur = (p.duration || 0) / 1000;
  const pos = (p.position || 0) / 1000;
  const frac = dur ? Math.min(1, pos / dur) : 0;
  $("#mini-progress").style.width = `${frac * 100}%`;
  if (seeking) return;
  $("#seek").value = Math.round(frac * 1000);
  $("#seek").style.setProperty("--fill", `${frac * 100}%`);
  $("#t-cur").textContent = fmtTime(pos);
  $("#t-total").textContent = fmtTime(dur || current()?.duration);
  if (!$("#lyrics").hidden) { renderLyrics(); syncLyrics(); }
}

// Glisser-deposer : file d'attente et playlists remises dans l'ordre voulu.
document.addEventListener("reorder", (e) => {
  const { kind, id, from, to } = e.detail;
  if (kind === "queue") {
    const start = (S.player.index ?? -1) + 1;
    S.player.queue = [...S.player.queue.slice(0, start), ...AudoraReorder.move(S.player.queue.slice(start), from, to)];
    renderQueue();  // affichage immediat, le lecteur confirme juste apres
    A.moveInQueue(start + from, start + to);
  } else if (kind === "playlist") {
    const pl = S.lib.playlists.find((p) => p.id === +id);
    if (!pl) return;
    A.updatePlaylist(pl.id, "", JSON.stringify(AudoraReorder.move(pl.track_ids, from, to)));
    const scroll = $("#view").scrollTop;
    loadLibrary();
    refresh();
    $("#view").scrollTop = scroll;
  }
});

// ---------- Sonnerie, notification ou alarme a partir d'un passage ----------

const RT = { start: 0, length: 20, type: "ringtone", busy: false, result: null };

VIEWS.ringtone = (id) => {
  const t = S.byId.get(id);
  if (!t) return backButton() + `<p class="hint">Titre introuvable.</p>`;
  const dur = Math.floor(t.duration || 0);
  RT.start = Math.min(RT.start, Math.max(0, dur - 5));
  const lengths = RT.type === "notification" ? [3, 5, 8, 12] : [10, 20, 30, 40];
  if (!lengths.includes(RT.length)) RT.length = lengths[1];
  const r = RT.result;
  return backButton() + `<h1 class="title">Créer une sonnerie</h1><p class="sub">${esc(t.title)} · ${esc(t.artist)}</p>
    <section class="settings-section"><h2>Usage</h2><div class="segmented" style="grid-template-columns:repeat(3,1fr)">
      ${[["ringtone", "Sonnerie"], ["notification", "Notification"], ["alarm", "Alarme"]].map(([v, l]) =>
        `<button class="${RT.type === v ? "active" : ""}" data-action="rt-type" data-value="${v}">${l}</button>`).join("")}</div></section>
    <section class="settings-section"><h2>Début du passage : ${fmtTime(RT.start)}</h2>
      <input type="range" class="seek" id="rt-start" min="0" max="${Math.max(0, dur - 3)}" value="${RT.start}" style="width:100%">
      <h2 style="margin-top:16px">Durée</h2><div class="segmented" style="grid-template-columns:repeat(4,1fr)">
      ${lengths.map((v) => `<button class="${RT.length === v ? "active" : ""}" data-action="rt-length" data-value="${v}">${v} s</button>`).join("")}</div>
      <p class="hint">De ${fmtTime(RT.start)} à ${fmtTime(Math.min(dur, RT.start + RT.length))}</p></section>
    <button class="btn block" data-action="rt-listen" style="margin-bottom:10px">${icon("play")}Écouter le passage</button>
    <button class="btn primary block" data-action="rt-create" ${RT.busy ? "disabled" : ""}>${RT.busy ? "Création…" : "Créer et appliquer"}</button>
    ${r ? (r.ok ? `<div class="banner" style="margin-top:14px"><div>${r.type === "alarm"
        ? "Ajouté aux sons d'alarme. Dans ton appli Horloge, choisis « Audora - " + esc(t.title) + " » comme son de l'alarme voulue."
        : r.applied ? `C'est ta nouvelle ${r.type === "notification" ? "son de notification" : "sonnerie"} !`
          : "Son enregistré. Autorise Audora à modifier les paramètres système, puis touche « Appliquer »."}
        ${r.fades ? "" : `<div class="hint">Découpé sur le téléphone (sans fondu) : avec le PC allumé, le passage a un fondu.</div>`}</div>
        ${r.applied || r.type === "alarm" ? "" : `<button class="btn" data-action="rt-permission">Autoriser</button><button class="btn primary" data-action="rt-apply">Appliquer</button>`}</div>`
      : `<p class="hint" style="color:#ff7a85;margin-top:12px">${esc(r.message || "Création impossible.")}</p>`) : ""}`;
};

MOUNTS.ringtone = () => {
  const el = $("#rt-start");
  if (el) el.addEventListener("input", () => { RT.start = +el.value; el.closest("section").querySelector("h2").textContent = `Début du passage : ${fmtTime(RT.start)}`; });
  if (el) el.addEventListener("change", () => { const y = $("#view").scrollTop; render(); $("#view").scrollTop = y; });
};

// ---------- Paroles (recues du PC a la synchro, disponibles hors ligne) ----------

const lyricsState = { id: null, lines: [], active: -1 };

function parseLrc(lrc) {
  const lines = [];
  for (const raw of (lrc || "").split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const m of stamps) lines.push({ t: +m[1] * 60 + +m[2], text });
  }
  return lines.sort((a, b) => a.t - b.t);
}

function renderLyrics() {
  const t = current();
  const box = $("#lyrics");
  if (!t || box.hidden) return;
  if (lyricsState.id === t.id) return;
  lyricsState.id = t.id;
  lyricsState.active = -1;
  let found = null;
  try { found = JSON.parse(A.lyrics ? A.lyrics(t.id) || "null" : "null"); } catch { found = null; }
  const lines = parseLrc(found?.synced).filter((l, i, all) => l.text || (all[i + 1] && all[i + 1].t - l.t > 4));
  lyricsState.lines = lines;
  box.innerHTML = lines.length
    ? lines.map((l, i) => `<button class="lyric" data-action="lyric-seek" data-index="${i}">${l.text ? esc(l.text) : "♪"}</button>`).join("")
    : found?.plain
      ? `<div class="lyrics-plain">${esc(found.plain).replace(/\n/g, "<br>")}</div>`
      : `<p class="hint" style="text-align:center;margin-top:30vh">Pas de paroles pour ce titre.<br>Elles arrivent du PC à la synchronisation.</p>`;
  syncLyrics();
}

function syncLyrics() {
  const lines = lyricsState.lines;
  if (!lines.length || $("#lyrics").hidden) return;
  const pos = (S.player.position || 0) / 1000 + 0.3;
  let index = -1;
  for (let i = 0; i < lines.length && lines[i].t <= pos; i++) index = i;
  if (index === lyricsState.active) return;
  lyricsState.active = index;
  const els = $$("#lyrics .lyric");
  els.forEach((el, i) => { el.classList.toggle("current", i === index); el.classList.toggle("past", i < index); });
  els[index]?.scrollIntoView({ block: "center", behavior: "smooth" });
}

function renderQueue() {
  const q = S.player.queue || [];
  const i = S.player.index ?? -1;
  const upcoming = q.slice(i + 1).map((id, k) => ({ t: S.byId.get(id), index: i + 1 + k })).filter((x) => x.t);
  $("#queue").innerHTML = `<div class="queue-label">À suivre</div>` + (upcoming.length
    ? `<div data-reorder="queue">${upcoming.map(({ t, index }) => `<div class="row" data-action="jump" data-index="${index}" data-reorder-item>${coverHTML(t)}
        <div style="min-width:0"><div class="row-title">${esc(t.title)}</div><div class="row-sub">${esc(t.artist)}</div></div>${gripHTML()}</div>`).join("")}</div>`
    : `<p class="hint">Rien après ce titre.</p>`);
}

// Position : Android ne pousse pas chaque seconde, on la demande pendant la lecture.
setInterval(() => {
  if (!S.player.playing || document.hidden) return;
  try { S.player = JSON.parse(A.state()); } catch { return; }
  updateTime();
}, 500);

// ---------- Menus, confirmations, toasts ----------

function openSheet(html) {
  $("#sheet-root").innerHTML = `<div class="sheet-backdrop" data-action="close-sheet"><div class="sheet">${html}</div></div>`;
}
function closeSheet() { $("#sheet-root").innerHTML = ""; }

function promptSheet(title, value, okLabel, onOk) {
  openSheet(`<div class="sheet-head"><div class="row-title" style="font-size:17px">${esc(title)}</div></div>
    <div style="padding:0 8px"><input class="field" id="prompt-input" maxlength="80" value="${esc(value)}" placeholder="Nom"></div>
    <div class="confirm-actions"><button class="btn" data-action="close-sheet-btn">Annuler</button>
      <button class="btn primary" data-action="prompt-ok">${esc(okLabel)}</button></div>`);
  promptAction = onOk;
  setTimeout(() => $("#prompt-input")?.focus(), 50);
}
let promptAction = null;

function confirmSheet(title, text, okLabel, onOk) {
  openSheet(`<div class="sheet-head"><div class="row-title" style="font-size:17px">${esc(title)}</div></div>
    <p class="confirm-text">${esc(text)}</p>
    <div class="confirm-actions"><button class="btn" data-action="close-sheet-btn">Annuler</button>
      <button class="btn danger" data-action="confirm-ok">${esc(okLabel)}</button></div>`);
  confirmAction = onOk;
}
let confirmAction = null;

function trackMenu(id, playlistId = null, pindex = null) {
  const t = S.byId.get(id);
  if (!t) return;
  openSheet(`<div class="sheet-head">${coverHTML(t)}<div style="min-width:0"><div class="row-title">${esc(t.title)}</div><div class="row-sub">${esc(t.artist)}</div></div></div>
    <button class="item" data-action="play-next" data-track="${id}">${icon("play-next")}Lire ensuite</button>
    <button class="item" data-action="add-queue" data-track="${id}">${icon("list-plus")}Ajouter à la file d'attente</button>
    <button class="item" data-action="radio" data-track="${id}">${icon("radio")}Lancer une radio</button>
    ${A.suggest && t.artist && t.artist !== "Artiste inconnu" ? `<button class="item" data-action="similar" data-track="${id}">${icon("sparkle")}Musiques similaires</button>` : ""}
    ${t.provisional ? `<p class="note">Téléchargé sur le téléphone. À la prochaine synchro avec le PC, il sera remplacé par sa version en qualité maximale (blancs coupés, pochette, paroles) : tu pourras alors l'ajouter à une playlist ou en faire une sonnerie.</p>`
      : `<button class="item" data-action="open-ringtone" data-track="${id}">${icon("moon")}Créer une sonnerie…</button>
    <button class="item" data-action="pick-playlist" data-track="${id}">${icon("plus")}Ajouter à une playlist…</button>`}
    ${playlistId != null ? `<button class="item" data-action="playlist-remove-track" data-id="${playlistId}" data-pindex="${pindex}">${icon("close")}Retirer de cette playlist</button>` : ""}
    ${!t.provisional && confirmedFriends().length ? `<button class="item" data-action="friend-share" data-track="${id}">${icon("send")}Envoyer à un ami…</button>` : ""}
    <button class="item" data-action="goto-artist" data-artist="${esc(t.artist)}">${icon("user")}Aller à l'artiste</button>
    ${t.direct ? `<button class="item danger" data-action="remove" data-track="${id}">${icon("trash")}Retirer du téléphone</button>`
      : `<p class="note">Ce titre vient d'une playlist envoyée depuis le PC : retire la playlist depuis Audora sur le PC.</p>`}`);
}

function toast(msg, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), kind === "error" ? 5000 : 2600);
}

// ---------- Synchro ----------

function startSync(silent = false) {
  if (S.syncing || !S.lib.pc) return;
  S.syncing = true;
  S.syncSilent = silent;
  S.syncMsg = "Recherche du PC…";
  S.syncDone = S.syncTotal = 0;
  if (S.view.name === "settings") refresh();
  A.sync();
}

// ---------- Actions ----------

// ---------- Amis : s'envoyer des musiques, écouter ensemble (voir Social.java) ----------

Object.assign(ICONS, {
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
  send: '<path d="M21 3 3 10.5l7 3 3 7z"/><path d="m10 13.5 4.5-4.5"/>',
  heart: '<path d="M12 20s-7.5-4.6-9-9.5C2 6.9 4.4 4 7.5 4c2 0 3.5 1.2 4.5 2.6C13 5.2 14.5 4 16.5 4 19.6 4 22 6.9 21 10.5 19.5 15.4 12 20 12 20z"/>',
  "thumb-down": '<path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H6.7a2 2 0 0 0-2 1.7l-1.4 9A2 2 0 0 0 5.3 15z"/><path d="M17 2h3v11h-3"/>',
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><rect x="2.5" y="14" width="5" height="7" rx="1.5"/><rect x="16.5" y="14" width="5" height="7" rx="1.5"/>',
});

const SOC = { state: null };
const social = (method, ...args) => new Promise((resolve, reject) => {
  const id = String(++requestSeq);
  pending.set(id, { resolve, reject });
  A.social(id, method, JSON.stringify(args));
});
const ytThumb = (yt) => `https://i.ytimg.com/vi/${encodeURIComponent(yt)}/mqdefault.jpg`;
const isGuest = () => !!SOC.state?.session && !SOC.state.session.host;
const confirmedFriends = () => (SOC.state?.friends || []).filter((f) => f.confirmed);

// Marques qui coupent les applis en arriere-plan : le reglage a changer pour garder les
// notifications des amis et la synchro (en plus de l'economie de batterie).
const OEM_TIPS = {
  xiaomi: "Xiaomi : Paramètres › Applications › Audora › active « Démarrage automatique » et mets l'économie de batterie sur « Aucune restriction ».",
  redmi: "Xiaomi : Paramètres › Applications › Audora › active « Démarrage automatique » et mets l'économie de batterie sur « Aucune restriction ».",
  poco: "Xiaomi : Paramètres › Applications › Audora › active « Démarrage automatique » et mets l'économie de batterie sur « Aucune restriction ».",
  huawei: "Huawei : Paramètres › Batterie › Lancement d'applications › Audora : choisis « Gérer manuellement » et coche les trois options.",
  honor: "Honor : Paramètres › Batterie › Lancement d'applications › Audora : choisis « Gérer manuellement » et coche les trois options.",
  samsung: "Samsung : Paramètres › Batterie › Limites d'utilisation en arrière-plan : vérifie qu'Audora n'est pas dans les « applications en veille ».",
  oneplus: "OnePlus : Paramètres › Batterie › Optimisation de la batterie › Audora : « Ne pas optimiser ».",
  oppo: "Oppo : Paramètres › Batterie › Audora : autorise l'activité en arrière-plan et le démarrage automatique.",
  realme: "Realme : Paramètres › Batterie › Audora : autorise l'activité en arrière-plan et le démarrage automatique.",
  vivo: "Vivo : Paramètres › Batterie › Consommation en arrière-plan › Audora : autorise.",
};
const oemTip = () => { try { return OEM_TIPS[A.manufacturer ? A.manufacturer() : ""] || ""; } catch { return ""; } };

function guestBlocked() {
  if (!isGuest()) return false;
  toast(`C'est ${SOC.state.session.host_name || "l'hôte"} qui choisit la musique`);
  return true;
}

async function loadSocial() {
  if (!A.social) return;
  try { SOC.state = await social("state"); } catch { return; }
  const st = SOC.state;
  const count = (st.inbox || []).filter((i) => !i.status).length + (st.session_invites || []).length;
  const badge = $("#friends-badge");
  if (badge) {
    badge.hidden = !count && !st.session;
    badge.textContent = st.session ? "●" : String(count);
    badge.classList.toggle("live", !!st.session);
  }
  if (S.view.name === "friends") refresh();
}

VIEWS.friends = () => {
  const st = SOC.state;
  let html = pageHead("Amis", "Envoyez-vous des musiques et écoutez ensemble, chacun chez soi");
  if (!A.social) return html + `<p class="hint">Mets l'appli à jour pour utiliser les amis.</p>`;
  if (!st) { loadSocial(); return html + `<p class="muted">Chargement…</p>`; }

  html += `<section class="settings-section"><h2>Écouter ensemble</h2>${sessionHTML()}</section>`;
  const inbox = st.inbox || [];
  html += `<section class="settings-section"><h2>Reçus</h2>${inbox.length ? inbox.map(inboxHTML).join("")
    : `<p class="hint">Quand un ami t'envoie une musique, elle arrive ici : écoute un extrait, télécharge-la, dis-lui si tu aimes.</p>`}</section>`;
  const recaps = st.recaps || [];
  if (recaps.length) {
    html += `<section class="settings-section"><h2>Récaps reçus</h2>${recaps.map((r) => `<div class="soc-card recap-row"><div class="recap-badge">${r.year}</div>
      <div style="min-width:0"><div class="row-title">Le récap ${r.year} de ${esc(r.from_name)}</div>
        <div class="row-sub">Reçu le ${new Date(r.received * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}</div></div>
      <button class="btn primary small" data-action="open-friend-recap" data-mid="${esc(r.mid)}">Voir</button></div>`).join("")}</section>`;
  }
  const sent = (st.sent || []).slice(0, 30);
  if (sent.length) html += `<section class="settings-section"><h2>Envoyés</h2>${sent.map(sentHTML).join("")}</section>`;
  const friends = st.friends || [];
  html += `<section class="settings-section"><h2>Mes amis</h2>
    ${friends.map((f) => `<div class="friend-line"><div class="friend-avatar">${esc((f.name || "?").charAt(0).toUpperCase())}</div>
      <div style="min-width:0"><div class="row-title">${esc(f.name || "Invitation envoyée")}</div>
        <div class="row-sub">${f.confirmed ? "Ami" : `En attente : code ${esc(f.code || "")} (encore ${Math.max(1, Math.ceil(((f.expires || 0) - Date.now() / 1000) / 60))} min)`}</div></div>
      <button class="icon-btn" data-action="friend-remove" data-id="${esc(f.id)}" aria-label="Retirer">${icon("close")}</button></div>`).join("")
      || `<p class="hint">Pas encore d'amis sur Audora : invite-les avec un code.</p>`}
    <div class="soc-actions"><button class="btn primary" data-action="friend-invite">${icon("plus")}Inviter un ami</button>
      <button class="btn" data-action="friend-join">J'ai un code</button></div>
    <p class="hint" style="margin-top:12px">Ton nom pour tes amis : <b>${esc(st.me?.name || "")}</b>
      <button class="btn small" data-action="friend-name" style="margin-left:6px">Changer</button></p>
    <div class="setting-row" style="margin-top:14px"><div><div class="label">Notifications instantanées</div>
        <div class="desc">Reçois tout de suite les musiques et invitations, même appli fermée. Android affiche alors une petite
          notification permanente (tu peux la masquer). Sans ça : environ toutes les 15 minutes.${oemTip() ? `<br><b>${esc(oemTip())}</b>` : ""}</div></div>
      <button class="switch${S.lib.friends_live !== false ? " on" : ""}" data-action="toggle-friends-live" aria-label="Notifications instantanées"></button></div></section>`;
  const r = st.relay;
  if (r) {
    const near = r.limited || r.count >= r.limit * 0.8;
    html += `<div class="soc-card relay-usage${near ? " near" : ""}"><div class="row-title">${r.limited ? "Limite du jour atteinte" : `Messages envoyés aujourd'hui : ${r.count} / ${r.limit}`}</div>
      <div class="row-sub" style="white-space:normal">${r.limited ? "Le relais gratuit qui transporte vos messages (ntfy.sh) n'en accepte plus aujourd'hui. Ça repart demain."
        : "Partages, réactions et écoute ensemble comptent. La limite est partagée par tous les appareils de ta connexion internet."}</div>
      <div class="relay-bar"><span style="width:${Math.min(100, Math.round((r.limited ? r.limit : r.count) / r.limit * 100))}%"></span></div></div>`;
  }
  return html;
};

function sessionHTML() {
  const s = SOC.state.session;
  const emojis = `<div class="emoji-bar">${(SOC.state.emojis || []).map((e) => `<button data-action="session-emoji" data-emoji="${e}">${e}</button>`).join("")}</div>`;
  if (s && s.host) {
    return `<div class="soc-card live"><div class="row-title">Tu animes une séance</div>
      <div class="row-sub">${s.members.length ? `Avec ${s.members.map(esc).join(", ")}` : "En attente de tes amis…"}. Lance la musique que tu veux : ils l'entendent en même temps.</div>
      ${emojis}<div class="soc-actions"><button class="btn small" data-action="session-invite-more">Inviter d'autres amis</button>
      <button class="btn small danger" data-action="session-leave">Terminer</button></div></div>`;
  }
  if (s) {
    const t = s.state?.track;
    const local = t?.yt && S.lib.tracks.some((x) => x.source_id === t.yt);
    return `<div class="soc-card live"><div class="row-title">Séance de ${esc(s.host_name || "ton ami")}</div>
      <div class="row-sub">${t ? `En ce moment : <b>${esc(t.title)}</b>${t.artist ? ` — ${esc(t.artist)}` : ""}` : "En attente de la musique…"}</div>
      ${emojis}<div class="soc-actions">${t?.yt && !local ? `<button class="btn small" data-action="session-download">${icon("download")}Télécharger ce titre</button>` : ""}
      <button class="btn small" data-action="session-leave">Quitter</button></div></div>`;
  }
  let html = (SOC.state.session_invites || []).map((i) => `<div class="soc-card"><div class="row-title">${esc(i.name || "Un ami")} t'invite à écouter ensemble</div>
      <div class="row-sub">Vous entendrez la même musique au même moment.</div>
      <div class="soc-actions"><button class="btn small primary" data-action="session-join" data-sid="${esc(i.sid)}">Rejoindre</button></div></div>`).join("");
  html += confirmedFriends().length ? `<button class="btn block" data-action="session-start">${icon("headphones")}Lancer une séance d'écoute</button>`
    : `<p class="hint">Ajoute d'abord un ami pour écouter ensemble.</p>`;
  return html;
}

function inboxHTML(i) {
  const t = i.track;
  const local = t.yt && S.lib.tracks.find((x) => x.source_id === t.yt);
  const previewing = preview.id === t.yt;
  const job = t.yt ? S.jobs[t.yt] : null;
  const status = { like: "Tu as aimé ❤️", dislike: "Pas pour toi", downloaded: "Téléchargé" }[i.status] || "";
  let main;
  if (local) main = `<span class="yt-status">Sur le téléphone</span>`;
  else if (job && job.status === "downloading") main = `<span class="yt-status">Téléchargement… ${Math.round((job.progress || 0) * 100)} %</span>`;
  else if (t.yt) main = `<button class="btn small primary" data-action="share-download" data-mid="${esc(i.mid)}">${icon("download")}Télécharger</button>`;
  else main = `<button class="btn small" data-action="share-search" data-mid="${esc(i.mid)}">${icon("search")}Chercher</button>`;
  return `<div class="soc-card"><div class="share-item">
    ${t.yt ? `<button class="yt-thumb" data-action="share-preview" data-mid="${esc(i.mid)}"><img src="${ytThumb(t.yt)}" alt="" loading="lazy">
      <span class="badge">${previewing && preview.loading ? '<span class="spinner"></span>' : icon(previewing ? "pause" : "play")}</span></button>`
      : `<div class="yt-thumb">${coverHTML({ title: t.title, artist: t.artist })}</div>`}
    <div style="min-width:0"><div class="row-title">${esc(t.title)}</div><div class="row-sub">${esc(t.artist)}</div>
      <div class="share-meta">De <b>${esc(i.from_name)}</b>${i.note ? ` : « ${esc(i.note)} »` : ""}${status ? ` · ${status}` : ""}</div></div></div>
    <div class="share-buttons">${main}<span style="flex:1"></span>
      <button class="icon-btn${i.status === "like" ? " on" : ""}" data-action="share-react" data-mid="${esc(i.mid)}" data-value="like" aria-label="J'aime">${icon("heart")}</button>
      <button class="icon-btn${i.status === "dislike" ? " on" : ""}" data-action="share-react" data-mid="${esc(i.mid)}" data-value="dislike" aria-label="Pas pour moi">${icon("thumb-down")}</button>
      <button class="icon-btn" data-action="share-dismiss" data-mid="${esc(i.mid)}" aria-label="Retirer">${icon("close")}</button></div></div>`;
}

function sentHTML(s) {
  const names = Object.fromEntries((SOC.state.friends || []).map((f) => [f.id, f.name || "?"]));
  const word = { like: "❤️", dislike: "👎", downloaded: "⬇️" };
  const who = (s.fids || []).map((fid) => `${esc(names[fid] || "?")}${s.reactions?.[fid] ? ` ${word[s.reactions[fid]]}` : ""}`).join(", ");
  return `<div class="soc-card"><div class="share-item">
    <div class="yt-thumb">${s.track.yt ? `<img src="${ytThumb(s.track.yt)}" alt="" loading="lazy">` : coverHTML({ title: s.track.title, artist: s.track.artist })}</div>
    <div style="min-width:0"><div class="row-title">${esc(s.track.title)}</div><div class="row-sub">${esc(s.track.artist)}</div>
      <div class="share-meta">Envoyé à ${who}</div></div></div></div>`;
}

let pickAction = null;
function pickFriendsSheet(title, okLabel, withNote, onOk) {
  const friends = confirmedFriends();
  if (!friends.length) { toast("Ajoute d'abord un ami (onglet Amis)"); return; }
  openSheet(`<div class="sheet-head"><div class="row-title" style="font-size:17px">${esc(title)}</div></div>
    <div class="pick-list">${friends.map((f) => `<label><input type="checkbox" value="${esc(f.id)}"${friends.length === 1 ? " checked" : ""}>${esc(f.name)}</label>`).join("")}</div>
    ${withNote ? `<div style="padding:0 8px"><input class="field" id="share-note" maxlength="280" placeholder="Un petit mot (facultatif)"></div>` : ""}
    <div class="confirm-actions"><button class="btn" data-action="close-sheet-btn">Annuler</button>
      <button class="btn primary" data-action="pick-ok">${esc(okLabel)}</button></div>`);
  pickAction = onOk;
}

function showEmoji(e) {
  const el = document.createElement("div");
  el.className = "emoji-pop";
  el.innerHTML = `<span>${esc(e.value)}</span><small>${esc(e.me ? "Toi" : e.name)}</small>`;
  el.style.right = `${20 + Math.random() * 120}px`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

const socialActions = {
  "friend-invite": async () => {
    try {
      const code = await social("create_invite");
      loadSocial();
      openSheet(`<div class="sheet-head"><div class="row-title" style="font-size:17px">Inviter un ami</div></div>
        <p class="confirm-text">Donne-lui ce code. Dans son Audora, sur téléphone ou PC : <b>Amis › J'ai un code</b>. Valable 15 minutes : sans réponse d'ici là, l'invitation s'annule.</p>
        <div class="invite-code">${esc(code)}</div>
        <div class="confirm-actions"><button class="btn" data-action="share-code" data-code="${esc(code)}">Partager</button>
          <button class="btn primary" data-action="close-sheet-btn">OK</button></div>`);
    } catch (e) { toast(e.message, "error"); }
  },
  "toggle-friends-live": () => {
    S.lib.friends_live = S.lib.friends_live === false;
    A.setSetting("friends_live", String(S.lib.friends_live));
    toast(S.lib.friends_live ? "Notifications instantanées activées" : "Messages des amis relevés environ toutes les 15 minutes");
    refresh();
  },
  "share-code": (el) => {
    const text = `Rejoins-moi sur Audora ! Dans Amis › J'ai un code : ${el.dataset.code}`;
    if (navigator.share) navigator.share({ text }).catch(() => {});
    else navigator.clipboard?.writeText(text).then(() => toast("Copié"));
  },
  "friend-join": () => promptSheet("Code reçu de ton ami", "", "Valider", async (code) => {
    try { toast(`Vous êtes amis avec ${await social("join", code)} !`); loadSocial(); } catch (e) { toast(e.message, "error"); }
  }),
  "friend-name": () => promptSheet("Ton nom pour tes amis", SOC.state?.me?.name || "", "Enregistrer", async (name) => {
    try { SOC.state = await social("set_name", name); refresh(); } catch (e) { toast(e.message, "error"); }
  }),
  "friend-remove": (el) => confirmSheet("Retirer cet ami ?", "Il ne pourra plus t'envoyer de musique, ni t'inviter à écouter.", "Retirer", async () => {
    await social("remove_friend", el.dataset.id); loadSocial();
  }),
  "friend-share": (el) => {
    const t = S.byId.get(+el.dataset.track);
    if (!t) return;
    pickFriendsSheet(`Envoyer « ${t.title} »`, "Envoyer", true, async (fids, note) => {
      try {
        await social("share", fids, { yt: t.source_id || "", title: t.title, artist: t.artist, duration: t.duration }, note);
        toast("Envoyé"); loadSocial();
      } catch (e) { toast(e.message, "error"); }
    });
  },
  "pick-ok": () => {
    const fids = $$(".pick-list input:checked").map((x) => x.value);
    if (!fids.length) { toast("Choisis au moins un ami"); return; }
    const note = $("#share-note")?.value || "";
    closeSheet();
    if (pickAction) pickAction(fids, note);
  },
  "share-preview": (el) => {
    const i = (SOC.state.inbox || []).find((x) => x.mid === el.dataset.mid);
    if (!i) return;
    if (preview.id === i.track.yt) stopPreview();
    else startPreview(i.track.yt, { id: i.track.yt, duration: i.track.duration });
  },
  "share-download": async (el) => {
    const i = (SOC.state.inbox || []).find((x) => x.mid === el.dataset.mid);
    if (!i) return;
    S.jobs[i.track.yt] = { status: "downloading", progress: 0 };
    A.ytDownload(i.track.yt, i.track.title, i.track.artist, `${i.track.artist} - ${i.track.title}`, ytThumb(i.track.yt));
    social("react", i.mid, "downloaded").catch(() => {});
    refresh();
  },
  "share-search": (el) => {
    const i = (SOC.state.inbox || []).find((x) => x.mid === el.dataset.mid);
    if (!i) return;
    go("search");
    runSearch(`${i.track.artist} ${i.track.title}`);
  },
  "share-react": async (el) => {
    try { await social("react", el.dataset.mid, el.dataset.value); } catch (e) { toast(e.message, "error"); }
    loadSocial();
  },
  "share-dismiss": async (el) => { await social("dismiss", el.dataset.mid); loadSocial(); },
  "session-start": () => pickFriendsSheet("Écouter ensemble", "Inviter", false, async (fids) => {
    try { SOC.state = await social("start_session", fids); toast("Invitations envoyées : lance la musique que tu veux"); refresh(); }
    catch (e) { toast(e.message, "error"); }
  }),
  "session-invite-more": () => pickFriendsSheet("Inviter d'autres amis", "Inviter", false, async (fids) => {
    try { await social("invite_more", fids); toast("Invitations envoyées"); } catch (e) { toast(e.message, "error"); }
  }),
  "session-join": async (el) => {
    stopPreview();
    try { SOC.state = await social("join_session", el.dataset.sid); toast("Tu as rejoint la séance"); refresh(); }
    catch (e) { toast(e.message, "error"); }
  },
  "session-leave": async () => {
    const host = SOC.state?.session?.host;
    try { SOC.state = await social("leave_session"); } catch (e) { toast(e.message, "error"); }
    toast(host ? "Séance terminée" : "Tu as quitté la séance");
    loadSocial();
  },
  "session-emoji": (el) => social("emoji", el.dataset.emoji).catch(() => {}),
  "session-download": () => {
    const t = SOC.state?.session?.state?.track;
    if (!t?.yt) return;
    S.jobs[t.yt] = { status: "downloading", progress: 0 };
    A.ytDownload(t.yt, t.title, t.artist, `${t.artist} - ${t.title}`, ytThumb(t.yt));
    toast("Téléchargement…");
  },
};

// ---------- Statistiques et récap de l'année (calculs partagés : shared/stats.js) ----------

Object.assign(ICONS, {
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  bluetooth: '<path d="m7 7 10 10-5 5V2l5 5L7 17"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7z"/>',
  speaker: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
});

const ST = window.AudoraStats;
const STATS = { period: "month" };
const SMONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const statsListens = () => { try { return JSON.parse(A.listens ? A.listens() : "[]"); } catch { return []; } };
const pct = (x) => `${Math.round(x * 100)} %`;
const fmtD = (s) => ST.formatDuration(s);

/** Bandeau du récap sur l'Accueil : du 15 décembre au 15 janvier, pas pour les nouveaux venus. */
function statsEntryHTML() {
  const year = ST.recapBannerYear(statsListens(), S.lib.tracks);
  if (!year || S.recapBannerHidden) return "";
  return `<div class="banner recap-banner"><div><strong>Ton récap ${year} est prêt ✨</strong><div class="hint">Ce que tu as le plus écouté cette année.</div></div>
    <button class="btn primary" data-action="open-recap" data-year="${year}">Voir</button></div>`;
}

/** Suggestions passées en « Pas pour toi » : on peut les réécouter et les remettre. */
const refusedEntryHTML = () => A.suggestDismissed ? `<button class="stats-entry" data-action="open-refused">${icon("undo")}<span><b>Titres refusés</b>
  <small>Réécoute les suggestions passées en « Pas pour toi », remets-les ou télécharge-les</small></span></button>` : "";

/** Accès aux statistiques, en tête des Réglages. */
const statsSettingHTML = () => `<button class="stats-entry" data-action="tab" data-view="stats">${icon("chart")}<span><b>Tes statistiques</b>
  <small>Ce que tu écoutes, quand et comment, et ton récap de l'année</small></span></button>`;

VIEWS.stats = () => {
  const listens = statsListens();
  const s = ST.compute(listens, { ...ST.periodRange(STATS.period), tracks: S.lib.tracks });
  const year = ST.recapYear() || new Date().getFullYear() - 1;
  let html = `${backButton()}<div class="page-head"><div><h1 class="title">Statistiques</h1><p class="sub">Calculées sur ton téléphone${S.lib.pc ? ", avec tes écoutes du PC" : ""}</p></div></div>
    <button class="btn primary block" data-action="open-recap" data-year="${year}" style="margin-bottom:14px">${icon("sparkle")}Ton récap ${year}</button>
    <div class="segmented stats-periods">${[["week", "7 j"], ["month", "30 j"], ["year", "Année"], ["all", "Tout"]].map(([id, label]) =>
      `<button class="${STATS.period === id ? "active" : ""}" data-action="stats-period" data-period="${id}">${label}</button>`).join("")}</div>`;
  if (!s.listens) {
    if (s.downloadCount || s.suggestions.previews) html += `<div class="stats-cards">
      ${card(s.downloadCount, s.downloadCount > 1 ? "téléchargements" : "téléchargement", s.suggestions.kept ? `dont ${s.suggestions.kept} suggérés` : "")}
      ${card(s.suggestions.previews, "extraits suggérés", s.suggestions.previews ? `${s.suggestions.kept} gardés · ${fmtD(s.suggestions.seconds)}` : "")}</div>`;
    return html + `<div class="soc-card"><div class="row-title">Pas encore d'écoute sur cette période</div>
      <div class="row-sub">Audora note tes écoutes depuis la version 1.5.5 : écoute de la musique et reviens ici.</div></div>${refusedEntryHTML()}`;
  }
  html += `<div class="stats-cards">
    ${card(fmtD(s.seconds), "de musique", `${fmtD(s.perDay)} par jour`)}
    ${card(s.listens, s.listens > 1 ? "écoutes" : "écoute", `${pct(s.completedRate)} jusqu'au bout`)}
    ${card(s.activeDays, "jours d'écoute", `record : ${s.streak} d'affilée`)}
    ${card(s.topArtists[0]?.name || "—", "artiste n° 1", s.topArtists[0] ? fmtD(s.topArtists[0].seconds) : "")}
    ${card(s.downloadCount, s.downloadCount > 1 ? "téléchargements" : "téléchargement", s.suggestions.kept ? `dont ${s.suggestions.kept} suggérés` : "")}
    ${card(s.suggestions.previews, "extraits suggérés", s.suggestions.previews ? `${s.suggestions.kept} gardés · ${fmtD(s.suggestions.seconds)}` : "à part du temps d'écoute")}</div>
    ${refusedEntryHTML()}`;
  html += section("Titres les plus écoutés", rank(s.topTracks, (t) => [t.title, t.artist, `${t.count}×`], (t) => t.tid));
  html += section("Artistes", rank(s.topArtists, (a) => [a.name, "", fmtD(a.seconds)]));
  html += section("Genres", s.genres.slice(0, 6).map((g) => `<div class="stats-hbar"><span>${esc(g.name)}</span><i><b style="width:${Math.round(g.share * 100)}%"></b></i><small>${pct(g.share)}</small></div>`).join(""));
  html += section(`Tes heures${s.favoriteHour != null ? ` · surtout vers ${s.favoriteHour} h` : ""}`, bars(s.hours, (i) => (i % 6 === 0 ? `${i}h` : "")));
  html += section(`Tes jours${s.favoriteWeekday ? ` · surtout le ${s.favoriteWeekday}` : ""}`, bars(s.weekdays, (i) => ST.WEEKDAYS[i].slice(0, 3)));
  const total = s.sources.pc + s.sources.phone || 1;
  html += section("Où tu écoutes", `<div class="stats-split"><span style="flex:${s.sources.phone || 0.001}"></span><span style="flex:${s.sources.pc || 0.001}"></span></div>
    <div class="stats-legend"><span>Téléphone <b>${pct(s.sources.phone / total)}</b></span><span>PC <b>${pct(s.sources.pc / total)}</b></span></div>
    <p class="hint">${s.bluetoothDevices ? `${s.bluetoothDevices} appareil${s.bluetoothDevices > 1 ? "s" : ""} Bluetooth${s.topBluetooth ? `, surtout ${esc(s.topBluetooth.name)} (${pct(s.topBluetooth.share)})` : ""}` : "Aucun appareil Bluetooth sur cette période"}</p>
    ${s.devices.slice(0, 5).map((d) => `<div class="stats-device">${icon(d.bluetooth ? "bluetooth" : "speaker")}<span>${esc(d.name)}</span><b>${fmtD(d.seconds)}</b></div>`).join("")}`);
  if (s.discoveries.length) html += section("Découvertes", rank(s.discoveries, (a) => [a.name, "", fmtD(a.seconds)]));
  return html;
};

const card = (value, label, sub) => `<div class="stats-card"><div class="stats-value">${esc(String(value))}</div><div class="stats-label">${esc(label)}</div>${sub ? `<div class="hint">${esc(sub)}</div>` : ""}</div>`;
const section = (title, body) => `<section class="settings-section"><h2>${esc(title)}</h2>${body || `<p class="hint">Rien pour le moment.</p>`}</section>`;

function rank(items, parts, trackId = () => null) {
  if (!items.length) return "";
  return `<ol class="stats-rank">${items.slice(0, 8).map((it, i) => {
    const [title, sub, value] = parts(it);
    const t = trackId(it) != null ? S.byId.get(trackId(it)) : null;
    return `<li><span class="stats-pos">${i + 1}</span>${t ? coverHTML(t) : "<span></span>"}<div style="min-width:0"><div class="row-title">${esc(title)}</div>${sub ? `<div class="row-sub">${esc(sub)}</div>` : ""}</div><b>${esc(value)}</b></li>`;
  }).join("")}</ol>`;
}

function bars(values, label) {
  const max = Math.max(1, ...values);
  return `<div class="stats-bars" style="grid-template-columns:repeat(${values.length},1fr)">${values.map((v, i) =>
    `<div class="stats-bar${v === max ? " top" : ""}"><span style="height:${Math.round((v / max) * 100)}%"></span><small>${label(i)}</small></div>`).join("")}</div>`;
}

// ---------- Récap de l'année, en story ----------

const story = { slides: [], index: 0, timer: null, data: null };
const SLIDE_MS = 6500;

function openRecap(year) {
  startStory(ST.recap(statsListens(), S.lib.tracks, year));
}

/** Récap reçu d'un ami : même story, avec son nom. */
function startStory(r, from = null) {
  story.data = r;
  story.from = from;
  story.slides = recapSlides(r);
  story.index = 0;
  let root = $("#story");
  if (!root) {
    root = document.createElement("div");
    root.id = "story";
    root.className = "story";
    document.body.appendChild(root);
  }
  root.hidden = false;
  showSlide();
}

function closeRecap() {
  clearTimeout(story.timer);
  const root = $("#story");
  if (root) root.hidden = true;
}

function recapSlides(r) {
  const coverOf = (t) => { const x = t && t.tid != null ? S.byId.get(t.tid) : null; return x?.cover ? `<img src="/cover/${x.id}?v=${x.mtime || 0}" alt="">` : ""; };
  const artistCover = (name) => { const x = S.lib.tracks.find((t) => t.artist === name && t.cover); return x ? `<img src="/cover/${x.id}?v=${x.mtime || 0}" alt="">` : ""; };
  const named = (r.genres || []).filter((g) => g.name !== "Autres");
  const slides = [`<div class="story-kicker">${story.from ? `Le récap de ${esc(story.from)}` : r.mini ? "Ton mini-récap" : "Ton récap"}</div><h1 class="story-big">${r.year}<br>en musique</h1>
    <p>${r.mini ? "Les statistiques détaillées arrivent cette année : voici déjà ce qu'Audora sait de ton année." : "Prêt ? Voici ton année."}</p>`];
  if (r.mini) {
    slides.push(`<div class="story-kicker">Tu as téléchargé</div><h1 class="story-big">${r.downloadCount}</h1><p>titres en ${r.year}${r.busiestMonth ? `, surtout en ${esc(r.busiestMonth.label.split(" ")[0])}` : ""}.</p>`);
    if (r.plays) slides.push(`<div class="story-kicker">Tu as lancé</div><h1 class="story-big">${r.plays}</h1><p>écoutes au total, ${esc(r.comparison)}.</p>`);
  } else {
    slides.push(`<div class="story-kicker">Tu as écouté</div><h1 class="story-big">${Math.round(r.seconds / 60).toLocaleString("fr-FR")}</h1><p>minutes de musique, ${esc(r.comparison)}.</p>`);
  }
  if (named.length) slides.push(`<div class="story-kicker">Ton genre de l'année</div><h1 class="story-big">${esc(named[0].name)}</h1><p>${pct(named[0].share)} de ton écoute${named[1] ? `, devant ${esc(named[1].name)}` : ""}.</p>`);
  if (r.topArtists?.length) slides.push(`<div class="story-cover">${artistCover(r.topArtists[0].name)}</div><div class="story-kicker">Ton artiste n° 1</div>
    <h1 class="story-mid">${esc(r.topArtists[0].name)}</h1><p>${r.mini ? `${r.topArtists[0].count} écoutes` : fmtD(r.topArtists[0].seconds)} ensemble cette année.</p>`);
  if (r.topTracks?.length) slides.push(`<div class="story-kicker">Tes titres de l'année</div><ol class="story-top">${r.topTracks.slice(0, 5).map((t, i) =>
    `<li><span>${i + 1}</span>${coverOf(t)}<div><b>${esc(t.title)}</b><small>${esc(t.artist)}</small></div></li>`).join("")}</ol>`);
  if (!r.mini && r.busiestMonth) slides.push(`<div class="story-kicker">Ton mois le plus musical</div><h1 class="story-mid">${esc(r.busiestMonth.label.split(" ")[0])}</h1>
    <p>${fmtD(r.busiestMonth.seconds)} d'écoute${r.favoriteHour != null ? `, et ton heure préférée : ${r.favoriteHour} h` : ""}.</p>`);
  if (!r.mini && r.discoveries?.length) slides.push(`<div class="story-kicker">Ta découverte de l'année</div><h1 class="story-mid">${esc(r.discoveries[0].name)}</h1><p>Tu ne l'écoutais pas avant : ${fmtD(r.discoveries[0].seconds)} ensemble cette année.</p>`);
  if (!r.mini && r.topBluetooth) slides.push(`<div class="story-kicker">Ton fidèle compagnon</div><h1 class="story-mid">${esc(r.topBluetooth.name)}</h1><p>${pct(r.topBluetooth.share)} de ta musique est passée par lui${r.bluetoothDevices > 1 ? `, parmi ${r.bluetoothDevices} appareils Bluetooth` : ""}.</p>`);
  if (r.profile) slides.push(`<div class="story-kicker">Ton profil d'auditeur</div><h1 class="story-mid">${esc(r.profile.name)}</h1><p>${esc(r.profile.text)}</p>`);
  slides.push(`<div class="story-kicker">Ta carte ${r.year}</div><canvas id="recap-canvas" width="1080" height="1920"></canvas>
    <div class="story-actions"><button class="btn primary" data-action="recap-share">${icon("send")}Partager</button>
      ${!story.from && A.social && confirmedFriends().length ? `<button class="btn" data-action="recap-send">${icon("users")}À un ami</button>` : ""}
      <button class="btn" data-action="recap-close">Fermer</button></div>`);
  return slides;
}

function showSlide() {
  clearTimeout(story.timer);
  const last = story.index === story.slides.length - 1;
  $("#story").innerHTML = `<div class="story-progress">${story.slides.map((_, i) => `<span class="${i < story.index ? "done" : i === story.index ? "now" : ""}"><i style="animation-duration:${SLIDE_MS}ms"></i></span>`).join("")}</div>
    <button class="story-close icon-btn" data-action="recap-close" aria-label="Fermer">${icon("close")}</button>
    ${story.from ? `<div class="story-from">Récap ${story.data.year} de ${esc(story.from)}</div>` : ""}
    <div class="story-slide">${story.slides[story.index]}</div>
    ${last ? "" : `<button class="story-nav prev" data-action="recap-prev" aria-label="Précédent"></button><button class="story-nav next" data-action="recap-next" aria-label="Suivant"></button>`}`;
  if (last) drawRecapCard($("#recap-canvas"), story.data);
  else story.timer = setTimeout(() => { story.index++; showSlide(); }, SLIDE_MS);
}

function loadImage(src) {
  return new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src; });
}

function fitText(ctx, text, width) {
  text = String(text || "");
  if (ctx.measureText(text).width <= width) return text;
  while (text.length > 1 && ctx.measureText(`${text}…`).width > width) text = text.slice(0, -1);
  return `${text}…`;
}

/** Carte au format story (1080 x 1920), la même que sur le PC. */
async function drawRecapCard(canvas, r) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const css = getComputedStyle(document.documentElement);
  const accent = css.getPropertyValue("--accent").trim() || "#ffb547";
  const bg = css.getPropertyValue("--bg").trim() || "#17121f";
  const grad = ctx.createLinearGradient(0, 0, 1080, 1920);
  grad.addColorStop(0, accent);
  grad.addColorStop(0.45, bg);
  grad.addColorStop(1, bg);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1920);
  const font = (w, size) => `${w} ${size}px sans-serif`;
  ctx.fillStyle = "#fff";
  ctx.font = font(800, 64); ctx.fillText(`Mon année ${r.year}`, 80, 170);
  ctx.font = font(600, 40); ctx.globalAlpha = 0.85; ctx.fillText("en musique", 80, 230); ctx.globalAlpha = 1;
  ctx.font = font(800, 190); ctx.fillText(r.mini ? `${r.downloadCount}` : `${Math.round(r.seconds / 60)}`, 80, 470);
  ctx.font = font(600, 44); ctx.fillText(r.mini ? "titres téléchargés" : "minutes écoutées", 80, 540);
  let y = 640;
  const line = (label, value) => {
    ctx.font = font(600, 34); ctx.globalAlpha = 0.7; ctx.fillText(label, 80, y); ctx.globalAlpha = 1;
    ctx.font = font(800, 58); ctx.fillText(fitText(ctx, value, 920), 80, y + 66);
    y += 150;
  };
  const genre = (r.genres || []).find((g) => g.name !== "Autres");
  if (r.topArtists?.[0]) line("Artiste n° 1", r.topArtists[0].name);
  if (genre) line("Genre de l'année", genre.name);
  if (r.profile) line("Profil", r.profile.name);
  ctx.font = font(600, 34); ctx.globalAlpha = 0.7; ctx.fillText("Titres de l'année", 80, y); ctx.globalAlpha = 1;
  y += 40;
  for (const [i, t] of (r.topTracks || []).slice(0, 5).entries()) {
    const track = t.tid != null ? S.byId.get(t.tid) : null;
    const img = track?.cover ? await loadImage(`/cover/${track.id}?v=${track.mtime || 0}`) : null;
    if (img) ctx.drawImage(img, 80, y, 110, 110);
    ctx.font = font(800, 40); ctx.fillText(`${i + 1}. ${fitText(ctx, t.title, 740)}`, img ? 220 : 80, y + 50);
    ctx.font = font(500, 32); ctx.globalAlpha = 0.75; ctx.fillText(fitText(ctx, t.artist, 740), img ? 220 : 80, y + 95); ctx.globalAlpha = 1;
    y += 128;
  }
  ctx.font = font(700, 36); ctx.globalAlpha = 0.8; ctx.fillText("Audora", 80, 1872); ctx.globalAlpha = 1;
}

const statsActions = {
  "stats-period": (el) => { STATS.period = el.dataset.period; refresh(); },
  "open-recap": (el) => openRecap(+el.dataset.year),
  "recap-close": () => closeRecap(),
  "recap-next": () => { if (story.index < story.slides.length - 1) { story.index++; showSlide(); } },
  "recap-prev": () => { if (story.index > 0) { story.index--; showSlide(); } },
  "recap-send": () => pickFriendsSheet(`Envoyer ton récap ${story.data.year}`, "Envoyer", false, async (fids) => {
    try {
      await social("share_recap", fids, ST.compactRecap(story.data));
      toast(fids.length > 1 ? "Récap envoyé à tes amis" : "Récap envoyé");
    } catch (e) { toast(e.message || "Envoi impossible", "error"); }
  }),
  "open-friend-recap": async (el) => {
    const item = await social("recap", el.dataset.mid).catch(() => null);
    if (item?.recap) startStory(item.recap, item.from_name);
  },
  "recap-share": () => {
    const canvas = $("#recap-canvas");
    if (canvas && A.shareImage) A.shareImage(canvas.toDataURL("image/png"), `Audora - recap ${story.data.year}.png`);
  },
};

// ---------- Découverte : mix de la semaine et cartes à faire glisser (Suggestions.java) ----------
// Glisser à droite = garder (téléchargé), à gauche = pas intéressé, vers le haut = plus tard.

const SUG = { weekly: null, deck: null, queue: [], busy: false, lastDownload: null, refused: null };
const UNDO_GRACE_MS = 6000;  // un titre garde attend ce delai avant sa recherche YouTube : "Annuler" reste possible
Object.assign(ICONS, { undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>' });
const native = (method, ...args) => new Promise((resolve, reject) => {
  const id = String(++requestSeq);
  pending.set(id, { resolve, reject });
  A[method](id, ...args);
});
const Suggestions_key = (t) => norm(t).replace(/[^a-z0-9]+/g, "");

/** Graines du mix : les artistes les plus écoutés ces 30 jours, sinon les plus joués / récents. */
function weeklySeeds() {
  const since = Date.now() / 1000 - 30 * 86400;
  const listened = new Map();
  for (const l of statsListens()) if (l.t >= since && l.ar && l.ar !== "Artiste inconnu") listened.set(l.ar, (listened.get(l.ar) || 0) + l.s);
  const seeds = [...listened.entries()].sort((a, b) => b[1] - a[1]).map(([a]) => a);
  const tracks = S.lib.tracks.filter((t) => t.artist && t.artist !== "Artiste inconnu")
    .sort((a, b) => (b.play_count || 0) - (a.play_count || 0) || (b.added_at || 0) - (a.added_at || 0));
  for (const t of tracks) { if (seeds.length >= 4) break; if (!seeds.includes(t.artist)) seeds.push(t.artist); }
  return seeds.slice(0, 4);
}

function weeklyTileHTML() {
  if (!A.suggestWeekly) return "";
  const w = SUG.weekly;
  if (!w) {
    native("suggestWeekly", JSON.stringify(weeklySeeds())).then((data) => {
      SUG.weekly = data;
      const box = $("#weekly-tile");
      if (box) box.outerHTML = weeklyTileHTML();
    }).catch(() => {});
    return `<div id="weekly-tile"></div>`;
  }
  if (!w.items?.length) {
    return w.error ? `<div class="soc-card weekly-down" id="weekly-tile"><div class="row-title">Ta découverte de la semaine</div>
      <div class="row-sub" style="white-space:normal">${esc(w.error)}</div>
      <button class="btn" data-action="weekly-retry" style="margin-top:10px">Réessayer</button></div>` : `<div id="weekly-tile"></div>`;
  }
  const covers = w.items.filter((s) => s.cover).slice(0, 4);
  const names = [...new Set(w.items.map((s) => s.artist))].slice(0, 3).join(", ");
  return `<button class="weekly" id="weekly-tile" data-action="deck-weekly">
    <div class="weekly-collage">${covers.map((s) => `<img src="${esc(s.cover)}" alt="">`).join("")}</div>
    <div style="min-width:0"><div class="weekly-kicker">✨ ${w.stale ? "Mix de la semaine dernière" : "Nouveau chaque lundi"}</div><div class="weekly-title">Ta découverte de la semaine</div>
      <div class="hint">${w.stale ? "Deezer ne répond pas : le mix précédent en attendant" : `${plural(w.items.length, "titre")} · ${esc(names)}…`}</div></div></button>`;
}

const discoverEntryHTML = (artist, title, label) => `<button class="stats-entry" data-action="deck-seed" data-artist="${esc(artist)}" data-title="${esc(title || "")}">
  ${icon("sparkle")}<span><b>${esc(label)}</b><small>Écoute un extrait, garde ce qui te plaît</small></span></button>`;

async function openDeck({ title, items = null, seed = null }) {
  stopPreview();
  A.command("pause", 0);
  SUG.deck = { title, items: items || [], index: 0, kept: 0, seed, page: 0, loading: !items, history: [] };
  let root = $("#deck");
  if (!root) { root = document.createElement("div"); root.id = "deck"; root.className = "deck"; document.body.appendChild(root); }
  root.hidden = false;
  if (!items) await moreCards();
  drawDeck();
}

async function moreCards() {
  const d = SUG.deck;
  d.loading = true;
  drawDeck();
  try {
    const more = d.seed ? await native("suggest", d.seed.artist, d.seed.title || "", d.page)
      : await native("suggestHome", JSON.stringify(weeklySeeds()), d.page + 2);
    d.page += 1;
    const known = new Set(d.items.map((s) => `${s.artist}|${s.title}`));
    d.items.push(...(more || []).filter((s) => !known.has(`${s.artist}|${s.title}`)));
  } catch (e) { toast(e.message || "Suggestions indisponibles", "error"); }
  d.loading = false;
}

function closeDeck() {
  logCardPreview(null);
  previewAudio.pause();
  previewAudio.removeAttribute("src");
  const root = $("#deck");
  if (root) root.hidden = true;
  SUG.deck = null;
  if (S.view.name === "home") refresh();
}

function drawDeck() {
  const d = SUG.deck, root = $("#deck");
  if (!d || !root) return;
  const s = d.items[d.index];
  if (s && d.shown === s && $("#deck-card")) {
    // Meme carte (la suite des suggestions vient d'arriver) : on ne touche ni a la carte ni a l'extrait.
    const count = root.querySelector(".deck-head .hint");
    if (count) count.textContent = `${d.index + 1} / ${d.items.length}`;
    drawDeckFoot();
    return;
  }
  d.shown = s || null;
  let body;
  if (d.loading && !s) body = `<div class="deck-empty"><span class="spinner"></span><p>Recherche de titres pour toi…</p></div>`;
  else if (!s) {
    body = `<div class="deck-empty"><div style="font-size:40px">✨</div><h2>C'est tout pour le moment !</h2>
      <p>${d.kept ? `${plural(d.kept, "titre")} gardé${d.kept > 1 ? "s" : ""} : téléchargement en cours.` : "Rien ne t'a plu cette fois ?"}</p>
      <div class="soc-actions" style="justify-content:center"><button class="btn primary" data-action="deck-more">Encore des titres</button>
      <button class="btn" data-action="deck-close">Fermer</button></div></div><div class="deck-foot" id="deck-foot"></div>`;
  } else {
    body = `<div class="deck-card" id="deck-card"><div class="deck-cover">${s.cover ? `<img src="${esc(s.cover)}" alt="" draggable="false">` : coverHTML({ title: s.title, artist: s.artist })}
        <span class="deck-stamp keep">GARDER</span><span class="deck-stamp skip">NON</span></div>
      <div class="deck-info"><div class="deck-title">${esc(s.title)}</div><div class="deck-artist">${esc(s.artist)}${s.year ? ` · ${s.year}` : ""}</div>
        <div class="deck-progress"><span id="deck-progress"></span></div></div></div>
      <div class="deck-actions"><button class="deck-btn no" data-action="deck-no" aria-label="Pas intéressé">${icon("close")}</button>
        <button class="deck-btn later" data-action="deck-later" aria-label="Plus tard">${icon("next")}</button>
        <button class="deck-btn yes" data-action="deck-yes" aria-label="Garder">${icon("heart")}</button></div>
      <div class="deck-foot" id="deck-foot"></div>`;
  }
  root.innerHTML = `<div class="deck-head"><div><b>${esc(d.title)}</b><div class="hint">${s ? `${d.index + 1} / ${d.items.length}` : ""}</div></div>
    <button class="icon-btn" data-action="deck-close" aria-label="Fermer">${icon("close")}</button></div>
    <label class="deck-volume">${icon("volume")}<input type="range" id="deck-volume" min="0" max="100" step="1" value="${Math.round(Math.cbrt(previewVolume()) * 100)}" aria-label="Volume des extraits"></label>${body}`;
  const vol = $("#deck-volume");
  if (vol) vol.addEventListener("input", () => setPreviewVolume(Math.pow(+vol.value / 100, 3)));
  drawDeckFoot();
  if (s) { swipe($("#deck-card")); playCard(s); } else { previewAudio.pause(); }
}

/** Sous les boutons : "Annuler" apres un choix (erreur de manip), sinon l'aide. */
function drawDeckFoot() {
  const foot = $("#deck-foot"), d = SUG.deck, last = d?.history.at(-1);
  if (!foot) return;
  foot.innerHTML = last ? `<button class="deck-undo" data-action="deck-undo">${icon("undo")}Annuler « ${esc(last.s.title)} »</button>`
    : d?.items[d.index] ? `<p class="deck-hint">Glisse la carte : à droite pour garder, à gauche pour passer</p>` : "";
}

/** Volume des extraits (cartes, titres refusés), retenu d'une fois sur l'autre. Courbe douce comme sur le PC. */
function previewVolume() {
  try { const v = parseFloat(localStorage.getItem("audora_preview_volume")); return isFinite(v) ? Math.max(0, Math.min(1, v)) : 1; } catch { return 1; }
}

function setPreviewVolume(v) {
  previewAudio.volume = v;
  try { localStorage.setItem("audora_preview_volume", String(v)); } catch { /* stockage indisponible */ }
}

/** Statistiques : l'extrait de la carte qui s'en va (temps ecoute et choix), compte a part. */
function logCardPreview(choice) {
  const d = SUG.deck, s = d?.listening;
  if (!s) return null;
  d.listening = null;
  const seconds = previewAudio.getAttribute("src") ? previewAudio.currentTime : 0;
  if (seconds < 1 || !A.logSuggestion) return null;
  const uid = `tel-sug-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  A.logSuggestion(JSON.stringify({ uid, title: s.title, artist: s.artist, duration: s.duration,
    started_at: d.listenStart, seconds: Math.round(seconds * 10) / 10, choice }));
  return uid;
}

/** Les liens d'extraits Deezer expirent (une vingtaine de minutes) : on en redemande un au besoin. */
const previewExpired = (url) => { const m = /exp=(\d+)/.exec(url || ""); return !url || (m && +m[1] < Date.now() / 1000 + 60); };

async function playCard(s) {
  previewAudio.pause();
  if (SUG.deck) Object.assign(SUG.deck, { listening: s, listenStart: Date.now() / 1000 });
  if (previewExpired(s.preview) && A.suggestPreview) {
    s.preview = await native("suggestPreview", String(s.id || ""), s.artist, s.title).catch(() => "");
    if (SUG.deck?.listening !== s) return;  // carte deja passee
  }
  if (!s.preview) return;
  previewAudio.src = s.preview;  // extrait de 30 s fourni par Deezer : rien ne passe par YouTube
  previewAudio.volume = previewVolume();
  previewAudio.ontimeupdate = () => {
    const bar = $("#deck-progress");
    if (bar && previewAudio.duration) bar.style.width = `${(previewAudio.currentTime / previewAudio.duration) * 100}%`;
  };
  previewAudio.play().catch(() => {});
}

function swipe(card) {
  if (!card) return;
  let start = null;
  card.addEventListener("pointerdown", (e) => { start = { x: e.clientX, y: e.clientY }; try { card.setPointerCapture(e.pointerId); } catch { /* contact deja termine */ } card.classList.add("dragging"); });
  card.addEventListener("pointermove", (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = Math.min(0, e.clientY - start.y);
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
    card.classList.toggle("to-keep", dx > 50);
    card.classList.toggle("to-skip", dx < -50);
  });
  const end = (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    card.classList.remove("dragging");
    if (dx > 90) decideCard("yes");
    else if (dx < -90) decideCard("no");
    else if (dy < -90) decideCard("later");
    else { card.style.transform = ""; card.classList.remove("to-keep", "to-skip"); }
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);
}

const dismissDetails = (s) => JSON.stringify({ id: s.id, cover: s.cover, album: s.album, year: s.year, duration: s.duration });

function decideCard(choice) {
  const d = SUG.deck, s = d?.items[d.index];
  if (!s || d.moving) return;
  d.moving = true;
  const step = { s, choice, uid: logCardPreview(choice), weeklyAt: SUG.weekly ? SUG.weekly.items.indexOf(s) : -1 };
  $("#deck-card")?.classList.add(`out-${choice}`);
  if (choice === "yes") { d.kept++; keepSuggestion(s); }
  else if (choice === "no") {
    A.suggestDismiss(s.artist, s.title, dismissDetails(s));
    if (SUG.weekly) SUG.weekly.items = SUG.weekly.items.filter((x) => x !== s);
  }
  d.history = [...d.history, step].slice(-30);
  setTimeout(() => {
    d.moving = false;
    if (SUG.deck !== d) return;
    d.index++;
    drawDeck();
    if (d.index >= d.items.length - 1 && !d.loading && d.seed) moreCards().then(drawDeck);
  }, 240);
}

/** Erreur de manip : la carte precedente revient (avec son extrait) et son choix est efface. */
function undoCard() {
  const d = SUG.deck, last = d?.history.at(-1);
  if (!last || d.moving) return;
  d.history = d.history.slice(0, -1);
  if (last.choice === "yes") {
    const queued = SUG.queue.findIndex((q) => q.s === last.s);
    if (queued < 0) { toast(`« ${last.s.title} » est déjà en téléchargement`); drawDeckFoot(); return; }
    SUG.queue.splice(queued, 1);
    saveKeepQueue();
    d.kept--;
  } else if (last.choice === "no") {
    if (A.suggestUndismiss) A.suggestUndismiss(last.s.artist, last.s.title);
    const w = SUG.weekly;
    if (w && last.weeklyAt >= 0 && !w.items.includes(last.s)) w.items.splice(Math.min(last.weeklyAt, w.items.length), 0, last.s);
  }
  if (last.uid && A.forgetListen) A.forgetListen(last.uid);
  logCardPreview(null);  // l'extrait de la carte affichee, s'il a ete ecoute
  d.index = Math.max(0, d.items.indexOf(last.s));
  d.shown = null;
  drawDeck();
}

/** Titres gardés pas encore partis en téléchargement : enregistrés, pour reprendre si l'appli est fermée. */
const KEEP_QUEUE_KEY = "audora_keep_queue";

function saveKeepQueue() {
  const waiting = (SUG.inFlight ? [SUG.inFlight] : []).concat(SUG.queue.map((q) => q.s));
  try { localStorage.setItem(KEEP_QUEUE_KEY, JSON.stringify(waiting)); } catch { /* stockage indisponible */ }
}

function resumeKeepQueue() {
  let waiting = [];
  try { waiting = JSON.parse(localStorage.getItem(KEEP_QUEUE_KEY) || "[]"); } catch { /* liste illisible */ }
  if (!Array.isArray(waiting) || !waiting.length || !A.ytDownload) return;
  for (const s of waiting) if (s && s.title) keepSuggestion(s);
  toast(waiting.length > 1 ? `${waiting.length} titres gardés reprennent leur téléchargement` : `« ${waiting[0].title} » reprend son téléchargement`);
}

/** "Garder" : une recherche YouTube à la fois, espacées, puis téléchargement sur le téléphone.
 *  Chaque titre attend quelques secondes avant de partir : on peut encore l'annuler.
 *  Il n'est noté "gardé" (plus jamais reproposé) qu'une fois son téléchargement lancé. */
function keepSuggestion(s) {
  SUG.queue.push({ s, at: Date.now() + UNDO_GRACE_MS });
  saveKeepQueue();
  if (SUG.busy) return;
  SUG.busy = true;
  (async () => {
    while (SUG.queue.length) {
      const next = SUG.queue[0];
      if (next.at > Date.now()) await new Promise((r) => setTimeout(r, next.at - Date.now()));
      if (SUG.queue[0] !== next) continue;  // annule entre-temps
      const item = SUG.queue.shift().s;
      SUG.inFlight = item;  // reste enregistré jusqu'au lancement du téléchargement
      try {
        const data = await yt("ytSearch", `${item.artist} ${item.title}`);
        const results = (data.results || []).map(cleanResult);
        if (!results.length) throw new Error("introuvable sur YouTube");
        const want = Suggestions_key(item.artist);
        const best = results.find((r) => Suggestions_key(r.artist).includes(want) || Suggestions_key(r.raw_title).includes(want)) || results[0];
        S.jobs[best.id] = { status: "downloading", progress: 0 };
        A.ytDownload(best.id, item.title, item.artist, best.raw_title || `${item.artist} - ${item.title}`, best.thumb || "");
        if (A.suggestKeep) A.suggestKeep(item.artist, item.title);
        if (SUG.weekly) SUG.weekly.items = SUG.weekly.items.filter((x) => x !== item);
      } catch (e) { toast(`« ${item.title} » : ${e.message}`, "error"); }  // pas noté gardé : il pourra être reproposé
      SUG.inFlight = null;
      saveKeepQueue();
      if (SUG.queue.length) await new Promise((r) => setTimeout(r, 4000));  // YouTube : pas de rafale
    }
    SUG.busy = false;
  })();
}

const suggestActions = {
  "deck-weekly": () => { if (SUG.weekly?.items?.length) openDeck({ title: "Ta découverte de la semaine", items: SUG.weekly.items.slice() }); },
  "deck-seed": (el) => openDeck({ title: `Comme ${el.dataset.artist}`, seed: { artist: el.dataset.artist, title: el.dataset.title || "" } }),
  "deck-yes": () => decideCard("yes"),
  "deck-no": () => decideCard("no"),
  "deck-later": () => decideCard("later"),
  "deck-close": () => closeDeck(),
  "deck-undo": () => undoCard(),
  "weekly-retry": () => {
    SUG.weekly = null;
    const box = $("#weekly-tile");
    if (box) box.outerHTML = weeklyTileHTML();
  },
  "deck-more": async () => { if (SUG.deck) { await moreCards(); drawDeck(); } },
  "open-refused": () => { SUG.refused = null; go("refused", null, true); },
  "refused-play": (el) => { const t = refusedAt(el); if (t) playRefused(t); },
  "refused-restore": (el) => {
    const t = refusedAt(el);
    if (!t) return;
    A.suggestUndismiss(t.artist, t.title);
    dropRefused(t);
    toast(`« ${t.title} » pourra de nouveau t'être proposé`);
  },
  "refused-download": (el) => {
    const t = refusedAt(el);
    if (!t) return;
    A.suggestUndismiss(t.artist, t.title);
    dropRefused(t);
    keepSuggestion(t);
    toast(`« ${t.title} » va être téléchargé`);
  },
};

// ---------- Titres refusés : les réécouter, les remettre, les télécharger ----------

VIEWS.refused = () => {
  if (!SUG.refused) {
    let items = [];
    try { items = JSON.parse(A.suggestDismissed ? A.suggestDismissed() : "[]"); } catch { /* liste illisible : vide */ }
    SUG.refused = { items, playing: null, loading: false };
  }
  const r = SUG.refused;
  const head = `${backButton()}<div class="page-head"><div><h1 class="title">Titres refusés</h1>
    <p class="sub">Les suggestions passées en « Pas pour toi » : réécoute, remets-les ou télécharge-les</p></div></div>`;
  if (!r.items.length) return head + `<div class="soc-card"><div class="row-sub">Aucun titre refusé pour le moment.</div></div>`;
  return head + r.items.map((t, i) => {
    const playing = r.playing === t;
    return `<div class="soc-card refused-row${playing ? " previewing" : ""}">
      <button class="refused-cover" data-action="refused-play" data-i="${i}" aria-label="${playing ? "Arrêter l'extrait" : "Écouter l'extrait"}">
        ${t.cover ? `<img src="${esc(t.cover)}" alt="" loading="lazy">` : coverHTML({ title: t.title, artist: t.artist })}
        <span class="refused-badge">${playing && r.loading ? '<span class="spinner"></span>' : icon(playing ? "pause" : "play")}</span></button>
      <div style="min-width:0"><div class="row-title">${esc(t.title)}</div>
        <div class="row-sub">${esc(t.artist)} · refusé le ${new Date(t.at * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}</div></div>
      <div class="refused-actions"><button class="btn" data-action="refused-restore" data-i="${i}">${icon("undo")}Remettre</button>
        <button class="btn primary" data-action="refused-download" data-i="${i}">${icon("download")}Télécharger</button></div></div>`;
  }).join("");
};

function stopRefused() {
  const r = SUG.refused;
  if (!r?.playing) return;
  r.playing = null;
  previewAudio.onended = null;
  previewAudio.pause();
  previewAudio.removeAttribute("src");
}

async function playRefused(t) {
  const r = SUG.refused;
  if (r.playing === t) { stopRefused(); refresh(); return; }
  stopRefused();
  stopPreview();
  A.command("pause", 0);
  Object.assign(r, { playing: t, loading: true });
  refresh();
  const url = A.suggestPreview ? await native("suggestPreview", String(t.id || ""), t.artist, t.title).catch(() => "") : "";
  if (r.playing !== t) return;
  r.loading = false;
  if (!url) { r.playing = null; toast("Pas d'extrait disponible pour ce titre", "error"); refresh(); return; }
  previewAudio.src = url;
  previewAudio.volume = previewVolume();
  previewAudio.onended = () => { if (r.playing === t) { r.playing = null; if (S.view.name === "refused") refresh(); } };
  previewAudio.play().catch(() => {});
  refresh();
}

const refusedAt = (el) => SUG.refused?.items[+el.dataset.i];

function dropRefused(t) {
  if (SUG.refused.playing === t) stopRefused();
  SUG.refused.items = SUG.refused.items.filter((x) => x !== t);
  refresh();
}

const ACTIONS = {
  ...socialActions,
  ...suggestActions,
  ...statsActions,
  tab: (el) => go(el.dataset.view),
  open: (el) => go(el.dataset.view, el.dataset.param, true),
  back: () => window.onBack(),
  "library-tab": (el) => { S.libraryTab = el.dataset.tab; refresh(); },
  "goto-artist": (el) => { closeSheet(); $("#player").hidden = true; go("artist", el.dataset.artist, true); },
  play: (el) => { if (!guestBlocked()) A.play(JSON.stringify(S.lists[el.dataset.list] || []), +el.dataset.index, false); },
  "play-all": (el) => { if (!guestBlocked()) A.play(JSON.stringify(S.lists[el.dataset.list] || []), 0, false); },
  radio: (el) => {
    const t = S.byId.get(+el.dataset.track);
    if (!t) return;
    closeSheet();
    A.play(JSON.stringify(AudoraMixes.radio(t, S.lib.tracks).map((x) => x.id)), 0, false);
    toast(`Radio « ${t.title} »`);
  },
  similar: (el) => {  // cartes de découverte à partir de ce titre (artistes proches, même époque si possible)
    const t = S.byId.get(+el.dataset.track);
    if (!t) return;
    closeSheet();
    openDeck({ title: `Comme « ${t.title} »`, seed: { artist: t.artist, title: t.title } });
  },
  "shuffle-all": (el) => A.play(JSON.stringify(S.lists[el.dataset.list] || []), 0, true),
  menu: (el) => trackMenu(+el.dataset.track, el.dataset.playlist != null ? +el.dataset.playlist : null, el.dataset.pindex != null ? +el.dataset.pindex : null),
  "close-sheet": (el, e) => { if (e.target === el) closeSheet(); },
  "close-sheet-btn": () => closeSheet(),
  "prompt-ok": () => {
    const value = ($("#prompt-input")?.value || "").trim();
    if (!value) return;
    const fn = promptAction;
    promptAction = null;
    closeSheet();
    fn?.(value);
  },
  "confirm-ok": () => { const fn = confirmAction; confirmAction = null; closeSheet(); fn?.(); },
  "play-next": (el) => { A.command("playNext", +el.dataset.track); closeSheet(); toast("Sera lu juste après"); },
  "add-queue": (el) => { A.command("addQueue", +el.dataset.track); closeSheet(); toast("Ajouté à la file d'attente"); },
  remove: (el) => {
    A.removeTrack(+el.dataset.track);
    closeSheet();
    loadLibrary();
    refresh();
    toast("Retiré du téléphone");
  },
  toggle: () => A.command("toggle", 0),
  next: () => A.command("next", 0),
  prev: () => A.command("prev", 0),
  shuffle: () => A.command("shuffle", 0),
  repeat: () => A.command("repeat", 0),
  jump: (el) => A.command("jump", +el.dataset.index),
  "open-player": () => { $("#player").hidden = false; $("#queue").hidden = true; $("#lyrics").hidden = true; $("#player-body").hidden = false; },
  "open-ringtone": (el) => { closeSheet(); RT.result = null; RT.start = 0; go("ringtone", +el.dataset.track, true); },
  "rt-type": (el) => { RT.type = el.dataset.value; RT.result = null; refresh(); },
  "rt-length": (el) => { RT.length = +el.dataset.value; refresh(); },
  "rt-listen": () => A.previewSnippet(S.view.param, RT.start * 1000, RT.length * 1000),
  "rt-create": () => {
    A.stopSnippet();
    RT.busy = true;
    RT.result = null;
    refresh();
    A.createRingtone(S.view.param, RT.start * 1000, (RT.start + RT.length) * 1000, RT.type);
  },
  "rt-permission": () => A.openWriteSettings(),
  "rt-apply": () => {
    if (A.applyLastRingtone()) { RT.result = { ...RT.result, applied: true }; refresh(); toast("Appliqué"); }
    else toast("Autorise d'abord Audora à modifier les paramètres système", "error");
  },
  "toggle-lyrics": () => {
    const l = $("#lyrics");
    l.hidden = !l.hidden;
    $("#queue").hidden = true;
    $("#player-body").hidden = !l.hidden;
    $("#btn-lyrics").classList.toggle("on", !l.hidden);
    lyricsState.id = null;
    renderLyrics();
  },
  "lyric-seek": (el) => {
    const line = lyricsState.lines[+el.dataset.index];
    if (line) A.command("seek", Math.round(line.t * 1000));
  },
  "close-player": () => { $("#player").hidden = true; },
  "toggle-queue": () => {
    const q = $("#queue");
    q.hidden = !q.hidden;
    $("#lyrics").hidden = true;
    $("#btn-lyrics").classList.remove("on");
    $("#player-body").hidden = !q.hidden;
    if (!q.hidden) renderQueue();
  },
  "yt-preview": (el) => (preview.id === el.dataset.id ? stopPreview() : startPreview(el.dataset.id)),
  "yt-download": (el) => {
    const r = (S.search.results || []).find((x) => x.id === el.dataset.id);
    if (!r) return;
    S.jobs[r.id] = { status: "downloading", progress: 0 };
    renderResults();
    A.ytDownload(r.id, r.title, r.artist, r.raw_title || r.title, r.thumb || "");
  },
  "open-source": () => A.openUrl("https://github.com/MisterTyope/Audora"),
  "install-update": () => {
    const apk = updateAvailable();
    if (!apk) return;
    if (A.installUpdate) A.installUpdate();
    else { A.openUrl(apk.url); toast("Téléchargement de la mise à jour…"); }
  },
  "battery-exempt": () => A.requestBatteryExemption(),
  "hide-battery-banner": () => { S.batteryBannerHidden = true; refresh(); },
  "toggle-normalize": () => {
    S.lib.normalize = S.lib.normalize === false;
    A.setSetting("normalize", String(S.lib.normalize));
    refresh();
    toast(S.lib.normalize ? "Volume égalisé activé" : "Volume égalisé désactivé");
  },
  "toggle-spatial": () => {
    S.lib.spatial = !S.lib.spatial;
    A.setSetting("spatial", String(S.lib.spatial));
    refresh();
    toast(S.lib.spatial ? "Mode Spatial activé" : "Mode Spatial désactivé");
  },
  "toggle-background-sync": () => {
    S.lib.background_sync = S.lib.background_sync === false;
    A.setSetting("background_sync", String(S.lib.background_sync));
    refresh();
  },
  "set-crossfade": (el) => {
    S.lib.crossfade = +el.dataset.value;
    A.setSetting("crossfade", el.dataset.value);
    refresh();
    toast(S.lib.crossfade ? `Fondu enchaîné de ${S.lib.crossfade} secondes` : "Fondu enchaîné désactivé");
  },
  sleep: () => openSheet(`<div class="sheet-head"><div class="row-title" style="font-size:17px">${icon("moon")} Minuterie de sommeil</div></div>
    ${[[15, "Dans 15 minutes"], [30, "Dans 30 minutes"], [45, "Dans 45 minutes"], [60, "Dans 1 heure"], [-1, "À la fin du titre"]].map(([v, l]) =>
      `<button class="item" data-action="set-sleep" data-value="${v}">${l}</button>`).join("")}
    ${sleepText(S.player) ? `<button class="item danger" data-action="set-sleep" data-value="0">${icon("close")}Annuler la minuterie</button>` : ""}`),
  "set-sleep": (el) => {
    const v = +el.dataset.value;
    A.command("sleep", v);
    closeSheet();
    toast(v === 0 ? "Minuterie annulée" : v === -1 ? "La musique s'arrêtera à la fin du titre" : `La musique s'arrêtera dans ${v} min`);
  },
  "new-playlist": () => promptSheet("Nouvelle playlist", "", "Créer", (name) => {
    const id = A.createPlaylist(name, "[]");
    loadLibrary();
    go("playlist", id, true);
  }),
  "rename-playlist": (el) => {
    const pl = S.lib.playlists.find((p) => p.id === +el.dataset.id);
    if (pl) promptSheet("Renommer la playlist", pl.name, "Renommer", (name) => { A.updatePlaylist(pl.id, name, ""); loadLibrary(); refresh(); });
  },
  "remove-playlist": (el) => confirmSheet("Retirer cette playlist du téléphone ?", "Elle reste sur ton PC. Les titres déjà sur le téléphone restent aussi.", "Retirer", () => {
    A.removePlaylist(+el.dataset.id);
    loadLibrary();
    window.onBack();
  }),
  "pick-playlist": (el) => {
    const id = +el.dataset.track;
    openSheet(`<div class="sheet-head"><div class="row-title" style="font-size:17px">Ajouter à une playlist</div></div>
      ${S.lib.playlists.map((p) => `<button class="item" data-action="add-to-playlist" data-id="${p.id}" data-track="${id}">${esc(p.name)}</button>`).join("")}
      <button class="item" data-action="new-playlist-with" data-track="${id}">${icon("plus")}Nouvelle playlist</button>`);
  },
  "add-to-playlist": (el) => {
    const pl = S.lib.playlists.find((p) => p.id === +el.dataset.id);
    if (!pl) return;
    const ids = [...pl.track_ids, +el.dataset.track];
    A.updatePlaylist(pl.id, "", JSON.stringify(ids));
    closeSheet();
    loadLibrary();
    toast(`Ajouté à « ${pl.name} »`);
  },
  "new-playlist-with": (el) => {
    const track = +el.dataset.track;
    promptSheet("Nouvelle playlist", "", "Créer", (name) => {
      A.createPlaylist(name, JSON.stringify([track]));
      loadLibrary();
      toast(`Ajouté à « ${name} »`);
    });
  },
  "playlist-remove-track": (el) => {
    const pl = S.lib.playlists.find((p) => p.id === +el.dataset.id);
    if (!pl) return;
    const ids = pl.track_ids.filter((_, i) => i !== +el.dataset.pindex);
    A.updatePlaylist(pl.id, "", JSON.stringify(ids));
    closeSheet();
    loadLibrary();
    refresh();
  },
  "dupes-remove": () => {
    const ids = [...S.dupes];
    confirmSheet(`Retirer ${plural(ids.length, "titre")} du téléphone ?`, "Les fichiers sont effacés du téléphone. Ils restent sur ton PC.", "Retirer", () => {
      ids.forEach((id) => A.removeTrack(id));
      S.dupes = null;
      loadLibrary();
      refresh();
      toast(`${plural(ids.length, "titre")} retiré${ids.length > 1 ? "s" : ""}`);
    });
  },
  "set-theme": (el) => {
    A.setSetting("theme_override", el.dataset.theme);
    S.lib.theme_override = el.dataset.theme;
    applyTheme();
    refresh();
  },
  "toggle-auto-sync": () => {
    S.lib.auto_sync = S.lib.auto_sync === false;
    A.setSetting("auto_sync", String(S.lib.auto_sync));
    refresh();
  },
  "move-storage": (el) => {
    const index = +el.dataset.index;
    if (!S.storage || index === S.storage.current || S.moving) return;
    S.moving = { done: 0, total: 0 };
    refresh();
    A.moveStorage(index);
  },
  "remove-all": () => confirmSheet(
    "Supprimer toutes les musiques ?",
    `Les ${plural(S.lib.tracks.length, "titre")} reçus d'Audora seront effacés de ce téléphone. Ils restent sur ton PC, et ne reviendront pas à la prochaine synchro : tu pourras les renvoyer depuis le PC.`,
    "Tout supprimer",
    () => {
      A.removeAll();
      loadLibrary();
      S.storage = null;
      refresh();
      toast("Toutes les musiques ont été supprimées du téléphone");
    }),
  sync: () => startSync(false),
  discover: () => { S.discovering = true; S.found = null; refresh(); A.discover(); },
  "choose-pc": (el) => {
    S.chosenHost = el.dataset.host;
    $("#found").innerHTML = foundHTML();
    $("#code").focus();
  },
  "manual-host": () => { $("#manual-host").hidden = false; $("#manual-host").focus(); },
  pair: () => {
    const code = ($("#code").value || "").replace(/\D/g, "");
    const host = ($("#manual-host").value || "").trim() || S.chosenHost;
    if (!host) { toast("Choisis ton PC dans la liste, ou saisis son adresse.", "error"); return; }
    if (code.length !== 6) { toast("Le code fait 6 chiffres.", "error"); return; }
    toast("Association…");
    A.pair(host, 0, code);
  },
  unpair: () => confirmSheet("Dissocier ce PC ?", "Les musiques déjà sur le téléphone restent, mais il ne se synchronisera plus tant que tu ne l'associes pas à nouveau.",
    "Dissocier", () => { A.unpair(); loadLibrary(); refresh(); toast("PC dissocié"); }),
};

document.addEventListener("change", (e) => {
  const box = e.target.closest("[data-dupe]");
  if (!box || !S.dupes) return;
  if (box.checked) S.dupes.add(+box.dataset.dupe); else S.dupes.delete(+box.dataset.dupe);
  refresh();
});

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el, e); }
});

const seek = $("#seek");
seek.addEventListener("input", () => {
  seeking = true;
  const dur = (S.player.duration || 0) / 1000;
  seek.style.setProperty("--fill", `${seek.value / 10}%`);
  $("#t-cur").textContent = fmtTime((seek.value / 1000) * dur);
});
seek.addEventListener("change", () => {
  A.command("seek", Math.round((seek.value / 1000) * (S.player.duration || 0)));
  seeking = false;
});

// ---------- Événements d'Android ----------

window.onNative = (name, data) => {
  switch (name) {
    case "state":
      S.player = data || {};
      updatePlayer();
      break;
    case "resume":
      S.batteryRestricted = A.batteryRestricted ? A.batteryRestricted() : false;
      loadLibrary();
      refresh();
      if (S.lib.auto_sync !== false) startSync(true);
      loadSocial();
      break;
    case "ytdl": onPhoneDownload(data || {}); break;
    case "social": loadSocial(); break;
    case "open_view": if (data?.view) go(data.view); break;
    case "social_emoji": showEmoji(data || {}); break;
    case "update":
      S.updating = data?.status;
      if (data?.status === "error") toast(data.message || "Mise à jour non installée", "error");
      if (data?.status === "browser") toast("Téléchargement de la mise à jour : ouvre le fichier une fois fini");
      refresh();
      break;
    case "yt":
    case "pc": {
      const req = pending.get(data.id);
      if (!req) break;
      pending.delete(data.id);
      if (data.ok) req.resolve(data.data); else req.reject(new Error(data.message || "Erreur"));
      break;
    }
    case "sync_progress":
      S.syncMsg = data.message;
      S.syncDone = data.done;
      S.syncTotal = data.total;
      if (S.view.name === "settings") refresh();
      break;
    case "sync_done": {
      S.syncing = false;
      const received = S.syncDone;
      loadLibrary();
      if (!data.ok) {
        S.syncMsg = data.message || "La synchro a échoué.";
        if (!S.syncSilent) toast(S.syncMsg, "error");
      } else if (!S.syncSilent || received) {
        toast(S.syncMsg || "Synchro terminée");
      }
      S.storage = null;
      refresh();
      break;
    }
    case "ringtone":
      RT.busy = false;
      RT.result = data;
      if (S.view.name === "ringtone") refresh();
      break;
    case "storage":
      S.storage = data;
      if (S.view.name === "settings") {  // sans relancer MOUNTS (qui redemanderait le calcul)
        const y = $("#view").scrollTop;
        $("#view").innerHTML = VIEWS.settings();
        $("#view").scrollTop = y;
      }
      break;
    case "storage_progress":
      S.moving = data;
      if (S.view.name === "settings") refresh();
      break;
    case "storage_done":
      S.moving = null;
      S.storage = null;
      if (data.ok) toast("Musiques déplacées"); else toast(data.message || "Déplacement impossible", "error");
      refresh();
      break;
    case "discovered":
      S.discovering = false;
      S.found = data || [];
      if (S.found.length === 1) S.chosenHost = S.found[0].host;
      if (S.view.name === "settings") refresh();
      break;
    case "paired":
      if (data.ok) {
        toast(`Associé à ${data.name}`);
        loadLibrary();
        refresh();
        startSync(false);
      } else {
        toast(data.message || "Association impossible.", "error");
      }
      break;
  }
};

// ---------- Démarrage ----------

hydrate();
loadLibrary();
S.batteryRestricted = A.batteryRestricted ? A.batteryRestricted() : false;
go("home");
try { S.player = JSON.parse(A.state()); } catch { S.player = {}; }
updatePlayer();
loadSocial();
resumeKeepQueue();
