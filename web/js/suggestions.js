"use strict";
// Audora (PC) — Decouverte : "Ta decouverte de la semaine" (tuile de l'Accueil) et cartes a faire
// glisser (droite = garder, gauche = pas interesse, haut = plus tard). Suggestions : core/suggestions.py.
// Fichiers charges dans l'ordre par index.html, ils partagent les memes variables globales.

const DISCOVER = { weekly: null, deck: null, queue: [], busy: false, refused: null };
const UNDO_GRACE_MS = 6000;  // un titre garde attend ce delai avant sa recherche YouTube : "Annuler" reste possible

Object.assign(ICONS, { undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>' });

// ---------- Tuile "Ta decouverte de la semaine" ----------

function weeklyTileHTML() {
  const w = DISCOVER.weekly;
  if (!w) {
    api("suggestions_weekly").then((data) => {
      DISCOVER.weekly = data;
      const box = $("#weekly-tile");
      if (box) box.outerHTML = weeklyTileHTML();
    }).catch(() => {});
    return `<div id="weekly-tile"></div>`;
  }
  if (!w.items.length) {
    return w.error ? `<section class="section" id="weekly-tile"><div class="panel weekly-down">${icon("sparkle")}
      <div><div class="setting-name">Ta découverte de la semaine</div><div class="setting-value">${esc(w.error)}</div></div>
      <button class="btn small" data-action="weekly-retry">${icon("refresh")}Réessayer</button></div></section>` : `<div id="weekly-tile"></div>`;
  }
  const covers = w.items.filter((s) => s.cover).slice(0, 4);
  const names = [...new Set(w.items.map((s) => s.artist))].slice(0, 3).join(", ");
  return `<section class="section" id="weekly-tile"><button class="weekly" data-action="deck-weekly">
    <div class="weekly-collage">${covers.map((s) => `<img src="${esc(s.cover)}" alt="">`).join("")}</div>
    <div class="weekly-text"><div class="weekly-kicker">${icon("sparkle")}${w.stale ? "Mix de la semaine dernière" : "Nouveau chaque lundi"}</div>
      <div class="weekly-title">Ta découverte de la semaine</div>
      <div class="weekly-sub">${plural(w.items.length, "titre")} · ${esc(names)}…</div>
      <span class="btn primary small">${icon("play")}Découvrir</span></div></button>
    ${w.stale ? `<div class="weekly-stale">${esc(w.error)} <button class="link-btn" data-action="weekly-retry">Réessayer</button></div>` : ""}</section>`;
}

// ---------- Cartes a faire glisser ----------

async function openDeck({ title, items = null, seed = null }) {
  stopDeckPreview();
  if (previewState.id) stopPreview();
  if (!media.paused) media.pause();
  DISCOVER.deck = { title, items: items || [], index: 0, kept: 0, seed, page: 0, loading: !items, history: [] };
  showDeckRoot();
  if (!items) await loadMoreCards();
  renderDeck();
}

async function loadMoreCards() {
  const d = DISCOVER.deck;
  d.loading = true;
  renderDeck();
  try {
    const more = d.seed ? await api("suggestions_for", d.seed.artist, d.seed.title || null, d.page)
      : await api("suggestions_home", d.page + 2);
    d.page += 1;
    const known = new Set(d.items.map((s) => `${s.artist}|${s.title}`));
    d.items.push(...more.filter((s) => !known.has(`${s.artist}|${s.title}`)));
  } catch (e) {
    toast(errMsg(e), "error");
  }
  d.loading = false;
}

function showDeckRoot() {
  let root = $("#deck");
  if (!root) {
    root = document.createElement("div");
    root.id = "deck";
    root.className = "deck";
    document.body.appendChild(root);
  }
  root.hidden = false;
}

function closeDeck() {
  logCardPreview(null);
  stopDeckPreview();
  const root = $("#deck");
  if (root) root.hidden = true;
  DISCOVER.deck = null;
  if (S.view.name === "home") refreshView();
}

function renderDeck() {
  const d = DISCOVER.deck, root = $("#deck");
  if (!d || !root) return;
  const s = d.items[d.index];
  if (s && d.shown === s && $("#deck-card")) {
    // Meme carte (la suite des suggestions vient d'arriver) : on ne touche ni a la carte ni a l'extrait.
    const count = root.querySelector(".deck-count");
    if (count) count.textContent = `${d.index + 1} / ${d.items.length}`;
    renderDeckFoot();
    return;
  }
  d.shown = s || null;
  let body;
  if (d.loading && !s) {
    body = `<div class="deck-empty"><span class="spinner"></span><p>Recherche de titres pour toi…</p></div>`;
  } else if (!s) {
    body = `<div class="deck-empty"><div class="deck-done">${icon("sparkle")}</div>
      <h2>C'est tout pour le moment !</h2>
      <p>${d.kept ? `${plural(d.kept, "titre")} gardé${d.kept > 1 ? "s" : ""} : ${d.kept > 1 ? "ils arrivent" : "il arrive"} dans tes téléchargements.` : "Rien ne t'a plu cette fois ?"}</p>
      <div class="deck-end-actions"><button class="btn primary" data-action="deck-more">${icon("refresh")}Encore des titres</button>
        <button class="btn" data-action="deck-close">Fermer</button></div></div>
      <div class="deck-foot" id="deck-foot"></div>`;
  } else {
    body = `<div class="deck-card" id="deck-card">
        <div class="deck-cover">${s.cover ? `<img src="${esc(s.cover)}" alt="" draggable="false">` : coverHTML({ title: s.title, artist: s.artist })}
          <span class="deck-stamp keep">GARDER</span><span class="deck-stamp skip">NON</span></div>
        <div class="deck-info"><div class="deck-title">${esc(s.title)}</div><div class="deck-artist">${esc(s.artist)}${s.year ? ` · ${s.year}` : ""}</div>
          <div class="deck-progress"><span id="deck-progress"></span></div></div>
      </div>
      <div class="deck-actions">
        <button class="deck-btn no" data-action="deck-no" title="Pas intéressé (←)" aria-label="Pas intéressé">${icon("close")}</button>
        <button class="deck-btn later" data-action="deck-later" title="Plus tard (↑)" aria-label="Plus tard">${icon("next")}</button>
        <button class="deck-btn yes" data-action="deck-yes" title="Garder (→)" aria-label="Garder">${icon("heart")}</button>
      </div>
      <div class="deck-foot" id="deck-foot"></div>`;
  }
  root.innerHTML = `<div class="deck-frame"><div class="deck-head"><div><div class="deck-name">${esc(d.title)}</div>
      <div class="deck-count">${s ? `${d.index + 1} / ${d.items.length}` : ""}</div></div>
      <div class="deck-tools"><label class="deck-volume" title="Volume (molette pour doser)">${icon("volume")}
        <input type="range" class="slider" id="deck-volume" min="0" max="1000" step="1" value="${$("#volume").value}" aria-label="Volume"></label>
      <button class="icon-btn" data-action="deck-close" aria-label="Fermer">${icon("close")}</button></div></div>${body}</div>`;
  bindDeckVolume();
  renderDeckFoot();
  if (s) {
    bindSwipe($("#deck-card"));
    playDeckPreview(s);
  } else {
    stopDeckPreview();
  }
}

/** Sous les boutons : "Annuler" apres un choix (erreur de manip), sinon l'aide. */
function renderDeckFoot() {
  const foot = $("#deck-foot"), last = DISCOVER.deck?.history.at(-1);
  if (!foot) return;
  foot.innerHTML = last
    ? `<button class="deck-undo" data-action="deck-undo" title="Annuler (↓ ou Ctrl+Z)">${icon("undo")}Annuler « ${esc(last.s.title)} »</button>`
    : DISCOVER.deck?.items[DISCOVER.deck.index] ? `<div class="deck-hint">Glisse la carte, ou utilise les flèches ← ↑ → du clavier</div>` : "";
}

/** Statistiques : l'extrait de la carte qui s'en va (temps ecoute et choix), compte a part.
 *  Renvoie de quoi l'effacer si le choix est annule. */
function logCardPreview(choice) {
  const d = DISCOVER.deck;
  const s = d?.listening;
  if (!s) return null;
  d.listening = null;
  const seconds = previewAudio.getAttribute("src") ? previewAudio.currentTime : 0;
  if (seconds < 1) return null;
  const uid = `pc-sug-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const saved = api("log_listen", { uid, track_id: null, title: s.title, artist: s.artist, duration: s.duration, started_at: d.listenStart,
    seconds: Math.round(seconds * 10) / 10, completed: seconds >= 29, source: "suggest", choice }).catch(() => {});
  return { uid, saved };
}

/** Les liens d'extraits Deezer expirent (une vingtaine de minutes) : on en redemande un au besoin. */
const previewExpired = (url) => { const m = /exp=(\d+)/.exec(url || ""); return !url || (m && +m[1] < Date.now() / 1000 + 60); };

async function playDeckPreview(s) {
  stopDeckPreview();
  if (DISCOVER.deck) Object.assign(DISCOVER.deck, { listening: s, listenStart: Date.now() / 1000 });
  if (previewExpired(s.preview)) {
    s.preview = await api("suggestion_preview", s.id || null, s.artist, s.title).catch(() => "");
    if (DISCOVER.deck?.listening !== s) return;  // carte deja passee
  }
  if (!s.preview) return;
  previewAudio.src = s.preview;  // extrait de 30 s fourni par Deezer : rien ne passe par YouTube
  previewAudio.volume = media.volume;
  previewAudio.ontimeupdate = () => {
    const bar = $("#deck-progress");
    if (bar && previewAudio.duration) bar.style.width = `${(previewAudio.currentTime / previewAudio.duration) * 100}%`;
  };
  previewAudio.play().catch(() => {});
}

function stopDeckPreview() {
  previewAudio.ontimeupdate = null;
  if (previewAudio.getAttribute("src") && !previewState.id) {
    previewAudio.pause();
    previewAudio.removeAttribute("src");
  }
}

/** Volume dans les cartes : le meme que celui du lecteur (la barre de lecture est cachee dessous). */
function bindDeckVolume() {
  const slider = $("#deck-volume");
  if (!slider) return;
  const apply = (pos) => {
    setVolumePosition(pos);
    slider.value = $("#volume").value;
    setSliderFill(slider, slider.value / VOLUME_MAX_POS);
    previewAudio.volume = media.volume;
  };
  setSliderFill(slider, slider.value / VOLUME_MAX_POS);
  slider.addEventListener("input", () => apply(+slider.value));
  slider.closest(".deck-volume").addEventListener("wheel", (e) => {
    e.preventDefault();
    apply(+slider.value + ((e.deltaY || e.deltaX) < 0 ? 1 : -1) * (e.shiftKey ? 4 : 20));
  }, { passive: false });
}

/** Glisser la carte a la souris : au-dela de 110 px, on decide. */
function bindSwipe(card) {
  if (!card) return;
  let start = null;
  card.addEventListener("pointerdown", (e) => {
    start = { x: e.clientX, y: e.clientY };
    try { card.setPointerCapture(e.pointerId); } catch { /* contact deja termine */ }
    card.classList.add("dragging");
  });
  card.addEventListener("pointermove", (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = Math.min(0, e.clientY - start.y);
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
    card.classList.toggle("to-keep", dx > 60);
    card.classList.toggle("to-skip", dx < -60);
  });
  const end = (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    card.classList.remove("dragging");
    if (dx > 110) decide("yes");
    else if (dx < -110) decide("no");
    else if (dy < -110) decide("later");
    else { card.style.transform = ""; card.classList.remove("to-keep", "to-skip"); }
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);
}

const dismissDetails = (s) => ({ id: s.id, cover: s.cover, album: s.album, year: s.year, duration: s.duration });

function decide(choice) {
  const d = DISCOVER.deck;
  const s = d?.items[d.index];
  if (!s || d.moving) return;
  d.moving = true;
  const step = { s, choice, listen: logCardPreview(choice), weeklyAt: DISCOVER.weekly ? DISCOVER.weekly.items.indexOf(s) : -1 };
  const card = $("#deck-card");
  if (card) card.classList.add(`out-${choice}`);
  if (choice === "yes") {
    d.kept++;
    queueDownload(s);
  } else if (choice === "no") {
    step.saved = api("suggestion_dismiss", s.artist, s.title, dismissDetails(s)).catch(() => {});
    if (DISCOVER.weekly) DISCOVER.weekly.items = DISCOVER.weekly.items.filter((x) => x !== s);
  }
  d.history = [...d.history, step].slice(-30);
  setTimeout(() => {
    d.moving = false;
    if (DISCOVER.deck !== d) return;
    d.index++;
    renderDeck();
    if (d.index >= d.items.length - 1 && !d.loading && d.seed) loadMoreCards().then(renderDeck);  // encore des cartes a venir
  }, 260);
}

/** Erreur de manip : la carte precedente revient (avec son extrait) et son choix est efface. */
async function undoDecision() {
  const d = DISCOVER.deck;
  const last = d?.history.at(-1);
  if (!last || d.moving) return;
  d.history = d.history.slice(0, -1);
  if (last.choice === "yes") {
    const queued = DISCOVER.queue.findIndex((q) => q.s === last.s);
    if (queued < 0) {
      toast(`« ${last.s.title} » est déjà en cours de téléchargement`);
      renderDeckFoot();
      return;
    }
    DISCOVER.queue.splice(queued, 1);
    d.kept--;
  } else if (last.choice === "no") {
    await last.saved;  // le refus doit etre enregistre avant d'etre efface
    api("suggestion_undismiss", last.s.artist, last.s.title).catch(() => {});
    const w = DISCOVER.weekly;
    if (w && last.weeklyAt >= 0 && !w.items.includes(last.s)) w.items.splice(Math.min(last.weeklyAt, w.items.length), 0, last.s);
  }
  if (last.listen) last.listen.saved.then(() => api("forget_listen", last.listen.uid)).catch(() => {});
  if (DISCOVER.deck !== d) return;
  logCardPreview(null);  // l'extrait de la carte affichee, s'il a ete ecoute
  d.index = Math.max(0, d.items.indexOf(last.s));
  d.shown = null;
  renderDeck();
}

/** "Garder" : une recherche YouTube a la fois, espacees (pas de rafale, meme en gardant tout).
 *  Chaque titre attend quelques secondes avant de partir : on peut encore l'annuler. */
function queueDownload(s) {
  DISCOVER.queue.push({ s, at: Date.now() + UNDO_GRACE_MS });
  if (DISCOVER.busy) return;
  DISCOVER.busy = true;
  (async () => {
    while (DISCOVER.queue.length) {
      const next = DISCOVER.queue[0];
      if (next.at > Date.now()) await new Promise((r) => setTimeout(r, next.at - Date.now()));
      if (DISCOVER.queue[0] !== next) continue;  // annule entre-temps
      const item = DISCOVER.queue.shift().s;
      try {
        await api("suggestion_download", [item]);
        if (DISCOVER.weekly) DISCOVER.weekly.items = DISCOVER.weekly.items.filter((x) => x !== item);
        toast(`« ${item.title} » ajouté aux téléchargements`);
      } catch (e) {
        toast(`« ${item.title} » : ${errMsg(e)}`, "error");
      }
      if (DISCOVER.queue.length) await new Promise((r) => setTimeout(r, 4000));
    }
    DISCOVER.busy = false;
  })();
}

// ---------- Autres entrees : apres un telechargement, page d'un artiste ----------

function lastDownloadedTrack() {
  return audioTracks().filter((t) => t.artist && t.artist !== "Artiste inconnu")
    .sort((a, b) => (b.added_at || 0) - (a.added_at || 0))[0] || null;
}

function renderDownloadSuggestions() {
  const host = $("#dl-suggest");
  if (!host) return;
  const t = lastDownloadedTrack();
  host.innerHTML = t ? `<button class="panel discover-entry" data-action="deck-seed" data-artist="${esc(t.artist)}" data-title="${esc(t.title)}">
      ${coverHTML(t)}<div><div class="setting-name">Découvrir des titres comme « ${esc(t.title)} »</div>
      <div class="setting-value">Des artistes proches de ${esc(t.artist)}, de la même époque : écoute un extrait, garde ce qui te plaît.</div></div>
      ${icon("sparkle")}</button>` : "";
}

Object.assign(ACTIONS, {
  "deck-weekly": () => {
    const w = DISCOVER.weekly;
    if (w?.items.length) openDeck({ title: "Ta découverte de la semaine", items: w.items.slice() });
  },
  "deck-seed": (el) => openDeck({ title: `Comme ${el.dataset.artist}`, seed: { artist: el.dataset.artist, title: el.dataset.title || null } }),
  "deck-yes": () => decide("yes"),
  "deck-no": () => decide("no"),
  "deck-later": () => decide("later"),
  "deck-close": () => closeDeck(),
  "weekly-retry": () => {
    DISCOVER.weekly = null;
    const box = $("#weekly-tile");
    if (box) box.outerHTML = weeklyTileHTML();
  },
  "deck-undo": () => undoDecision(),
  "deck-more": async () => {
    const d = DISCOVER.deck;
    if (!d) return;
    await loadMoreCards();
    renderDeck();
  },
});

document.addEventListener("keydown", (e) => {
  if (!DISCOVER.deck || $("#deck")?.hidden !== false) return;
  if (e.target.closest?.("input")) return;  // fleches sur le curseur de volume : pas de choix de carte
  const choice = { ArrowRight: "yes", ArrowLeft: "no", ArrowUp: "later" }[e.key];
  if (choice) { e.preventDefault(); decide(choice); }
  else if (e.key === "ArrowDown" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z")) { e.preventDefault(); undoDecision(); }
  else if (e.key === "Escape") closeDeck();
}, true);

// ---------- Titres refuses : les reecouter, les remettre, les telecharger ----------

const refusedDate = (t) => new Date(t * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

VIEWS.refused = () => {
  const r = DISCOVER.refused;
  if (!r) {
    DISCOVER.refused = { items: null, playing: null };
    api("suggestions_dismissed").then((items) => {
      if (!DISCOVER.refused) return;
      DISCOVER.refused.items = items;
      if (S.view.name === "refused") refreshView();
    }).catch((e) => toast(errMsg(e), "error"));
  }
  const items = DISCOVER.refused.items;
  const head = `<button class="more back-link" data-action="nav" data-view="stats">${icon("chevron-left")}Statistiques</button>
    <div class="page-head"><div><h1 class="page-title">Titres refusés</h1>
      <div class="page-sub">Les suggestions passées en « Pas pour toi ». Réécoute un extrait, remets un titre dans tes suggestions ou télécharge-le.</div></div>
      </div>`;
  if (!items) return head + `<p class="muted">Chargement…</p>`;
  if (!items.length) return head + `<div class="panel stats-empty"><p class="muted">Aucun titre refusé pour le moment.</p></div>`;
  return head + `<div class="refused-list">${items.map((t, i) => {
    const playing = DISCOVER.refused.playing === t;
    return `<div class="panel refused-row${playing ? " previewing" : ""}">
      <button class="refused-cover" data-action="refused-play" data-i="${i}" aria-label="${playing ? "Arrêter l'extrait" : "Écouter l'extrait"}">
        ${t.cover ? `<img src="${esc(t.cover)}" alt="" loading="lazy">` : coverHTML({ title: t.title, artist: t.artist })}
        <span class="preview-badge">${playing && DISCOVER.refused.loading ? '<span class="spinner"></span>' : icon(playing ? "pause" : "play")}</span></button>
      <div class="refused-text"><div class="row-title">${esc(t.title)}</div>
        <div class="row-artist">${esc(t.artist)}${t.year ? ` · ${t.year}` : ""} · refusé le ${refusedDate(t.at)}</div></div>
      <button class="btn small" data-action="refused-restore" data-i="${i}" title="Il pourra de nouveau t'être proposé">${icon("undo")}Remettre</button>
      <button class="btn primary small" data-action="refused-download" data-i="${i}">${icon("download")}Télécharger</button></div>`;
  }).join("")}</div>`;
};

function stopRefusedPreview() {
  const r = DISCOVER.refused;
  if (!r?.playing) return;
  r.playing = null;
  previewAudio.onended = null;
  stopDeckPreview();
}

async function playRefused(t) {
  const r = DISCOVER.refused;
  if (r.playing === t) { stopRefusedPreview(); refreshView(); return; }
  stopRefusedPreview();
  if (previewState.id) stopPreview();
  if (!media.paused) media.pause();
  Object.assign(r, { playing: t, loading: true });
  refreshView();
  const url = await api("suggestion_preview", t.id || null, t.artist, t.title).catch(() => "");
  if (r.playing !== t) return;
  r.loading = false;
  if (!url) { r.playing = null; toast("Pas d'extrait disponible pour ce titre", "error"); refreshView(); return; }
  previewAudio.src = url;
  previewAudio.volume = media.volume;
  previewAudio.onended = () => { if (r.playing === t) { r.playing = null; if (S.view.name === "refused") refreshView(); } };
  previewAudio.play().catch(() => {});
  refreshView();
}

function refusedAt(el) {
  return DISCOVER.refused?.items?.[+el.dataset.i];
}

function dropRefused(t) {
  if (DISCOVER.refused.playing === t) stopRefusedPreview();
  DISCOVER.refused.items = DISCOVER.refused.items.filter((x) => x !== t);
  refreshView();
}

Object.assign(ACTIONS, {
  "open-refused": () => { DISCOVER.refused = null; go("refused"); },
  "refused-play": (el) => { const t = refusedAt(el); if (t) playRefused(t); },
  "refused-restore": async (el) => {
    const t = refusedAt(el);
    if (!t) return;
    await api("suggestion_undismiss", t.artist, t.title).catch(() => {});
    dropRefused(t);
    toast(`« ${t.title} » pourra de nouveau t'être proposé`);
  },
  "refused-download": async (el) => {
    const t = refusedAt(el);
    if (!t) return;
    await api("suggestion_undismiss", t.artist, t.title).catch(() => {});
    dropRefused(t);
    queueDownload(t);
    toast(`« ${t.title} » va être téléchargé`);
  },
});
