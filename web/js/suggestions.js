"use strict";
// Audora (PC) — Suggestions "Tu aimeras peut-etre" (artistes similaires, via Deezer : core/suggestions.py).
// Fichiers charges dans l'ordre par index.html, ils partagent les memes variables globales.
//
// Dans une vue : <div class="suggest-box" data-seed-artist="..." data-seed-title="..."></div>
// (ou data-home="1") ; la boite se remplit toute seule apres l'affichage de la vue.

const SUGGEST = { cache: new Map(), preview: null };
const suggestKey = (box) => box.dataset.home ? "home" : `${box.dataset.seedArtist}|${box.dataset.seedTitle || ""}`;

async function fillSuggestBox(box, page = 0) {
  const key = suggestKey(box);
  box.dataset.filled = "1";
  let entry = SUGGEST.cache.get(key);
  if (!entry || entry.page !== page) {
    box.innerHTML = `<p class="muted suggest-loading"><span class="spinner"></span>Recherche d'artistes similaires…</p>`;
    try {
      const items = box.dataset.home ? await api("suggestions_home", page)
        : await api("suggestions_for", box.dataset.seedArtist, box.dataset.seedTitle || null, page);
      entry = { items, page };
      SUGGEST.cache.set(key, entry);
    } catch (e) {
      box.innerHTML = `<p class="muted">${esc(errMsg(e))}</p>`;
      return;
    }
  }
  renderSuggestBox(box, entry);
}

function renderSuggestBox(box, entry) {
  const items = entry.items.filter((s) => !s.gone);
  if (!items.length) {
    box.innerHTML = `<p class="muted">Pas de nouvelle suggestion pour le moment.</p>`;
    return;
  }
  box.innerHTML = `<div class="suggest-list">${items.map((s, i) => {
    const playing = SUGGEST.preview === s.preview && s.preview;
    return `<div class="suggest-row">
      <button class="suggest-cover" data-action="sug-preview" data-i="${i}" ${s.preview ? "" : "disabled"} title="${playing ? "Arrêter" : "Écouter un extrait"}">
        ${s.cover ? `<img src="${esc(s.cover)}" alt="" loading="lazy">` : coverHTML({ title: s.title, artist: s.artist })}
        ${s.preview ? `<span class="preview-badge">${icon(playing ? "pause" : "play")}</span>` : ""}</button>
      <div style="min-width:0"><div class="row-title">${esc(s.title)}</div>
        <div class="row-sub">${esc(s.artist)}${s.year ? ` · ${s.year}` : ""}</div></div>
      <div class="actions">
        ${s.queued ? `<span class="muted">Ajouté</span>` : `<button class="btn small primary" data-action="sug-download" data-i="${i}">${icon("download")}Télécharger</button>`}
        <button class="icon-btn" data-action="sug-dismiss" data-i="${i}" title="Pas intéressé" aria-label="Pas intéressé">${icon("close")}</button>
      </div></div>`;
  }).join("")}</div>
  <div class="suggest-foot">
    <button class="btn small" data-action="sug-more">${icon("refresh")}Autres suggestions</button>
    ${items.some((s) => !s.queued) ? `<button class="btn small" data-action="sug-all">${icon("download")}Tout télécharger</button>` : ""}
    <span class="muted">Suggestions Deezer · rien n'est téléchargé sans ton accord</span>
  </div>`;
  box._items = items;
}

function boxOf(el) {
  const box = el.closest(".suggest-box");
  return box ? { box, items: box._items || [], item: (box._items || [])[+el.dataset.i] } : {};
}

function stopSuggestPreview() {
  if (!SUGGEST.preview) return;
  previewAudio.pause();
  previewAudio.removeAttribute("src");
  SUGGEST.preview = null;
}

// Les boites se remplissent des que la vue les affiche.
new MutationObserver(() => {
  for (const box of $$(".suggest-box:not([data-filled])")) {
    const entry = SUGGEST.cache.get(suggestKey(box));
    if (entry) { box.dataset.filled = "1"; renderSuggestBox(box, entry); } else fillSuggestBox(box);
  }
}).observe($("#view"), { childList: true, subtree: true });

/** Graine des suggestions de la page Telechargements : le dernier titre telecharge. */
function lastDownloadedTrack() {
  return audioTracks().filter((t) => t.artist && t.artist !== "Artiste inconnu")
    .sort((a, b) => (b.added_at || 0) - (a.added_at || 0))[0] || null;
}

function renderDownloadSuggestions() {
  const host = $("#dl-suggest");
  if (!host) return;
  const t = lastDownloadedTrack();
  if (!t) { host.innerHTML = ""; return; }
  if (host.dataset.seed === `${t.artist}|${t.title}`) return;
  host.dataset.seed = `${t.artist}|${t.title}`;
  host.innerHTML = `<section class="section"><h2 class="section-title">Tu aimeras peut-être
      <span class="muted suggest-why">parce que tu as téléchargé « ${esc(t.title)} » de ${esc(t.artist)}</span></h2>
    <div class="suggest-box" data-seed-artist="${esc(t.artist)}" data-seed-title="${esc(t.title)}"></div></section>`;
}

Object.assign(ACTIONS, {
  "sug-preview": (el) => {
    const { box, item } = boxOf(el);
    if (!item?.preview) return;
    if (SUGGEST.preview === item.preview) { stopSuggestPreview(); renderSuggestBox(box, SUGGEST.cache.get(suggestKey(box))); return; }
    if (previewState.id) stopPreview();
    stopSuggestPreview();
    if (!media.paused) media.pause();
    SUGGEST.preview = item.preview;
    previewAudio.src = item.preview;  // extrait de 30 s fourni par Deezer : rien ne passe par YouTube
    previewAudio.volume = media.volume;
    previewAudio.play().catch(() => { toast("Extrait indisponible", "error"); stopSuggestPreview(); });
    previewAudio.onended = () => { stopSuggestPreview(); renderSuggestBox(box, SUGGEST.cache.get(suggestKey(box))); };
    renderSuggestBox(box, SUGGEST.cache.get(suggestKey(box)));
  },
  "sug-download": async (el) => {
    const { box, item } = boxOf(el);
    if (!item) return;
    el.disabled = true;
    try {
      await api("suggestion_download", [item]);
      item.queued = true;
      toast(`« ${item.title} » ajouté aux téléchargements`);
    } catch (e) { toast(errMsg(e), "error"); }
    renderSuggestBox(box, SUGGEST.cache.get(suggestKey(box)));
  },
  "sug-all": async (el) => {
    const { box, items } = boxOf(el);
    const todo = items.filter((s) => !s.queued);
    if (!todo.length) return;
    const n = await api("suggestion_download", todo);
    todo.forEach((s) => { s.queued = true; });
    toast(`${plural(n, "suggestion")} ajoutée${n > 1 ? "s" : ""} aux téléchargements, une par une`);
    renderSuggestBox(box, SUGGEST.cache.get(suggestKey(box)));
  },
  "sug-dismiss": (el) => {
    const { box, item } = boxOf(el);
    if (!item) return;
    item.gone = true;
    api("suggestion_dismiss", item.artist, item.title).catch(() => {});
    renderSuggestBox(box, SUGGEST.cache.get(suggestKey(box)));
  },
  "sug-more": (el) => {
    const { box } = boxOf(el);
    if (!box) return;
    const entry = SUGGEST.cache.get(suggestKey(box));
    fillSuggestBox(box, (entry?.page || 0) + 1);
  },
});
