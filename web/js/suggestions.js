"use strict";
// Audora (PC) — Decouverte : "Ta decouverte de la semaine" (tuile de l'Accueil) et cartes a faire
// glisser (droite = garder, gauche = pas interesse, haut = plus tard). Suggestions : core/suggestions.py.
// Fichiers charges dans l'ordre par index.html, ils partagent les memes variables globales.

const DISCOVER = { weekly: null, deck: null, queue: [], busy: false };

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
  if (!w.items.length) return `<div id="weekly-tile"></div>`;
  const covers = w.items.filter((s) => s.cover).slice(0, 4);
  const names = [...new Set(w.items.map((s) => s.artist))].slice(0, 3).join(", ");
  return `<section class="section" id="weekly-tile"><button class="weekly" data-action="deck-weekly">
    <div class="weekly-collage">${covers.map((s) => `<img src="${esc(s.cover)}" alt="">`).join("")}</div>
    <div class="weekly-text"><div class="weekly-kicker">${icon("sparkle")}Nouveau chaque lundi</div>
      <div class="weekly-title">Ta découverte de la semaine</div>
      <div class="weekly-sub">${plural(w.items.length, "titre")} · ${esc(names)}…</div>
      <span class="btn primary small">${icon("play")}Découvrir</span></div></button></section>`;
}

// ---------- Cartes a faire glisser ----------

async function openDeck({ title, items = null, seed = null }) {
  stopDeckPreview();
  if (previewState.id) stopPreview();
  if (!media.paused) media.pause();
  DISCOVER.deck = { title, items: items || [], index: 0, kept: 0, seed, page: 0, loading: !items };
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
        <button class="btn" data-action="deck-close">Fermer</button></div></div>`;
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
      <div class="deck-hint">Glisse la carte, ou utilise les flèches ← ↑ → du clavier</div>`;
  }
  root.innerHTML = `<div class="deck-frame"><div class="deck-head"><div><div class="deck-name">${esc(d.title)}</div>
      <div class="deck-count">${s ? `${d.index + 1} / ${d.items.length}` : ""}</div></div>
      <button class="icon-btn" data-action="deck-close" aria-label="Fermer">${icon("close")}</button></div>${body}</div>`;
  if (s) {
    bindSwipe($("#deck-card"));
    playDeckPreview(s);
  } else {
    stopDeckPreview();
  }
}

/** Statistiques : l'extrait de la carte qui s'en va (temps ecoute et choix), compte a part. */
function logCardPreview(choice) {
  const d = DISCOVER.deck;
  const s = d?.listening;
  if (!s) return;
  d.listening = null;
  const seconds = previewAudio.getAttribute("src") ? previewAudio.currentTime : 0;
  if (seconds < 1) return;
  api("log_listen", { track_id: null, title: s.title, artist: s.artist, duration: s.duration, started_at: d.listenStart,
    seconds: Math.round(seconds * 10) / 10, completed: seconds >= 29, source: "suggest", choice }).catch(() => {});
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

function decide(choice) {
  const d = DISCOVER.deck;
  const s = d?.items[d.index];
  if (!s) return;
  logCardPreview(choice);
  const card = $("#deck-card");
  if (card) card.classList.add(`out-${choice}`);
  if (choice === "yes") {
    d.kept++;
    queueDownload(s);
  } else if (choice === "no") {
    api("suggestion_dismiss", s.artist, s.title).catch(() => {});
    if (DISCOVER.weekly) DISCOVER.weekly.items = DISCOVER.weekly.items.filter((x) => x !== s);
  }
  setTimeout(() => {
    d.index++;
    renderDeck();
    if (d.index >= d.items.length - 1 && !d.loading && d.seed) loadMoreCards().then(renderDeck);  // encore des cartes a venir
  }, 260);
}

/** "Garder" : une recherche YouTube a la fois, espacees (pas de rafale, meme en gardant tout). */
function queueDownload(s) {
  DISCOVER.queue.push(s);
  if (DISCOVER.busy) return;
  DISCOVER.busy = true;
  (async () => {
    while (DISCOVER.queue.length) {
      const item = DISCOVER.queue.shift();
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
  "deck-more": async () => {
    const d = DISCOVER.deck;
    if (!d) return;
    await loadMoreCards();
    renderDeck();
  },
});

document.addEventListener("keydown", (e) => {
  if (!DISCOVER.deck || $("#deck")?.hidden !== false) return;
  const choice = { ArrowRight: "yes", ArrowLeft: "no", ArrowUp: "later" }[e.key];
  if (choice) { e.preventDefault(); decide(choice); }
  else if (e.key === "Escape") closeDeck();
}, true);
