"use strict";
// Audora (PC) — Minuterie de sommeil : la musique s'arrête après un délai, ou à la fin du titre en cours
// (même choix que sur le téléphone). Fichiers chargés dans l'ordre par index.html, variables globales partagées.

Object.assign(ICONS, { moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>' });

const SLEEP = { until: 0, endOfTrack: false };
const SLEEP_CHOICES = [[15, "Dans 15 min"], [30, "Dans 30 min"], [45, "Dans 45 min"], [60, "Dans 1 h"], [90, "Dans 1 h 30"], [-1, "À la fin du titre"]];

function sleepText() {
  if (SLEEP.endOfTrack) return "à la fin du titre";
  if (!SLEEP.until) return "";
  const minutes = Math.max(1, Math.ceil((SLEEP.until - Date.now()) / 60000));
  return minutes >= 60 ? `dans ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}` : `dans ${minutes} min`;
}

function renderSleepButton() {
  const btn = $("#btn-sleep");
  if (!btn) return;
  const text = sleepText();
  btn.classList.toggle("on", !!text);
  btn.title = text ? `Minuterie : arrêt ${text}` : "Minuterie de sommeil";
}

function setSleep(value) {
  SLEEP.until = value > 0 ? Date.now() + value * 60000 : 0;
  SLEEP.endOfTrack = value === -1;
  renderSleepButton();
  toast(value === 0 ? "Minuterie annulée" : `La musique s'arrêtera ${sleepText()}`);
}

/** Délai écoulé (ou titre terminé) : on arrête la musique en douceur. */
function sleepNow() {
  SLEEP.until = 0;
  SLEEP.endOfTrack = false;
  renderSleepButton();
  if (!media.paused) {
    const volume = media.volume;
    let step = 0;
    const fadeOut = setInterval(() => {
      step++;
      media.volume = Math.max(0, volume * (1 - step / 20));
      if (step >= 20) {
        clearInterval(fadeOut);
        media.pause();
        media.volume = volume;
      }
    }, 150);
  }
  toast("Minuterie : bonne nuit !");
}

setInterval(() => {
  if (SLEEP.until && Date.now() >= SLEEP.until) sleepNow();
  else if (SLEEP.until) renderSleepButton();
}, 1000);

Object.assign(ACTIONS, {
  "sleep-menu": (el) => {
    const menu = $("#menu");
    const active = !!sleepText();
    menu.innerHTML = `<div class="menu-title">${icon("moon")}Minuterie de sommeil${active ? ` · arrêt ${esc(sleepText())}` : ""}</div>`
      + SLEEP_CHOICES.map(([v, label]) => `<button role="menuitem" data-action="sleep-set" data-value="${v}">${label}</button>`).join("")
      + (active ? `<hr><button role="menuitem" class="danger" data-action="sleep-set" data-value="0">${icon("close")}Annuler la minuterie</button>` : "");
    menu.hidden = false;
    const rect = el.getBoundingClientRect(), box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`;
    menu.style.top = `${Math.max(8, rect.top - box.height - 8)}px`;
    menu.querySelector("button")?.focus();
  },
  "sleep-set": (el) => { closeMenu(); setSleep(+el.dataset.value); },
});
