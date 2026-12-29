"use strict";
// Audora (PC) — Barre de gauche : ordre et elements affiches, au choix dans les Reglages.
// Fichiers charges dans l'ordre par index.html, ils partagent les memes variables globales.

const NAV_ITEMS = {
  home: { icon: "home", label: "Accueil", fixed: true },  // toujours la : jamais de barre vide
  search: { icon: "search", label: "Rechercher" },
  downloads: { icon: "download", label: "Téléchargements", badge: "dl-badge" },
  friends: { icon: "users", label: "Amis", badge: "friends-badge" },
  phone: { icon: "phone", label: "Téléphone" },
  stats: { icon: "chart", label: "Statistiques" },
  library: { group: true, label: "Ma bibliothèque" },  // petit titre au-dessus des elements suivants
  songs: { icon: "note", label: "Titres" },
  artists: { icon: "mic", label: "Artistes" },
  albums: { icon: "disc", label: "Albums" },
  videos: { icon: "film", label: "Vidéos" },
};
const NAV_DEFAULT = ["home", "search", "downloads", "friends", "phone", "stats", "library", "songs", "artists", "albums", "videos"];

/** [{id, visible}] dans l'ordre choisi (elements inconnus retires, nouveaux ajoutes a la fin). */
function navLayout() {
  const saved = Array.isArray(S.config?.sidebar) ? S.config.sidebar : [];
  const layout = saved.filter((x) => x && NAV_ITEMS[x.id]).map((x) => ({ id: x.id, visible: NAV_ITEMS[x.id].fixed || x.visible !== false }));
  for (const id of NAV_DEFAULT) if (!layout.some((x) => x.id === id)) layout.push({ id, visible: true });
  return layout;
}

function renderNav() {
  const nav = $("#nav");
  if (!nav) return;
  const badges = {};  // on garde les pastilles (telechargements en cours, nouveautes des amis)
  for (const b of $$(".badge", nav)) badges[b.id] = { hidden: b.hidden, text: b.textContent, live: b.classList.contains("live") };
  nav.innerHTML = navLayout().filter((x) => x.visible).map(({ id }) => {
    const it = NAV_ITEMS[id];
    if (it.group) return `<div class="nav-group">${esc(it.label)}</div>`;
    const badge = it.badge ? `<span class="badge${badges[it.badge]?.live ? " live" : ""}" id="${it.badge}"${badges[it.badge]?.hidden === false ? "" : " hidden"}>${esc(badges[it.badge]?.text || "")}</span>` : "";
    return `<button class="nav-item${S.view?.name === id ? " active" : ""}" data-action="nav" data-view="${id}">${icon(it.icon)}${esc(it.label)}${badge}</button>`;
  }).join("");
}

async function saveNav(layout) {
  S.config.sidebar = layout;
  renderNav();
  refreshNavSetting();
  try { S.config = await api("set_config", "sidebar", layout); } catch (e) { toast(errMsg(e), "error"); }
}

// ---------- Reglages ----------

function navSettingHTML() {
  return `<div class="panel" id="nav-setting">
    <div class="settings-block-title">Barre de gauche</div>
    <div class="setting-value">Fais glisser les éléments pour changer leur ordre, décoche ceux que tu ne veux pas voir.</div>
    <div class="nav-setting-list" data-reorder="sidebar">${navLayout().map(({ id, visible }) => {
      const it = NAV_ITEMS[id];
      return `<div class="nav-setting-row${it.group ? " group" : ""}${visible ? "" : " off"}" data-reorder-item>
        ${gripHTML()}
        <span class="nav-setting-label">${it.group ? "" : icon(it.icon)}${esc(it.label)}${it.group ? ` <span class="muted">(titre de section)</span>` : ""}</span>
        <label class="check"><input type="checkbox" data-nav-toggle="${id}"${visible ? " checked" : ""}${it.fixed ? " disabled title=\"Toujours affiché\"" : ""}>Afficher</label>
      </div>`;
    }).join("")}</div>
    <button class="btn small" data-action="nav-reset" style="margin-top:10px">Rétablir l'ordre par défaut</button>
  </div>`;
}

function refreshNavSetting() {
  const box = $("#nav-setting");
  if (box) box.outerHTML = navSettingHTML();
}

document.addEventListener("reorder", (e) => {
  if (e.detail.kind !== "sidebar") return;
  saveNav(AudoraReorder.move(navLayout(), e.detail.from, e.detail.to));
});

document.addEventListener("change", (e) => {
  const id = e.target?.dataset?.navToggle;
  if (!id) return;
  saveNav(navLayout().map((x) => (x.id === id ? { ...x, visible: e.target.checked } : x)));
});

Object.assign(ACTIONS, {
  "nav-reset": () => saveNav(NAV_DEFAULT.map((id) => ({ id, visible: true }))),
});
