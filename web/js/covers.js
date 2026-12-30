"use strict";
// Audora (PC) — Pochettes manquantes : choisir parmi celles trouvées chez Deezer et iTunes (core/genres.py).
// Fichiers chargés dans l'ordre par index.html, variables globales partagées.

// ---------- Pochettes manquantes : choisir parmi celles trouvées chez Deezer et iTunes ----------

Object.assign(ICONS, { image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>' });
const COVERS = { list: null, open: null, found: {}, busy: false };

VIEWS.covers = () => `
  <button class="more back-link" data-action="nav" data-view="songs">${icon("chevron-left")}Titres</button>
  <div class="page-head"><div><h1 class="page-title">Pochettes manquantes</h1>
    <div class="page-sub">Audora cherche tout seul les pochettes, mais n'en a pas trouvé pour ces titres. Clique sur « Chercher » : choisis la bonne parmi celles trouvées chez Deezer et iTunes.</div></div></div>
  <div id="covers-list"><p class="muted">Chargement…</p></div>`;

MOUNTS.covers = async () => {
  COVERS.list = await api("missing_covers").catch(() => []);
  renderCovers();
};

function renderCovers() {
  const box = $("#covers-list");
  if (!box) return;
  if (!COVERS.list.length) { box.innerHTML = emptyHTML("Toutes tes musiques ont une pochette", "Rien à faire ici."); return; }
  box.innerHTML = `<div class="covers-list">${COVERS.list.map((t) => {
    const found = COVERS.found[t.id];
    const open = COVERS.open === t.id;
    return `<section class="panel cover-row">
      <div class="cover-row-head">${coverHTML(t)}<div style="min-width:0"><div class="row-title">${esc(t.title)}</div><div class="row-artist">${esc(t.artist)}</div></div>
        <button class="btn small" data-action="covers-search" data-id="${t.id}">${icon("search")}${open ? "Masquer" : "Chercher"}</button></div>
      ${open ? (found === undefined ? `<p class="muted"><span class="spinner"></span> Recherche…</p>`
        : found.length ? `<div class="cover-choices">${found.map((c, i) => `<button class="cover-choice" data-action="covers-apply" data-id="${t.id}" data-i="${i}" title="${esc(c.label)}">
            <img src="${esc(c.thumb)}" alt="" loading="lazy"><span>${esc(c.label)}</span><small>${esc(c.source)}</small></button>`).join("")}</div>`
        : `<p class="muted">Aucune pochette trouvée pour ce titre.</p>`) : ""}</section>`;
  }).join("")}</div>`;
}

Object.assign(ACTIONS, {
  "covers-search": async (el) => {
    const id = +el.dataset.id;
    COVERS.open = COVERS.open === id ? null : id;
    renderCovers();
    if (COVERS.open !== id || COVERS.found[id]) return;
    COVERS.found[id] = await api("cover_candidates", id).catch(() => []);
    renderCovers();
  },
  "covers-apply": async (el) => {
    const id = +el.dataset.id, choice = COVERS.found[id]?.[+el.dataset.i];
    if (!choice || COVERS.busy) return;
    COVERS.busy = true;
    try {
      await api("apply_cover", id, choice.url);
      COVERS.list = COVERS.list.filter((t) => t.id !== id);
      COVERS.open = null;
      toast("Pochette ajoutée");
      renderCovers();
    } catch (e) { toast(errMsg(e), "error"); }
    COVERS.busy = false;
  },
});
