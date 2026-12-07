// Ebb & Stone rules. Pure functions, no DOM: shared by the game and the level solver.
//
// Rules in one breath:
//   Every action (step or wait) turns the tide one notch along the level's tide cycle.
//   A tile is under water when its height <= the water level. You cannot walk into water,
//   and if the tide rises over the tile you stand on, you are swept away.
//   Stones sink in water and raise the ground by one. Sand washes away by one each time the tide rises over it.
//   Reach the lighthouse.

export const ROCK = -1;
export const DIRS = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};
export const ACTIONS = ["up", "down", "left", "right", "wait"];

const SAND_CHARS = "abcde"; // sand of height 1..5

export function parseLevel(def) {
  const rows = def.ground;
  const h = rows.length;
  const w = rows[0].length;
  const heights = new Int8Array(w * h);
  const sand = new Uint8Array(w * h);
  const stones = [];
  let player = -1;
  let goal = -1;
  for (let y = 0; y < h; y++) {
    if (rows[y].length !== w) throw new Error(`${def.name}: ground row ${y} has wrong width`);
    if (def.things[y].length !== w) throw new Error(`${def.name}: things row ${y} has wrong width`);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const g = rows[y][x];
      if (g === "#") heights[i] = ROCK;
      else if (SAND_CHARS.includes(g)) {
        heights[i] = SAND_CHARS.indexOf(g) + 1;
        sand[i] = 1;
      } else if (g >= "0" && g <= "9") heights[i] = Number(g);
      else throw new Error(`${def.name}: unknown ground char ${g}`);
      const t = def.things[y][x];
      if (t === "P") player = i;
      else if (t === "G") goal = i;
      else if (t === "S") stones.push(i);
      else if (t !== ".") throw new Error(`${def.name}: unknown thing char ${t}`);
    }
  }
  if (player < 0 || goal < 0) throw new Error(`${def.name}: needs P and G`);
  return {
    w,
    h,
    heights,
    sand,
    stones: stones.sort((a, b) => a - b),
    player,
    goal,
    phase: 0,
    tide: def.tide.slice(),
    status: "play",
    moves: 0,
  };
}

export function cloneState(s) {
  return {
    ...s,
    heights: new Int8Array(s.heights),
    sand: new Uint8Array(s.sand),
    stones: s.stones.slice(),
    tide: s.tide,
  };
}

export function waterAt(s, phase = s.phase) {
  return s.tide[phase % s.tide.length];
}

export function isFlooded(s, i, level = waterAt(s)) {
  const hh = s.heights[i];
  return hh !== ROCK && hh <= level;
}

function neighbor(s, i, dir) {
  const [dx, dy] = DIRS[dir];
  const x = (i % s.w) + dx;
  const y = Math.floor(i / s.w) + dy;
  if (x < 0 || y < 0 || x >= s.w || y >= s.h) return -1;
  return y * s.w + x;
}

// Returns { ok, state, events }. ok=false means the action was refused (state unchanged).
export function step(s0, action) {
  if (s0.status !== "play") return { ok: false, state: s0, events: [{ type: "over" }] };
  const s = cloneState(s0);
  const events = [];
  const L = waterAt(s);

  if (action !== "wait") {
    if (!DIRS[action]) throw new Error("bad action " + action);
    const target = neighbor(s, s.player, action);
    if (target < 0) return { ok: false, state: s0, events: [{ type: "bump", reason: "edge" }] };
    if (s.heights[target] === ROCK) return { ok: false, state: s0, events: [{ type: "bump", reason: "rock", at: target }] };
    if (isFlooded(s, target, L)) return { ok: false, state: s0, events: [{ type: "bump", reason: "water", at: target }] };
    const stoneIdx = s.stones.indexOf(target);
    if (stoneIdx >= 0) {
      const beyond = neighbor(s, target, action);
      if (
        beyond < 0 ||
        s.heights[beyond] === ROCK ||
        s.stones.includes(beyond) ||
        beyond === s.goal
      ) {
        return { ok: false, state: s0, events: [{ type: "bump", reason: "stone", at: target }] };
      }
      s.stones.splice(stoneIdx, 1);
      if (isFlooded(s, beyond, L)) {
        s.heights[beyond] += 1;
        s.sand[beyond] = 0;
        events.push({ type: "push", from: target, to: beyond });
        events.push({ type: "sink", at: beyond, cause: "push", height: s.heights[beyond] });
      } else {
        s.stones.push(beyond);
        s.stones.sort((a, b) => a - b);
        events.push({ type: "push", from: target, to: beyond });
      }
    }
    events.push({ type: "move", from: s.player, to: target, dir: action });
    s.player = target;
    s.moves += 1;
    if (s.player === s.goal) {
      s.status = "won";
      events.push({ type: "win" });
      return { ok: true, state: s, events };
    }
  } else {
    s.moves += 1;
    events.push({ type: "wait" });
  }

  // The tide turns.
  const before = new Int8Array(s.heights);
  s.phase += 1;
  const L2 = waterAt(s);
  events.push({ type: "tide", from: L, to: L2 });

  // Stones caught by the water sink and raise the ground (and anchor sand).
  const kept = [];
  for (const st of s.stones) {
    if (isFlooded(s, st, L2)) {
      s.heights[st] += 1;
      s.sand[st] = 0;
      events.push({ type: "sink", at: st, cause: "tide", height: s.heights[st] });
    } else kept.push(st);
  }
  s.stones = kept;

  // Sand washes away by one when the tide rises over it.
  if (L2 > L) {
    for (let i = 0; i < s.heights.length; i++) {
      if (!s.sand[i]) continue;
      const wasDry = before[i] > L;
      if (wasDry && s.heights[i] <= L2 && s.heights[i] > 0) {
        s.heights[i] -= 1;
        events.push({ type: "erode", at: i, height: s.heights[i] });
      }
    }
  }

  if (isFlooded(s, s.player, L2)) {
    s.status = "drowned";
    events.push({ type: "drown", at: s.player });
  }
  return { ok: true, state: s, events };
}

export function stateKey(s) {
  return (
    s.player +
    "|" +
    s.stones.join(",") +
    "|" +
    Array.prototype.join.call(s.heights, ",") +
    "|" +
    Array.prototype.join.call(s.sand, "") +
    "|" +
    (s.phase % s.tide.length)
  );
}

// Breadth-first search for the shortest solution. Returns { solution: [...actions] | null, explored }.
export function solve(def, maxStates = 400000) {
  const start = parseLevel(def);
  const seen = new Map();
  seen.set(stateKey(start), null);
  let frontier = [{ s: start, path: [] }];
  let explored = 0;
  while (frontier.length) {
    const next = [];
    for (const node of frontier) {
      for (const a of ACTIONS) {
        const r = step(node.s, a);
        if (!r.ok) continue;
        explored++;
        if (r.state.status === "won") return { solution: node.path.concat(a), explored };
        if (r.state.status !== "play") continue;
        const k = stateKey(r.state);
        if (seen.has(k)) continue;
        seen.set(k, true);
        if (seen.size > maxStates) return { solution: null, explored, capped: true };
        next.push({ s: r.state, path: node.path.concat(a) });
      }
    }
    frontier = next;
  }
  return { solution: null, explored };
}

// Plays a list of actions; returns final state (used by tests).
export function playActions(def, actions) {
  let s = parseLevel(def);
  for (const a of actions) {
    const r = step(s, a);
    if (!r.ok) return { state: s, failedAt: a };
    s = r.state;
  }
  return { state: s };
}
