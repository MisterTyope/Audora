"use strict";
// Audora (PC) — Amis : s'envoyer des musiques, ecouter ensemble (voir core/social.py).
// Fichiers charges dans l'ordre par index.html, ils partagent les memes variables globales.

Object.assign(ICONS, {
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
  send: '<path d="M21 3 3 10.5l7 3 3 7z"/><path d="m10 13.5 4.5-4.5"/>',
  heart: '<path d="M12 20s-7.5-4.6-9-9.5C2 6.9 4.4 4 7.5 4c2 0 3.5 1.2 4.5 2.6C13 5.2 14.5 4 16.5 4 19.6 4 22 6.9 21 10.5 19.5 15.4 12 20 12 20z"/>',
  "thumb-down": '<path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H6.7a2 2 0 0 0-2 1.7l-1.4 9A2 2 0 0 0 5.3 15z"/><path d="M17 2h3v11h-3"/>',
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><rect x="2.5" y="14" width="5" height="7" rx="1.5"/><rect x="16.5" y="14" width="5" height="7" rx="1.5"/>',
});

const SOCIAL = { state: null, guest: null, guestKey: null, guestReady: false, guestPaused: false, guestRemote: false, hostTimer: null };

const ytThumb = (yt) => `https://i.ytimg.com/vi/${encodeURIComponent(yt)}/mqdefault.jpg`;
const inSession = () => !!SOCIAL.state?.session;
const isHost = () => !!SOCIAL.state?.session?.host;
const isGuest = () => !!SOCIAL.state?.session && !SOCIAL.state.session.host;
const confirmedFriends = () => (SOCIAL.state?.friends || []).filter((f) => f.confirmed);

async function loadSocial() {
  try { SOCIAL.state = await api("social_state"); } catch { return; }
  if (!isGuest()) leaveGuestMode();
  updateSocialBadge();
  renderSessionChip();
  if (S.view.name === "friends") refreshView();
}

function updateSocialBadge() {
  const st = SOCIAL.state || {};
  const count = (st.inbox || []).filter((i) => !i.status).length + (st.session_invites || []).length;
  const badge = $("#friends-badge");
  if (!badge) return;
  badge.hidden = !count && !inSession();
  badge.textContent = inSession() ? "●" : String(count);
  badge.classList.toggle("live", inSession());
}

// ---------- Vue « Amis » ----------

VIEWS.friends = () => {
  const st = SOCIAL.state;
  if (!st) return `<div class="page-head"><h1 class="page-title">Amis</h1></div><p class="muted">Chargement…</p>`;
  const friends = st.friends || [];
  let html = `<div class="page-head"><div><h1 class="page-title">Amis</h1>
    <div class="page-sub">Envoyez-vous des musiques et écoutez ensemble, chacun chez soi.</div></div></div>`;

  html += `<section class="section"><div class="panel setting">
      <div class="setting-text"><div class="setting-name">Ton nom pour tes amis</div>
        <div class="setting-value">C'est ce qu'ils voient quand tu leur envoies une musique.</div></div>
      <form class="actions" id="social-name-form"><input class="field small" id="social-name" maxlength="40" value="${esc(st.me?.name || "")}">
        <button class="btn small" type="submit">Enregistrer</button></form></div></section>`;

  html += `<section class="section"><h2 class="section-title">${icon("headphones")}Écouter ensemble</h2>${sessionPanelHTML()}</section>`;

  const inbox = st.inbox || [];
  html += `<section class="section"><h2 class="section-title">Reçus</h2>${inbox.length
    ? `<div class="share-list">${inbox.map(inboxRowHTML).join("")}</div>`
    : `<p class="muted">Quand un ami t'envoie une musique, elle arrive ici : écoute un extrait, télécharge-la, dis-lui si tu aimes.</p>`}</section>`;

  const recaps = st.recaps || [];
  if (recaps.length) {
    html += `<section class="section"><h2 class="section-title">${icon("sparkle")}Récaps reçus</h2><div class="share-list">${recaps.map((r) => `
      <div class="panel share-row recap-row"><div class="recap-badge">${r.year}</div>
        <div style="min-width:0"><div class="row-title">Le récap ${r.year} de ${esc(r.from_name)}</div>
          <div class="row-sub">Reçu le ${new Date(r.received * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}</div></div>
        <button class="btn primary small" data-action="open-friend-recap" data-mid="${esc(r.mid)}">${icon("play")}Voir</button></div>`).join("")}</div></section>`;
  }

  const sent = st.sent || [];
  if (sent.length) html += `<section class="section"><h2 class="section-title">Envoyés</h2><div class="share-list">${sent.slice(0, 50).map(sentRowHTML).join("")}</div></section>`;

  html += `<section class="section"><h2 class="section-title">Mes amis</h2>
    ${friends.length ? `<div class="friend-list">${friends.map((f) => `<div class="panel friend-row">
        <div class="friend-avatar">${esc((f.name || "?").charAt(0).toUpperCase())}</div>
        <div style="min-width:0"><div class="row-title">${esc(f.name || "Invitation envoyée")}</div>
          <div class="row-sub">${f.confirmed ? "Ami" : `En attente : code <strong>${esc(f.code || "")}</strong> (encore ${Math.max(1, Math.ceil(((f.expires || 0) - Date.now() / 1000) / 60))} min)`}</div></div>
        <button class="icon-btn" data-action="friend-remove" data-id="${esc(f.id)}" title="Retirer">${icon("close")}</button></div>`).join("")}</div>`
      : `<p class="muted">Pas encore d'amis sur Audora : invite-les avec un code.</p>`}
    <div class="actions" style="margin-top:12px"><button class="btn primary" data-action="friend-invite">${icon("plus")}Inviter un ami</button>
      <button class="btn" data-action="friend-join">J'ai un code</button></div></section>`;
  html += relayUsageHTML(st.relay);
  return html;
};

/** Compteur du relais ntfy.sh : 250 messages par jour et par connexion internet. */
function relayUsageHTML(r) {
  if (!r) return "";
  const near = r.limited || r.count >= r.limit * 0.8;
  return `<section class="section"><div class="panel relay-usage${near ? " near" : ""}">
    <div class="setting-name">${r.limited ? "Limite du jour atteinte" : `Messages envoyés aujourd'hui : ${r.count} / ${r.limit}`}</div>
    <div class="setting-value">${r.limited ? "Le relais gratuit qui transporte vos messages (ntfy.sh) n'en accepte plus aujourd'hui. Ça repart demain."
      : "Chaque partage, réaction ou changement pendant une écoute ensemble compte. La limite est partagée par tous les appareils de ta connexion internet (PC et téléphone sur la même box)."}</div>
    <div class="relay-bar"><span style="width:${Math.min(100, Math.round((r.limited ? r.limit : r.count) / r.limit * 100))}%"></span></div></div></section>`;
}

MOUNTS.friends = () => {
  $("#social-name-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { SOCIAL.state = await api("social_set_name", $("#social-name").value); toast("Nom enregistré"); } catch (err) { toast(errMsg(err), "error"); }
  });
};

function sessionPanelHTML() {
  const st = SOCIAL.state;
  const s = st.session;
  if (s && s.host) {
    const members = s.members.length ? `Avec ${s.members.map(esc).join(", ")}` : "En attente de tes amis…";
    return `<div class="panel session-panel live"><div><div class="setting-name">Tu animes une séance</div>
        <div class="setting-value">${members}. Lance la musique que tu veux : tes amis l'entendent en même temps que toi.</div>
        ${emojiBarHTML()}</div>
      <div class="actions"><button class="btn small" data-action="session-invite-more">Inviter d'autres amis</button>
        <button class="btn small danger" data-action="session-leave">Terminer</button></div></div>`;
  }
  if (s) {
    const t = s.state?.track;
    return `<div class="panel session-panel live"><div><div class="setting-name">Séance de ${esc(s.host_name || "ton ami")}</div>
        <div class="setting-value">${t ? `En ce moment : <strong>${esc(t.title)}</strong>${t.artist ? ` — ${esc(t.artist)}` : ""}` : `En attente de la musique…`}
          · C'est ${esc(s.host_name || "ton ami")} qui choisit.</div>${emojiBarHTML()}</div>
      <div class="actions">${t && SOCIAL.guestRemote && t.yt ? `<button class="btn small" data-action="session-download">${icon("download")}Télécharger ce titre</button>` : ""}
        <button class="btn small" data-action="session-leave">Quitter</button></div></div>`;
  }
  const invites = st.session_invites || [];
  let html = invites.map((i) => `<div class="panel session-panel invite"><div><div class="setting-name">${esc(i.name || "Un ami")} t'invite à écouter ensemble</div>
      <div class="setting-value">Vous entendrez la même musique au même moment.</div></div>
      <div class="actions"><button class="btn small primary" data-action="session-join" data-sid="${esc(i.sid)}">Rejoindre</button></div></div>`).join("");
  html += confirmedFriends().length
    ? `<button class="btn" data-action="session-start">${icon("headphones")}Lancer une séance d'écoute</button>`
    : `<p class="muted">Ajoute d'abord un ami pour écouter ensemble.</p>`;
  return html;
}

const emojiBarHTML = () => `<div class="emoji-bar">${(SOCIAL.state?.emojis || []).map((e) =>
  `<button data-action="session-emoji" data-emoji="${e}" title="Envoyer ${e}">${e}</button>`).join("")}</div>`;

function inboxRowHTML(i) {
  const t = i.track;
  const local = t.yt && S.tracks.find((x) => x.source_id === t.yt);
  const previewing = previewState.id === t.yt;
  const status = { like: "Tu as aimé ❤️", dislike: "Pas pour toi", downloaded: "Téléchargé" }[i.status] || "";
  return `<div class="panel share-row">
    ${t.yt ? `<button class="yt-thumb" data-action="share-preview" data-mid="${esc(i.mid)}" title="${previewing ? "Arrêter" : "Écouter un extrait"}">
      <img src="${ytThumb(t.yt)}" alt="" loading="lazy"><span class="preview-badge">${previewing && previewState.loading ? '<span class="spinner"></span>' : icon(previewing ? "pause" : "play")}</span></button>`
      : `<div class="yt-thumb">${coverHTML({ title: t.title, artist: t.artist })}</div>`}
    <div style="min-width:0"><div class="row-title">${esc(t.title)}</div><div class="row-sub">${esc(t.artist)}</div>
      <div class="share-meta">De <strong>${esc(i.from_name)}</strong>${i.note ? ` : « ${esc(i.note)} »` : ""}${status ? ` · ${status}` : ""}</div></div>
    <div class="actions">
      ${local ? `<button class="btn small" data-action="share-play-local" data-id="${local.id}">${icon("play")}Dans ta bibliothèque</button>`
        : t.yt ? `<button class="btn small primary" data-action="share-download" data-mid="${esc(i.mid)}">${icon("download")}Télécharger</button>`
        : `<button class="btn small" data-action="share-search" data-mid="${esc(i.mid)}">${icon("search")}Chercher</button>`}
      <button class="icon-btn${i.status === "like" ? " on" : ""}" data-action="share-react" data-mid="${esc(i.mid)}" data-value="like" title="J'aime">${icon("heart")}</button>
      <button class="icon-btn${i.status === "dislike" ? " on" : ""}" data-action="share-react" data-mid="${esc(i.mid)}" data-value="dislike" title="Pas pour moi">${icon("thumb-down")}</button>
      <button class="icon-btn" data-action="share-dismiss" data-mid="${esc(i.mid)}" title="Retirer de la liste">${icon("close")}</button>
    </div></div>`;
}

function sentRowHTML(s) {
  const names = Object.fromEntries((SOCIAL.state.friends || []).map((f) => [f.id, f.name || "?"]));
  const word = { like: "❤️", dislike: "👎", downloaded: "⬇️" };
  const who = s.fids.map((fid) => `${esc(names[fid] || "?")}${s.reactions[fid] ? ` ${word[s.reactions[fid]]}` : ""}`).join(", ");
  return `<div class="panel share-row sent">
    <div class="yt-thumb">${s.track.yt ? `<img src="${ytThumb(s.track.yt)}" alt="" loading="lazy">` : coverHTML({ title: s.track.title, artist: s.track.artist })}</div>
    <div style="min-width:0"><div class="row-title">${esc(s.track.title)}</div><div class="row-sub">${esc(s.track.artist)}</div>
      <div class="share-meta">Envoyé à ${who}</div></div></div>`;
}

// ---------- Fenetres ----------

function pickFriends(title, okLabel, { note = false } = {}) {
  const friends = confirmedFriends();
  if (!friends.length) { toast("Ajoute d'abord un ami (onglet Amis)"); return Promise.resolve(null); }
  return new Promise((resolve) => {
    let done = false;
    const { form } = openModal(`<h2>${esc(title)}</h2>
      <div class="friend-picks">${friends.map((f) => `<label class="check"><input type="checkbox" name="fid" value="${esc(f.id)}"${friends.length === 1 ? " checked" : ""}>${esc(f.name)}</label>`).join("")}</div>
      ${note ? `<label class="lbl" for="share-note">Un petit mot (facultatif)</label><input class="field" id="share-note" maxlength="280" placeholder="Écoute ça !">` : ""}
      <div class="actions"><button type="button" class="btn" data-close>Annuler</button><button type="submit" class="btn primary">${esc(okLabel)}</button></div>`, {
      onSubmit: (f) => {
        const fids = $$("input[name=fid]:checked", f).map((x) => x.value);
        if (!fids.length) { toast("Choisis au moins un ami"); return true; }
        done = true;
        resolve({ fids, note: note ? $("#share-note", f).value : "" });
      },
    });
    new MutationObserver((_, obs) => { if (!form.isConnected) { obs.disconnect(); if (!done) resolve(null); } })
      .observe($("#modal-root"), { childList: true });
  });
}

async function shareTrack(trackId) {
  const t = S.byId.get(trackId);
  const pick = await pickFriends(`Envoyer « ${t?.title || ""} »`, "Envoyer", { note: true });
  if (!pick) return;
  try {
    await api("social_share", pick.fids, trackId, null, pick.note);
    toast(pick.fids.length > 1 ? "Envoyé à tes amis" : "Envoyé");
    loadSocial();
  } catch (e) { toast(errMsg(e), "error"); }
}

async function showInviteCode() {
  let code;
  try { code = await api("social_create_invite"); } catch (e) { toast(errMsg(e), "error"); return; }
  loadSocial();
  openModal(`<h2>Inviter un ami</h2>
    <p>Donne-lui ce code (par message, à voix haute…). Dans son Audora, sur PC ou téléphone : <strong>Amis › J'ai un code</strong>.</p>
    <div class="invite-code">${esc(code)}</div>
    <p class="muted">Valable 15 minutes, pour une seule personne : sans réponse d'ici là, l'invitation s'annule.</p>
    <div class="actions"><button type="button" class="btn" id="copy-code">Copier</button><button type="submit" class="btn primary">OK</button></div>`);
  $("#copy-code")?.addEventListener("click", () => {
    navigator.clipboard.writeText(`Rejoins-moi sur Audora ! Dans Amis › J'ai un code : ${code}`)
      .then(() => toast("Copié : colle-le dans un message")).catch(() => toast("Copie impossible : recopie le code", "error"));
  });
}

async function joinWithCode() {
  const code = await promptText("J'ai un code", "Code reçu de ton ami (ex. ABCDE-FGH23)", "", "Valider");
  if (!code) return;
  try {
    const name = await api("social_join", code);
    toast(`Vous êtes amis avec ${name} !`);
    loadSocial();
  } catch (e) { toast(errMsg(e), "error"); }
}

// ---------- Seance : l'hote ----------

function hostBroadcast() {
  if (!isHost()) return;
  clearTimeout(SOCIAL.hostTimer);
  SOCIAL.hostTimer = setTimeout(() => {
    const t = currentTrack();
    api("social_host_update", {
      track: t && !t.remote ? { yt: t.source_id || "", title: t.title, artist: t.artist, duration: t.duration } : null,
      pos: media.currentTime || 0, playing: !media.paused && !!media.getAttribute("src"),
    }).catch(() => {});
  }, 300);
}
for (const ev of ["play", "pause", "seeked", "loadedmetadata"]) media.addEventListener(ev, hostBroadcast);

// Le relais gratuit accepte 250 messages par jour et par connexion : pendant une seance, l'hote ne
// peut pas enchainer lecture/pause (3 s d'attente) ni avancer/reculer a tout bout de champ (30 s).
const HOST_COOLDOWN = { toggle: 3000, seek: 30000 };
const hostLast = { toggle: 0, seek: 0 };

/** Vrai si l'action est permise maintenant (toujours, hors seance). */
function hostAllowed(kind) {
  if (!isHost()) return true;
  const wait = hostLast[kind] + HOST_COOLDOWN[kind] - Date.now();
  if (wait > 0) {
    toast(kind === "seek" ? `Pendant une séance, tu pourras te déplacer dans le morceau dans ${Math.ceil(wait / 1000)} s`
      : "Patiente un instant avant de relancer ou mettre en pause");
    return false;
  }
  hostLast[kind] = Date.now();
  if (kind === "seek") lockSeekBar();
  if (kind === "toggle") lockButton($("#btn-play"), HOST_COOLDOWN.toggle);
  return true;
}

function lockButton(el, ms) {
  if (!el) return;
  el.disabled = true;
  setTimeout(() => { el.disabled = false; }, ms);
}

function lockSeekBar() {
  const seek = $("#seek");
  seek.disabled = true;
  seek.title = "Pendant une séance : une fois toutes les 30 secondes";
  setTimeout(() => { seek.disabled = false; seek.title = ""; }, HOST_COOLDOWN.seek);
}

// ---------- Seance : les invites ----------

function guestBlocked(silent = false) {
  if (!isGuest()) return false;
  if (!silent) toast(`C'est ${SOCIAL.state.session.host_name || "l'hôte"} qui choisit la musique`);
  return true;
}

function guestExpected() {
  const st = SOCIAL.guest;
  return st.pos + (st.playing ? Math.max(0, Date.now() / 1000 - st.at) : 0);
}

function syncGuest() {
  const st = SOCIAL.guest;
  if (!isGuest() || !st || !st.track || !SOCIAL.guestReady) return;
  const want = guestExpected();
  if (!st.playing) {
    media.pause();
    if (Math.abs(media.currentTime - want) > 1) media.currentTime = want;
    return;
  }
  if (SOCIAL.guestPaused) return;
  if (Math.abs(media.currentTime - want) > 1.5) media.currentTime = want;
  if (media.paused) media.play().catch(() => {});
}
setInterval(syncGuest, 5000);  // petits ecarts corriges en continu

async function onGuestState(st) {
  if (!isGuest()) await loadSocial();
  if (!isGuest()) return;
  SOCIAL.guest = st;
  if (SOCIAL.state.session) SOCIAL.state.session.state = st;
  if (!st.track) { media.pause(); return; }
  const key = st.track.yt || `${st.track.artist}|${st.track.title}`;
  if (key !== SOCIAL.guestKey) {
    SOCIAL.guestKey = key;
    SOCIAL.guestReady = false;
    try { await loadGuestTrack(st.track); } catch (e) { toast(`Titre de la séance illisible : ${errMsg(e)}`, "error"); return; }
    if (S.view.name === "friends") refreshView();
    renderSessionChip();
  }
  syncGuest();
}

async function loadGuestTrack(track) {
  if (previewState.id) stopPreview();
  // Deja dans la bibliotheque : on joue notre fichier (meilleur son, pas besoin d'internet).
  const local = track.yt && S.tracks.find((t) => t.source_id === track.yt && t.kind === "audio");
  if (local) {
    SOCIAL.guestRemote = false;
    S.queue = [local.id];
  } else {
    let yt = track.yt;
    if (!yt) {  // titre sans lien YouTube chez l'hote : on cherche le meme
      const found = await api("search", `${track.artist} ${track.title}`);
      yt = (found.results || found || [])[0]?.id;
      if (!yt) throw new Error("introuvable sur YouTube");
    }
    await api("preview_stream", yt);
    const id = `yt:${yt}`;
    S.byId.set(id, { id, remote: true, yt, src: `/preview/${encodeURIComponent(yt)}`, thumb: ytThumb(yt), cover: true,
      title: track.title, artist: track.artist, duration: track.duration, kind: "audio", added_at: 0 });
    SOCIAL.guestRemote = true;
    S.queue = [id];
  }
  S.qi = 0;
  media.addEventListener("loadedmetadata", () => { SOCIAL.guestReady = true; syncGuest(); }, { once: true });
  loadCurrent(false);
}

function leaveGuestMode() {
  if (!SOCIAL.guestKey) return;
  const cur = currentTrack();
  Object.assign(SOCIAL, { guest: null, guestKey: null, guestReady: false, guestPaused: false });
  if (cur?.remote) {
    stopPlayback();
    S.byId.delete(cur.id);
    S.queue = [];
    S.qi = -1;
    updateNowPlaying();
  }
}

function guestTogglePlay() {
  SOCIAL.guestPaused = !SOCIAL.guestPaused;
  if (SOCIAL.guestPaused) media.pause(); else syncGuest();
}

// ---------- Petit rappel de la seance + reactions ----------

function renderSessionChip() {
  let chip = $("#session-chip");
  if (!chip) {
    chip = document.createElement("div");
    chip.id = "session-chip";
    chip.className = "session-chip";
    document.body.appendChild(chip);
  }
  const s = SOCIAL.state?.session;
  chip.hidden = !s;
  if (!s) return;
  const label = s.host ? (s.members.length ? `Séance avec ${s.members.join(", ")}` : "Séance : en attente de tes amis")
    : `Séance de ${s.host_name || "ton ami"}`;
  chip.innerHTML = `<button class="session-chip-label" data-action="nav" data-view="friends">${icon("headphones")}${esc(label)}</button>${emojiBarHTML()}`;
}

function showEmoji(e) {
  const el = document.createElement("div");
  el.className = "emoji-pop";
  el.innerHTML = `<span>${esc(e.value)}</span><small>${esc(e.me ? "Toi" : e.name)}</small>`;
  el.style.right = `${24 + Math.random() * 80}px`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function onSessionEnded(e) {
  leaveGuestMode();
  toast(`${e.name || "L'hôte"} a terminé la séance`);
  loadSocial();
}

// ---------- Actions ----------

Object.assign(ACTIONS, {
  "friend-invite": () => showInviteCode(),
  "friend-join": () => joinWithCode(),
  "friend-remove": async (el) => {
    const f = (SOCIAL.state.friends || []).find((x) => x.id === el.dataset.id);
    if (!(await confirmModal("Retirer cet ami ?", `${f?.name || "Cet ami"} ne pourra plus t'envoyer de musique, ni t'inviter à écouter.`, "Retirer", true))) return;
    await api("social_remove_friend", el.dataset.id);
    loadSocial();
  },
  "share-preview": (el) => {
    const i = SOCIAL.state.inbox.find((x) => x.mid === el.dataset.mid);
    if (!i) return;
    if (previewState.id === i.track.yt) stopPreview();
    else startPreview(i.track.yt, { id: i.track.yt, duration: i.track.duration });
  },
  "share-download": async (el) => {
    const i = SOCIAL.state.inbox.find((x) => x.mid === el.dataset.mid);
    if (!i) return;
    try {
      await api("download", { url: `https://www.youtube.com/watch?v=${i.track.yt}`, format: S.config.format || "mp3",
        quality: S.config.quality || "best", title: `${i.track.artist} - ${i.track.title}`, thumb: ytThumb(i.track.yt) });
      toast(`« ${i.track.title} » ajouté aux téléchargements`);
      await api("social_react", i.mid, "downloaded");
    } catch (e) { toast(errMsg(e), "error"); }
    loadSocial();
  },
  "share-search": (el) => {
    const i = SOCIAL.state.inbox.find((x) => x.mid === el.dataset.mid);
    if (!i) return;
    $("#search-input").value = `${i.track.artist} ${i.track.title}`;
    $("#searchbar").requestSubmit();
  },
  "share-play-local": (el) => playList([+el.dataset.id], 0),
  "share-react": async (el) => {
    try { await api("social_react", el.dataset.mid, el.dataset.value); } catch (e) { toast(errMsg(e), "error"); }
    loadSocial();
  },
  "share-dismiss": async (el) => { await api("social_dismiss", el.dataset.mid); loadSocial(); },
  "session-start": async () => {
    const pick = await pickFriends("Écouter ensemble", "Inviter");
    if (!pick) return;
    try {
      SOCIAL.state = await api("social_start_session", pick.fids);
      toast("Invitations envoyées : lance la musique que tu veux");
      renderSessionChip();
      refreshView();
      hostBroadcast();
    } catch (e) { toast(errMsg(e), "error"); }
  },
  "session-invite-more": async () => {
    const pick = await pickFriends("Inviter d'autres amis", "Inviter");
    if (!pick) return;
    try { await api("social_invite_more", pick.fids); toast("Invitations envoyées"); } catch (e) { toast(errMsg(e), "error"); }
  },
  "session-join": async (el) => {
    try {
      SOCIAL.state = await api("social_join_session", el.dataset.sid);
      toast("Tu as rejoint la séance");
      renderSessionChip();
      refreshView();
    } catch (e) { toast(errMsg(e), "error"); }
  },
  "session-leave": async () => {
    const host = isHost();
    try { SOCIAL.state = await api("social_leave_session"); } catch (e) { toast(errMsg(e), "error"); }
    leaveGuestMode();
    toast(host ? "Séance terminée" : "Tu as quitté la séance");
    loadSocial();
  },
  "session-emoji": (el) => api("social_emoji", el.dataset.emoji).catch(() => {}),
  "session-download": async () => {
    const t = SOCIAL.guest?.track;
    if (!t?.yt) return;
    try {
      await api("download", { url: `https://www.youtube.com/watch?v=${t.yt}`, format: S.config.format || "mp3",
        quality: S.config.quality || "best", title: `${t.artist} - ${t.title}`, thumb: ytThumb(t.yt) });
      toast(`« ${t.title} » ajouté aux téléchargements`);
    } catch (e) { toast(errMsg(e), "error"); }
  },
});
