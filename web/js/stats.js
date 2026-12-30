"use strict";
// Audora (PC) — Statistiques d'ecoute et recap de fin d'annee (calculs : web/shared/stats.js).
// Fichiers charges dans l'ordre par index.html, ils partagent les memes variables globales.

Object.assign(ICONS, {
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  "chevron-right": '<path d="m9 18 6-6-6-6"/>',
  bluetooth: '<path d="m7 7 10 10-5 5V2l5 5L7 17"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7z"/>',
});

const STATS = { listens: null, period: "month", loading: false };
const ST = window.AudoraStats;

// ---------- Suivi des ecoutes (temps vraiment ecoute : les avances dans le morceau ne comptent pas) ----------

const listening = { track: null, startedAt: 0, seconds: 0, lastPos: null };

function flushListen(completed = false) {
  const t = listening.track;
  if (t && listening.seconds >= 5) {
    const done = completed || (t.duration && listening.seconds >= 0.9 * t.duration);
    api("log_listen", {
      track_id: t.remote ? null : t.id, title: t.title, artist: t.artist, duration: t.duration,
      started_at: listening.startedAt, seconds: Math.round(listening.seconds * 10) / 10, completed: !!done,
    }).then(() => { STATS.listens = null; }).catch(() => {});
  }
  Object.assign(listening, { track: null, startedAt: 0, seconds: 0, lastPos: null });
}

media.addEventListener("loadstart", () => {  // nouveau titre : l'ecoute precedente est terminee
  flushListen();
  listening.track = currentTrack() || null;
  listening.startedAt = Date.now() / 1000;
});
media.addEventListener("timeupdate", () => {
  if (media.paused || !listening.track) return;
  const pos = media.currentTime;
  if (listening.lastPos != null) {
    const delta = pos - listening.lastPos;
    if (delta > 0 && delta < 3) listening.seconds += delta;
  }
  listening.lastPos = pos;
});
media.addEventListener("seeking", () => { listening.lastPos = null; });
media.addEventListener("pause", () => { listening.lastPos = null; });
media.addEventListener("ended", () => flushListen(true));
window.addEventListener("beforeunload", () => flushListen());

async function loadListens(force = false) {
  if (STATS.listens && !force) return STATS.listens;
  STATS.loading = true;
  try { STATS.listens = await api("get_listens"); } catch { STATS.listens = []; }
  STATS.loading = false;
  return STATS.listens;
}

// ---------- Page "Statistiques" ----------

const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const PERIODS = [["week", "7 jours"], ["month", "30 jours"], ["year", "Cette année"], ["all", "Depuis toujours"]];
const fmtD = (s) => ST.formatDuration(s);
const pct = (x) => `${Math.round(x * 100)} %`;

VIEWS.stats = () => {
  if (!STATS.listens) {
    loadListens().then(() => { if (S.view.name === "stats") refreshView(); });
    return `<div class="page-head"><h1 class="page-title">Statistiques</h1></div><p class="muted">Chargement…</p>`;
  }
  const range = ST.periodRange(STATS.period);
  const s = ST.compute(STATS.listens, { ...range, tracks: S.tracks });
  const year = ST.recapYear() || new Date().getFullYear() - 1;
  let html = `<div class="page-head stats-head"><div><h1 class="page-title">Statistiques</h1>
      <div class="page-sub">Ce que tu écoutes, quand et comment. Tout est calculé sur ton PC.</div></div>
      <button class="btn primary" data-action="open-recap" data-year="${year}">${icon("sparkle")}Récap ${year}</button></div>
    <div class="segmented stats-periods">${PERIODS.map(([id, label]) =>
      `<button class="${STATS.period === id ? "active" : ""}" data-action="stats-period" data-period="${id}">${label}</button>`).join("")}</div>`;

  const sg = s.suggestions;
  const downloadsCard = card(s.downloadCount, s.downloadCount > 1 ? "téléchargements" : "téléchargement",
    sg.kept ? `dont ${sg.kept} grâce aux suggestions` : "");
  if (!s.listens) {
    if (s.downloadCount || sg.previews) html += `<div class="stats-cards">${downloadsCard}</div>`;
    html += `<div class="panel stats-empty"><div class="setting-name">Pas encore d'écoute sur cette période</div>
      <div class="setting-value">Audora note tes écoutes depuis la version 1.5.5, sur ton PC et ton téléphone.
        Écoute de la musique et reviens ici : les chiffres se remplissent tout seuls.</div></div>`;
  } else {
    html += `<div class="stats-cards">
      ${card(fmtD(s.seconds), "de musique", `${fmtD(s.perDay)} par jour en moyenne`)}
      ${card(s.listens, s.listens > 1 ? "écoutes" : "écoute", `${pct(s.completedRate)} jusqu'au bout`)}
      ${card(s.activeDays, s.activeDays > 1 ? "jours d'écoute" : "jour d'écoute", `record : ${s.streak} jour${s.streak > 1 ? "s" : ""} d'affilée`)}
      ${card(s.topArtists.length ? s.topArtists[0].name : "—", "ton artiste n° 1", s.topArtists[0] ? fmtD(s.topArtists[0].seconds) : "")}
      ${downloadsCard}
    </div>`;
    html += `<div class="stats-grid">
      <section class="panel stats-block"><h2 class="stats-title">Titres les plus écoutés</h2>${rankList(s.topTracks, (t) =>
        [t.title, t.artist, `${t.count} écoute${t.count > 1 ? "s" : ""}`], (t) => t.tid)}</section>
      <section class="panel stats-block"><h2 class="stats-title">Artistes</h2>${rankList(s.topArtists, (a) => [a.name, "", fmtD(a.seconds)])}</section>
      <section class="panel stats-block"><h2 class="stats-title">Genres</h2>${donutHTML(s.genres)}</section>
      <section class="panel stats-block"><h2 class="stats-title">Tes habitudes</h2>
        <div class="stats-sub">Heures de la journée${s.favoriteHour != null ? ` · surtout vers ${s.favoriteHour} h` : ""}</div>
        ${barsHTML(s.hours, (i) => (i % 6 === 0 ? `${i} h` : ""))}
        <div class="stats-sub" style="margin-top:14px">Jours de la semaine${s.favoriteWeekday ? ` · surtout le ${s.favoriteWeekday}` : ""}</div>
        ${barsHTML(s.weekdays, (i) => ST.WEEKDAYS[i].slice(0, 3))}</section>
      <section class="panel stats-block"><h2 class="stats-title">Où tu écoutes</h2>
        ${splitHTML([["PC", s.sources.pc], ["Téléphone", s.sources.phone]])}
        <div class="stats-sub" style="margin-top:14px">${s.bluetoothDevices ? `${s.bluetoothDevices} appareil${s.bluetoothDevices > 1 ? "s" : ""} Bluetooth${s.topBluetooth ? ` · surtout ${esc(s.topBluetooth.name)} (${pct(s.topBluetooth.share)})` : ""}` : "Aucun appareil Bluetooth sur cette période"}</div>
        ${s.devices.length ? `<div class="stats-devices">${s.devices.slice(0, 5).map((d) => `<div>${icon(d.bluetooth ? "bluetooth" : "volume")}<span>${esc(d.name)}</span><b>${fmtD(d.seconds)}</b></div>`).join("")}</div>` : ""}</section>
      <section class="panel stats-block"><h2 class="stats-title">Découvertes</h2>${s.discoveries.length
        ? rankList(s.discoveries, (a) => [a.name, "", fmtD(a.seconds)]) : `<p class="muted">Aucun nouvel artiste sur cette période.</p>`}</section>
    </div>`;
  }
  const dl = ST.compute([], { ...ST.periodRange(STATS.period === "all" ? "all" : "year"), tracks: S.tracks });
  const short = (key) => { const [y, m] = key.split("-").map(Number); return `${MONTHS_SHORT[m - 1]}${STATS.period === "all" ? ` ${String(y).slice(2)}` : ""}`; };
  let dlBars = dl.downloads;
  if (STATS.period !== "all") {  // l'annee entiere, mois sans telechargement compris
    const y = new Date().getFullYear();
    const counts = Object.fromEntries(dl.downloads.map((d) => [d.key, d.count]));
    dlBars = MONTHS_SHORT.map((_, i) => { const key = `${y}-${String(i + 1).padStart(2, "0")}`; return { key, count: counts[key] || 0 }; });
  }
  html += `<div class="stats-grid">
    <section class="panel stats-block"><h2 class="stats-title">Téléchargements ${STATS.period === "all" ? "" : "cette année"}</h2>
      ${dl.downloads.length ? `<div class="stats-sub">${dl.downloadCount} titre${dl.downloadCount > 1 ? "s" : ""}</div>${barsHTML(dlBars.map((d) => d.count), (i) => short(dlBars[i].key), true)}`
        : `<p class="muted">Aucun téléchargement sur cette période.</p>`}</section>
    ${suggestionsStatsHTML(s.suggestions)}
    ${friendsStatsHTML()}
  </div>`;
  return html;
};

const card = (value, label, sub) => `<div class="panel stats-card"><div class="stats-value">${esc(String(value))}</div>
  <div class="stats-label">${esc(label)}</div>${sub ? `<div class="stats-sub">${esc(sub)}</div>` : ""}</div>`;

function rankList(items, parts, trackId = () => null) {
  if (!items.length) return `<p class="muted">Rien pour le moment.</p>`;
  return `<ol class="stats-rank">${items.slice(0, 8).map((it, i) => {
    const [title, sub, value] = parts(it);
    const t = trackId(it) != null ? S.byId.get(trackId(it)) : null;
    return `<li><span class="stats-pos">${i + 1}</span>${t ? coverHTML(t) : ""}<div class="stats-name"><div>${esc(title)}</div>${sub ? `<small>${esc(sub)}</small>` : ""}</div><b>${esc(value)}</b></li>`;
  }).join("")}</ol>`;
}

function barsHTML(values, label, accentAll = false) {
  const max = Math.max(1, ...values);
  return `<div class="stats-bars" style="grid-template-columns:repeat(${values.length},1fr)">${values.map((v, i) =>
    `<div class="stats-bar${accentAll || v === max ? " top" : ""}" title="${typeof v === "number" && !accentAll ? fmtD(v) : v}"><span style="height:${Math.round((v / max) * 100)}%"></span><small>${label(i)}</small></div>`).join("")}</div>`;
}

const DONUT_COLORS = ["var(--accent)", "#7aa2f7", "#9ece6a", "#f7768e", "#e0af68", "#bb9af7", "#73daca", "#8a8f98"];
function donutHTML(genres) {
  if (!genres.length) return `<p class="muted">Rien pour le moment.</p>`;
  let offset = 0;
  const parts = genres.slice(0, 7);
  const rest = genres.slice(7).reduce((x, g) => x + g.share, 0);
  if (rest > 0) parts.push({ name: "Autres", share: rest });
  const arcs = parts.map((g, i) => {
    const len = g.share * 100;
    const arc = `<circle r="15.915" cx="20" cy="20" fill="none" stroke="${DONUT_COLORS[i % DONUT_COLORS.length]}" stroke-width="6"
      stroke-dasharray="${len} ${100 - len}" stroke-dashoffset="${25 - offset}"></circle>`;
    offset += len;
    return arc;
  }).join("");
  return `<div class="stats-donut"><svg viewBox="0 0 40 40" aria-hidden="true">${arcs}</svg>
    <ul>${parts.map((g, i) => `<li><i style="background:${DONUT_COLORS[i % DONUT_COLORS.length]}"></i>${esc(g.name)}<b>${pct(g.share)}</b></li>`).join("")}</ul></div>`;
}

function splitHTML(parts) {
  const total = parts.reduce((x, p) => x + p[1], 0) || 1;
  return `<div class="stats-split">${parts.map(([name, v], i) => `<span style="flex:${Math.max(v, 0.0001)};background:${DONUT_COLORS[i]}"></span>`).join("")}</div>
    <div class="stats-split-legend">${parts.map(([name, v]) => `<span>${esc(name)} <b>${pct(v / total)}</b></span>`).join("")}</div>`;
}

/** Extraits ecoutes dans les suggestions : a part du temps d'ecoute. */
function suggestionsStatsHTML(sg) {
  const refusedLink = `<button class="btn small" data-action="open-refused" style="margin-top:12px">${icon("undo")}Titres refusés</button>`;
  if (!sg.previews) {
    return `<section class="panel stats-block"><h2 class="stats-title">Suggestions</h2>
      <p class="muted">Ouvre « Ta découverte de la semaine » sur l'Accueil : les extraits écoutés et les titres gardés s'afficheront ici.</p>
      ${refusedLink}</section>`;
  }
  const share = (n) => pct(n / sg.previews);
  return `<section class="panel stats-block"><h2 class="stats-title">Suggestions</h2>
    <div class="stats-cards small">${card(sg.previews, sg.previews > 1 ? "extraits écoutés" : "extrait écouté", fmtD(sg.seconds))}
      ${card(sg.kept, sg.kept > 1 ? "gardés" : "gardé", share(sg.kept))}${card(sg.dismissed, "pas pour toi", share(sg.dismissed))}</div>
    <div class="stats-sub" style="margin-top:10px">${sg.later ? `${sg.later} mis de côté pour plus tard · ` : ""}Le temps des extraits ne compte pas dans ton temps d'écoute.</div>
    ${refusedLink}</section>`;
}

function friendsStatsHTML() {
  const st = SOCIAL.state;
  if (!st || !(st.friends || []).some((f) => f.confirmed)) return "";
  const sent = st.sent || [];
  const liked = sent.reduce((x, s) => x + Object.values(s.reactions || {}).filter((r) => r === "like").length, 0);
  return `<section class="panel stats-block"><h2 class="stats-title">Avec tes amis</h2>
    <div class="stats-cards small">${card(sent.length, "musiques envoyées", "")}${card((st.inbox || []).length, "reçues", "")}${card(liked, "« j'aime » reçus", "")}</div></section>`;
}

// ---------- Recap de l'annee, en story ----------

const story = { slides: [], index: 0, timer: null, data: null };
const SLIDE_MS = 6500;

async function openRecap(year) {
  const listens = await loadListens(true);
  startStory(ST.recap(listens, S.tracks, year));
}

/** Recap recu d'un ami : meme story, avec son nom. */
function openFriendRecap(r, fromName) {
  startStory(r, fromName);
}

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
  const coverOf = (t) => (t && t.tid != null && S.byId.get(t.tid)?.cover ? `<img src="${coverUrl(S.byId.get(t.tid))}" alt="">` : "");
  const artistCover = (name) => {
    const t = S.tracks.find((x) => x.artist === name && x.cover);
    return t ? `<img src="${coverUrl(t)}" alt="">` : "";
  };
  const slides = [];
  slides.push(`<div class="story-kicker">${story.from ? `Le récap de ${esc(story.from)}` : r.mini ? "Ton mini-récap" : "Ton récap"}</div>
    <h1 class="story-big">${r.year}<br>en musique</h1>
    <p>${r.mini ? "Les statistiques détaillées arrivent cette année : voici déjà ce qu'Audora sait de ton année." : "Prêt ? Voici ton année."}</p>`);
  if (r.mini) {
    slides.push(`<div class="story-kicker">Tu as téléchargé</div><h1 class="story-big">${r.downloadCount}</h1><p>titres en ${r.year}${r.busiestMonth ? `, surtout en ${esc(r.busiestMonth.label.split(" ")[0])}` : ""}.</p>`);
    if (r.plays) slides.push(`<div class="story-kicker">Tu as lancé</div><h1 class="story-big">${r.plays}</h1><p>écoutes au total, ${esc(r.comparison)}.</p>`);
  } else {
    slides.push(`<div class="story-kicker">Tu as écouté</div><h1 class="story-big">${Math.round(r.seconds / 60).toLocaleString("fr-FR")}</h1>
      <p>minutes de musique, ${esc(r.comparison)}.</p>`);
  }
  const named = (r.genres || []).filter((g) => g.name !== "Autres");  // "Autres" : titres sans genre connu
  if (named.length) slides.push(`<div class="story-kicker">Ton genre de l'année</div><h1 class="story-big">${esc(named[0].name)}</h1>
    <p>${pct(named[0].share)} de ton écoute${named[1] ? `, devant ${esc(named[1].name)}` : ""}.</p>`);
  if (r.topArtists?.length) slides.push(`<div class="story-cover">${artistCover(r.topArtists[0].name)}</div>
    <div class="story-kicker">Ton artiste n° 1</div><h1 class="story-mid">${esc(r.topArtists[0].name)}</h1>
    <p>${r.mini ? `${r.topArtists[0].count} écoutes` : fmtD(r.topArtists[0].seconds)} ensemble cette année.</p>`);
  if (r.topTracks?.length) slides.push(`<div class="story-kicker">Tes titres de l'année</div>
    <ol class="story-top">${r.topTracks.slice(0, 5).map((t, i) => `<li><span>${i + 1}</span>${coverOf(t)}<div><b>${esc(t.title)}</b><small>${esc(t.artist)}</small></div></li>`).join("")}</ol>`);
  if (!r.mini && r.busiestMonth) slides.push(`<div class="story-kicker">Ton mois le plus musical</div><h1 class="story-mid">${esc(r.busiestMonth.label.split(" ")[0])}</h1>
    <p>${fmtD(r.busiestMonth.seconds)} d'écoute${r.favoriteHour != null ? `, et ton heure préférée : ${r.favoriteHour} h` : ""}.</p>`);
  if (!r.mini && r.discoveries?.length) slides.push(`<div class="story-kicker">Ta découverte de l'année</div><h1 class="story-mid">${esc(r.discoveries[0].name)}</h1><p>Tu ne l'écoutais pas avant : ${fmtD(r.discoveries[0].seconds)} ensemble cette année.</p>`);
  if (!r.mini && r.topBluetooth) slides.push(`<div class="story-kicker">Ton fidèle compagnon</div><h1 class="story-mid">${esc(r.topBluetooth.name)}</h1><p>${pct(r.topBluetooth.share)} de ta musique est passée par lui${r.bluetoothDevices > 1 ? `, parmi ${r.bluetoothDevices} appareils Bluetooth` : ""}.</p>`);
  if (r.profile) slides.push(`<div class="story-kicker">Ton profil d'auditeur</div><h1 class="story-mid">${esc(r.profile.name)}</h1><p>${esc(r.profile.text)}</p>`);
  slides.push(`<div class="story-kicker">Ta carte ${r.year}</div><canvas id="recap-canvas" width="1080" height="1920"></canvas>
    <div class="story-actions"><button class="btn primary" data-action="recap-save">${icon("download")}Enregistrer l'image</button>
      ${!story.from && confirmedFriends().length ? `<button class="btn" data-action="recap-send">${icon("send")}Envoyer à un ami</button>` : ""}
      <button class="btn" data-action="recap-close">Fermer</button></div>`);
  return slides;
}

function showSlide() {
  clearTimeout(story.timer);
  const root = $("#story");
  const last = story.index === story.slides.length - 1;
  root.innerHTML = `<div class="story-frame">
    <div class="story-progress">${story.slides.map((_, i) => `<span class="${i < story.index ? "done" : i === story.index ? "now" : ""}"><i style="animation-duration:${SLIDE_MS}ms"></i></span>`).join("")}</div>
    <button class="story-close icon-btn" data-action="recap-close" aria-label="Fermer">${icon("close")}</button>
    ${story.from ? `<div class="story-from">Récap ${story.data.year} de ${esc(story.from)}</div>` : ""}
    <div class="story-slide">${story.slides[story.index]}</div>
    ${last ? "" : `<button class="story-nav prev" data-action="recap-prev" aria-label="Précédent"></button><button class="story-nav next" data-action="recap-next" aria-label="Suivant"></button>`}
  </div>`;
  if (last) drawRecapCard($("#recap-canvas"), story.data);
  else story.timer = setTimeout(() => { story.index++; showSlide(); }, SLIDE_MS);
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Carte au format story (1080 x 1920) : a enregistrer et partager. */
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
  const font = (w, size) => `${w} ${size}px "Bricolage Grotesque", "Segoe UI", sans-serif`;
  ctx.fillStyle = "#fff";
  ctx.font = font(800, 64);
  ctx.fillText(`Mon année ${r.year}`, 80, 170);
  ctx.font = font(600, 40);
  ctx.globalAlpha = 0.85;
  ctx.fillText("en musique", 80, 230);
  ctx.globalAlpha = 1;

  const big = r.mini ? `${r.downloadCount}` : `${Math.round(r.seconds / 60).toLocaleString("fr-FR")}`;
  ctx.font = font(800, 190);
  ctx.fillText(big, 80, 470);
  ctx.font = font(600, 44);
  ctx.fillText(r.mini ? "titres téléchargés" : "minutes écoutées", 80, 540);

  let y = 640;
  const line = (label, value) => {
    ctx.font = font(600, 34);
    ctx.globalAlpha = 0.7;
    ctx.fillText(label, 80, y);
    ctx.globalAlpha = 1;
    ctx.font = font(800, 58);
    ctx.fillText(fit(ctx, value, 920), 80, y + 66);
    y += 150;
  };
  if (r.topArtists?.[0]) line("Artiste n° 1", r.topArtists[0].name);
  const genre = (r.genres || []).find((g) => g.name !== "Autres");
  if (genre) line("Genre de l'année", genre.name);
  if (r.profile) line("Profil", r.profile.name);

  ctx.font = font(600, 34);
  ctx.globalAlpha = 0.7;
  ctx.fillText("Titres de l'année", 80, y);
  ctx.globalAlpha = 1;
  y += 40;
  for (const [i, t] of (r.topTracks || []).slice(0, 5).entries()) {
    const track = t.tid != null ? S.byId.get(t.tid) : null;
    const img = track?.cover ? await loadImage(coverUrl(track)) : null;
    if (img) {
      ctx.save();
      roundRect(ctx, 80, y, 110, 110, 18);
      ctx.clip();
      ctx.drawImage(img, 80, y, 110, 110);
      ctx.restore();
    }
    ctx.font = font(800, 40);
    ctx.fillText(`${i + 1}. ${fit(ctx, t.title, 740)}`, img ? 220 : 80, y + 50);
    ctx.font = font(500, 32);
    ctx.globalAlpha = 0.75;
    ctx.fillText(fit(ctx, t.artist, 740), img ? 220 : 80, y + 95);
    ctx.globalAlpha = 1;
    y += 128;
  }
  ctx.font = font(700, 36);
  ctx.globalAlpha = 0.8;
  ctx.fillText("Audora", 80, 1872);
  ctx.globalAlpha = 1;
}

function fit(ctx, text, width) {
  text = String(text || "");
  if (ctx.measureText(text).width <= width) return text;
  while (text.length > 1 && ctx.measureText(`${text}…`).width > width) text = text.slice(0, -1);
  return `${text}…`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Bandeau sur l'Accueil, du 15 decembre au 15 janvier (pas pour les nouveaux venus). */
function recapBannerHTML() {
  if (!STATS.listens) loadListens().then(() => { if (S.view.name === "home" && STATS.listens.length) refreshView(); });
  const year = ST.recapBannerYear(STATS.listens || [], S.tracks);
  if (!year || S.recapBannerHidden) return "";
  return `<div class="panel recap-banner">${icon("sparkle")}<div><div class="setting-name">Ton récap ${year} est prêt</div>
    <div class="setting-value">Ce que tu as le plus écouté cette année, en quelques écrans.</div></div>
    <button class="btn primary small" data-action="open-recap" data-year="${year}">Voir</button>
    <button class="icon-btn" data-action="recap-banner-hide" aria-label="Masquer">${icon("close")}</button></div>`;
}

Object.assign(ACTIONS, {
  "stats-period": (el) => { STATS.period = el.dataset.period; refreshView(); },
  "open-recap": (el) => openRecap(+el.dataset.year),
  "recap-close": () => closeRecap(),
  "recap-next": () => { if (story.index < story.slides.length - 1) { story.index++; showSlide(); } },
  "recap-prev": () => { if (story.index > 0) { story.index--; showSlide(); } },
  "recap-banner-hide": () => { S.recapBannerHidden = true; refreshView(); },
  "recap-send": async () => {
    const pick = await pickFriends(`Envoyer ton récap ${story.data.year}`, "Envoyer");
    if (!pick) return;
    try {
      await api("social_share_recap", pick.fids, ST.compactRecap(story.data));
      toast(pick.fids.length > 1 ? "Récap envoyé à tes amis" : "Récap envoyé");
    } catch (e) { toast(errMsg(e), "error"); }
  },
  "open-friend-recap": async (el) => {
    const item = await api("social_recap", el.dataset.mid).catch(() => null);
    if (item?.recap) openFriendRecap(item.recap, item.from_name);
  },
  "recap-save": async () => {
    const canvas = $("#recap-canvas");
    if (!canvas) return;
    try {
      const path = await api("save_image", canvas.toDataURL("image/png"), `Audora - recap ${story.data.year}.png`);
      toast(`Image enregistrée : ${path}`);
    } catch (e) { toast(errMsg(e), "error"); }
  },
});

document.addEventListener("keydown", (e) => {
  if ($("#story")?.hidden !== false) return;
  if (e.key === "Escape") closeRecap();
  else if (e.key === "ArrowRight") ACTIONS["recap-next"]();
  else if (e.key === "ArrowLeft") ACTIONS["recap-prev"]();
});
