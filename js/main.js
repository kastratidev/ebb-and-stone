import { LEVELS } from "./levels.js";
import { PAR } from "./par.js";
import { parseLevel, step, waterAt, DIRS, ROCK, isFlooded } from "./logic.js";
import { Renderer } from "./render.js";
import { Sound } from "./audio.js";

const $ = (id) => document.getElementById(id);
const renderer = new Renderer($("stage"));
const sound = new Sound();

const SAVE_KEY = "tidestep.progress.v1";
let progress = { unlocked: 1, best: {} };
try {
  progress = Object.assign(progress, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}"));
} catch (e) {}
function save() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(progress));
  } catch (e) {}
}

let levelIndex = 0;
let state = null;
let history = [];
let screen = "title";
let hintTimer = null;
let bannerTimer = null;

function show(id, on) {
  $(id).classList.toggle("hidden", !on);
}

function setScreen(name) {
  screen = name;
  show("title", name === "title");
  show("select", name === "select");
  show("win", name === "win");
  show("end", name === "end");
  show("hud", name === "play" || name === "win");
  if (name === "select") buildSelect();
}

function buildSelect() {
  const grid = $("level-grid");
  grid.innerHTML = "";
  LEVELS.forEach((lv, i) => {
    const b = document.createElement("button");
    const locked = i + 1 > progress.unlocked;
    b.className = "level-btn" + (locked ? " locked" : "");
    const best = progress.best[i];
    b.innerHTML =
      `<div class="c">${lv.chapter}</div><div><span class="n">${i + 1}</span> ${lv.name}</div>` +
      `<div class="best">${best ? (best <= PAR[i] ? "★ " : "") + "best " + best + " / par " + PAR[i] : locked ? "locked" : "par " + PAR[i]}</div>`;
    b.addEventListener("click", () => {
      if (locked) return;
      sound.start();
      sound.click();
      startLevel(i);
    });
    grid.appendChild(b);
  });
}

function startLevel(i) {
  levelIndex = i;
  state = parseLevel(LEVELS[i]);
  history = [];
  renderer.load(state);
  setScreen("play");
  $("hud-chapter").textContent = `${LEVELS[i].chapter} · ${i + 1}/${LEVELS.length}`;
  $("hud-name").textContent = LEVELS[i].name;
  $("hud-par").textContent = PAR[i];
  hideBanner();
  showHint(LEVELS[i].hint);
  updateHud();
  sound.tide(waterAt(state));
}

function showHint(text) {
  const h = $("hint");
  h.textContent = text;
  h.style.opacity = "1";
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => (h.style.opacity = "0.55"), 9000);
}

function banner(html, ms = 0) {
  const b = $("banner");
  b.innerHTML = html;
  show("banner", true);
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = setTimeout(hideBanner, ms);
}
function hideBanner() {
  show("banner", false);
}

function updateHud() {
  $("hud-moves").textContent = state.moves;
  const dial = $("dial");
  dial.innerHTML = "";
  const tide = state.tide;
  const n = tide.length;
  const cur = state.phase % n;
  const maxL = Math.max(3, ...tide);
  for (let k = 0; k < n; k++) {
    const bar = document.createElement("div");
    bar.className = "dial-bar" + (k === cur ? " now" : k === (cur + 1) % n ? " next" : "");
    bar.style.height = 8 + (tide[k] / maxL) * 36 + "px";
    bar.title = `water level ${tide[k]}`;
    dial.appendChild(bar);
  }
  const now = waterAt(state), next = waterAt(state, state.phase + 1);
  const arrow = next > now ? "rising" : next < now ? "falling" : "steady";
  $("dial-text").textContent = `water ${now}, next ${next} (${arrow})`;
  $("btn-mute").textContent = sound.muted ? "Sound off" : "Sound on";
}

function doAction(action) {
  if (screen !== "play" || !state) return;
  sound.start();
  if (state.status !== "play") {
    if (state.status === "drowned") banner("Swept away by the tide.<br><b>Z</b> to undo, <b>R</b> to restart.", 0);
    return;
  }
  if (renderer.busy()) renderer.finishAnims();
  const r = step(state, action);
  if (!r.ok) {
    const e = r.events[0];
    if (e && e.reason === "water") banner("Too deep. Wait for the tide.", 1100);
    else if (e && e.reason === "stone") banner("The stone will not move that way.", 1100);
    sound.bump();
    return;
  }
  history.push(state);
  const prev = state;
  state = r.state;
  renderer.apply(prev, state, r.events);
  playSounds(r.events);
  updateHud();
  if (state.status === "drowned") {
    setTimeout(() => {
      if (state.status === "drowned") banner("Swept away by the tide.<br><b>Z</b> to undo, <b>R</b> to restart.");
    }, 650);
  } else if (state.status === "won") {
    onWin();
  } else {
    hideBanner();
  }
}

function playSounds(events) {
  const L = waterAt(state);
  for (const e of events) {
    if (e.type === "move") sound.step(L);
    if (e.type === "wait") sound.wait(L);
    if (e.type === "push") sound.push();
    if (e.type === "sink") sound.sink();
    if (e.type === "erode") sound.erode();
    if (e.type === "drown") sound.drown();
    if (e.type === "win") sound.win();
    if (e.type === "tide") sound.tide(e.to);
  }
}

function onWin() {
  const i = levelIndex;
  const moves = state.moves;
  const best = progress.best[i];
  if (!best || moves < best) progress.best[i] = moves;
  progress.unlocked = Math.max(progress.unlocked, Math.min(LEVELS.length, i + 2));
  save();
  const star = moves <= PAR[i];
  setTimeout(() => {
    if (screen !== "play" || state.status !== "won") return;
    $("win-text").innerHTML = `${moves} moves · par ${PAR[i]}`;
    $("win-stars").textContent = star ? "★" : "☆";
    $("win-stars").title = star ? "You matched the shortest solution." : "Par is the shortest possible solution.";
    if (!star) $("win-text").innerHTML += `<br><span class="small">Par is the shortest solution. Can you find it?</span>`;
    setScreen("win");
  }, 1100);
}

function undo() {
  if (screen === "win") setScreen("play");
  if (screen !== "play" || !history.length) return;
  sound.start();
  sound.click();
  state = history.pop();
  renderer.snapTo(state);
  hideBanner();
  updateHud();
  sound.tide(waterAt(state));
}

function restart() {
  if (screen !== "play" && screen !== "win") return;
  sound.start();
  sound.click();
  startLevel(levelIndex);
}

function next() {
  if (levelIndex + 1 >= LEVELS.length) {
    $("end-text").textContent = `You reached all ${LEVELS.length} lighthouses.`;
    setScreen("end");
  } else startLevel(levelIndex + 1);
}

// Input
const KEYMAP = {
  ArrowUp: "up", KeyW: "up",
  ArrowDown: "down", KeyS: "down",
  ArrowLeft: "left", KeyA: "left",
  ArrowRight: "right", KeyD: "right",
  Space: "wait", Period: "wait", Enter: "wait",
};
window.addEventListener("keydown", (ev) => {
  if (ev.repeat && (ev.code === "Space" || ev.code === "KeyZ")) {
    // allow holding undo, not holding wait
    if (ev.code === "Space") return;
  }
  if (screen === "title" && (ev.code === "Enter" || ev.code === "Space")) {
    ev.preventDefault();
    sound.start();
    startLevel(Math.min(progress.unlocked, LEVELS.length) - 1);
    return;
  }
  if (screen === "win" && (ev.code === "Enter" || ev.code === "KeyN" || ev.code === "Space")) {
    ev.preventDefault();
    next();
    return;
  }
  if (ev.code === "KeyZ" || ev.code === "Backspace") return undo();
  if (ev.code === "KeyR") return restart();
  if (ev.code === "KeyM") return toggleMute();
  if (ev.code === "Escape") {
    if (screen === "play" || screen === "win") setScreen("select");
    else if (screen === "select") setScreen("title");
    return;
  }
  const a = KEYMAP[ev.code];
  if (a) {
    ev.preventDefault();
    doAction(a);
  }
});

function adjacentAction(i) {
  if (!state || i < 0) return null;
  if (i === state.player) return "wait";
  const px = state.player % state.w, py = Math.floor(state.player / state.w);
  const x = i % state.w, y = Math.floor(i / state.w);
  for (const [name, [dx, dy]] of Object.entries(DIRS)) if (px + dx === x && py + dy === y) return name;
  return null;
}

const canvas = renderer.renderer.domElement;
canvas.addEventListener("pointermove", (ev) => {
  if (screen !== "play" || !state || state.status !== "play") return renderer.setHover(null);
  const i = renderer.pick(ev.clientX, ev.clientY);
  const a = adjacentAction(i);
  if (!a || a === "wait") return renderer.setHover(null);
  const r = step(state, a);
  const ok = r.ok && r.state.status !== "drowned";
  renderer.setHover(i, ok);
  canvas.style.cursor = "pointer";
});
canvas.addEventListener("pointerdown", (ev) => {
  if (screen !== "play") return;
  const i = renderer.pick(ev.clientX, ev.clientY);
  const a = adjacentAction(i);
  if (a) doAction(a);
});

function toggleMute() {
  sound.start();
  sound.setMuted(!sound.muted);
  if (state) updateHud();
}

$("btn-play").addEventListener("click", () => {
  sound.start();
  sound.click();
  startLevel(Math.min(progress.unlocked, LEVELS.length) - 1);
});
$("btn-levels").addEventListener("click", () => {
  sound.start();
  sound.click();
  setScreen("select");
});
$("btn-back").addEventListener("click", () => setScreen("title"));
$("btn-undo").addEventListener("click", undo);
$("btn-restart").addEventListener("click", restart);
$("btn-menu").addEventListener("click", () => setScreen("select"));
$("btn-mute").addEventListener("click", toggleMute);
$("btn-next").addEventListener("click", next);
$("btn-replay").addEventListener("click", restart);
$("btn-end-levels").addEventListener("click", () => setScreen("select"));
for (const b of document.querySelectorAll("button")) b.addEventListener("mousedown", (e) => e.preventDefault());

// Title backdrop: show the first level behind the title card
state = parseLevel(LEVELS[0]);
renderer.load(state);
setScreen("title");
if (progress.unlocked > 1) $("btn-play").textContent = "Continue";

// Hooks for automated playtests (tools/playtest.mjs). Harmless for players.
window.__tidestep = {
  levels: LEVELS.length,
  par: PAR,
  start: (i) => startLevel(i),
  act: (a) => doAction(a),
  state: () => state && { status: state.status, moves: state.moves, player: state.player, phase: state.phase },
  screen: () => screen,
  busy: () => renderer.busy(),
  // used only to capture the game's own sound for the trailer
  recordAudio() {
    sound.start();
    const dest = sound.ctx.createMediaStreamDestination();
    sound.master.connect(dest);
    const rec = new MediaRecorder(dest.stream, { mimeType: "audio/webm" });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.start(250);
    this._rec = { rec, chunks, t0: performance.timeOrigin + performance.now() };
    return this._rec.t0;
  },
  stopAudio() {
    return new Promise((resolve) => {
      const { rec, chunks } = this._rec;
      rec.onstop = async () => {
        const buf = await new Blob(chunks, { type: "audio/webm" }).arrayBuffer();
        let bin = "";
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        resolve(btoa(bin));
      };
      rec.stop();
    });
  },
};
