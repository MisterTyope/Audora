"use strict";
// Audora (PC) — « Voir le clip » : la vidéo YouTube du titre en cours, en streaming (rien n'est téléchargé).
// Le clip remplace le MP3 pour ce titre ; à sa fin, on passe au titre suivant. Fermé avant la fin :
// le MP3 reprend où il en était. Fichiers chargés dans l'ordre par index.html, variables globales partagées.

Object.assign(ICONS, { clip: '<path d="M15 10.5 21 7v10l-6-3.5"/><rect x="3" y="6" width="12" height="12" rx="2"/>' });

const CLIP = { trackId: null, videoId: null, resumeAt: 0, ended: false };
const YT_ORIGINS = ["https://www.youtube-nocookie.com", "https://www.youtube.com"];
const videoIdOf = (t) => (t && !t.remote && t.kind !== "video" && /^[\w-]{11}$/.test(t.source_id || "") ? t.source_id : null);
const clipOpen = () => CLIP.trackId != null;

/** Bouton 🎥 de la barre de lecture : seulement pour un titre venu de YouTube, hors séance d'écoute. */
function updateClipButton() {
  const btn = $("#btn-clip");
  if (!btn) return;
  btn.hidden = !videoIdOf(currentTrack()) || !!SOCIAL.state?.session;
  btn.classList.toggle("on", clipOpen());
  if (clipOpen() && currentTrack()?.id !== CLIP.trackId) closeClip({ resume: false });  // autre titre : le clip s'en va
}

function openClip() {
  const t = currentTrack(), id = videoIdOf(t);
  if (!id) return;
  if (clipOpen()) { closeClip(); return; }
  Object.assign(CLIP, { trackId: t.id, videoId: id, resumeAt: media.currentTime || 0, ended: false });
  if (previewState.id) stopPreview();
  media.pause();
  let root = $("#clip");
  if (!root) {
    root = document.createElement("div");
    root.id = "clip";
    root.className = "clip";
    document.body.appendChild(root);
  }
  const src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&enablejsapi=1&rel=0&playsinline=1&origin=${encodeURIComponent(location.origin)}`;
  root.innerHTML = `<div class="clip-frame">
      <div class="clip-head"><div style="min-width:0"><div class="clip-title">${esc(t.title)}</div><div class="clip-artist">${esc(t.artist)}</div></div>
        <button class="icon-btn" data-action="close-clip" aria-label="Fermer le clip" title="Fermer (Échap) : la musique reprend">${icon("close")}</button></div>
      <div class="clip-video"><iframe id="clip-iframe" src="${src}" title="Clip YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>
      <div class="clip-hint">À la fin du clip, Audora passe au titre suivant.</div>
    </div>`;
  root.hidden = false;
  $("#clip-iframe").addEventListener("load", listenToClip);
  updateClipButton();
}

/** Le lecteur YouTube ne prévient de la fin du clip que si on s'abonne à ses messages. */
function listenToClip() {
  const frame = $("#clip-iframe");
  if (!frame) return;
  let tries = 0;
  const send = (msg) => frame.contentWindow?.postMessage(JSON.stringify(msg), "*");
  const hello = setInterval(() => {
    if (!clipOpen() || ++tries > 20) { clearInterval(hello); return; }
    send({ event: "listening", id: "audora-clip", channel: "widget" });
    send({ event: "command", func: "addEventListener", args: ["onStateChange"], id: "audora-clip", channel: "widget" });
    send({ event: "command", func: "setVolume", args: [Math.round((media.muted ? 0 : media.volume) * 100)], id: "audora-clip", channel: "widget" });
  }, 500);
}

window.addEventListener("message", (e) => {
  if (!clipOpen() || !YT_ORIGINS.includes(e.origin)) return;
  let data;
  try { data = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
  const state = data?.event === "onStateChange" ? data.info : data?.event === "infoDelivery" ? data.info?.playerState : undefined;
  if (state === 0 && !CLIP.ended) {  // clip termine (jamais si la boucle est activee dans le lecteur YouTube)
    CLIP.ended = true;
    closeClip({ resume: false });
    next(true);
  } else if (data?.event === "onError") {
    showClipError(data.info);
  }
});

/** Clip refusé hors de YouTube (souvent les clips officiels des maisons de disques), ou supprimé. */
function showClipError(code) {
  const box = $("#clip .clip-video");
  if (!box) return;
  const why = code === 101 || code === 150 ? "son propriétaire ne l'autorise que sur YouTube"
    : code === 100 ? "la vidéo n'existe plus ou est privée" : "YouTube ne peut pas le lire pour le moment";
  box.innerHTML = `<div class="clip-error"><p>Ce clip ne peut pas être lu dans Audora : ${why}.</p>
    <div class="actions"><button class="btn primary" data-action="clip-youtube">Ouvrir sur YouTube</button>
      <button class="btn" data-action="close-clip">Reprendre la musique</button></div></div>`;
}

function closeClip({ resume = true } = {}) {
  if (!clipOpen()) return;
  const trackId = CLIP.trackId, resumeAt = CLIP.resumeAt;
  CLIP.trackId = CLIP.videoId = null;
  const root = $("#clip");
  if (root) { root.hidden = true; root.innerHTML = ""; }  // l'iframe disparait : le clip s'arrete
  if (resume && currentTrack()?.id === trackId) {
    media.currentTime = resumeAt;
    media.play().catch(() => {});
  }
  updateClipButton();
}

// La musique repart (bouton lecture, touche multimedia...) : le clip laisse la place.
media.addEventListener("play", () => { if (clipOpen()) closeClip({ resume: false }); });

Object.assign(ACTIONS, {
  "open-clip": () => openClip(),
  "close-clip": () => closeClip(),
  "clip-youtube": () => { const id = CLIP.videoId; closeClip(); if (id) api("open_youtube", id); },
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && clipOpen()) { e.preventDefault(); closeClip(); }
}, true);
