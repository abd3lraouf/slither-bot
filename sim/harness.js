// Toy slither world to smoke-test the console bot in Node and A/B its settings.
// Not the real game: enemies are simple scripted snakes (wanderers, hunters that cut in front, circlers).
// usage: node harness.js <bot.js> [games=10] [secsCap=120] [seed=1] [cfgJSON={}]
'use strict';
const fs = require('fs');
const [botPath, gamesArg = '10', capArg = '120', seedArg = '1', cfgArg = '{}'] = process.argv.slice(2);
const GAMES = +gamesArg, CAP = +capArg, CFG_OVERRIDE = JSON.parse(cfgArg);
const AVOID = +(process.env.SIM_AVOID || 0.9), N_ENEMIES = +(process.env.SIM_ENEMIES || 16), HUNTER_FRAC = +(process.env.SIM_HUNTERS || 0.45);

let seed = +seedArg >>> 0 || 1;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (a - b + Math.PI) % TAU; if (d < 0) d += TAU; return d - Math.PI; };
const clampAbs = (v, m) => (v > m ? m : v < -m ? -m : v);

// ---- browser stubs ----
let clock = 1000;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true, writable: true });
globalThis.window = globalThis;
class El {   // just enough DOM for the HUD panel and overlay (no getContext: the overlay stays off)
  constructor() { this.style = {}; this.dataset = {}; this.classList = { toggle() {}, add() {}, remove() {} }; this.textContent = ''; this.innerHTML = ''; this.value = ''; this.checked = false; }
  appendChild() {} addEventListener() {} removeEventListener() {} remove() {} blur() {}
  querySelector() { return new El(); } querySelectorAll() { return []; }
}
globalThis.document = {
  createElement: () => new El(), head: new El(), body: new El(), getElementById: () => null, querySelector: () => null,
  addEventListener() {}, removeEventListener() {},
};
globalThis.requestAnimationFrame = () => 0;
const store = {};
globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
const tickFns = [];
globalThis.setInterval = (fn) => { tickFns.push(fn); return tickFns.length; };
globalThis.clearInterval = () => {};
globalThis.innerWidth = 1920; globalThis.innerHeight = 1080;
let wsListener = null;
globalThis.ws = { addEventListener: (t, f) => { wsListener = f; } };
const origLog = console.log; console.log = () => {};
eval(fs.readFileSync(botPath, 'utf8'));
console.log = origLog;
Object.assign(window.slitherBot.cfg, CFG_OVERRIDE);

// ---- world ----
const G = 21600, SEG = 42, NORMAL_SP = 5.7, BOOST_SP = 13;
const scFor = (len) => Math.min(6, 1 + (len - 2) / 106);
let nextId = 1;
function makeSnake(x, y, ang, len, kind) {
  const s = { id: nextId++, xx: x, yy: y, ang, wang: ang, sp: NORMAL_SP, sct: len, sc: scFor(len), dead_amt: 0,
    pts: [], kind, boost: 0, boostAcc: 0, grow: 0, kill_count: 0, think: 0 };
  for (let i = len; i > 0; i--) s.pts.push({ xx: x - Math.cos(ang) * i * SEG, yy: y - Math.sin(ang) * i * SEG });
  return s;
}
function moveSnake(s, dt) {
  s.ang += clampAbs(angDiff(s.wang, s.ang), (3.9 / Math.sqrt(s.sc)) * dt);
  const boosting = s.boost && s.sct > 10;
  s.sp = boosting ? BOOST_SP : NORMAL_SP;
  const v = s.sp * 32;
  s.xx += Math.cos(s.ang) * v * dt; s.yy += Math.sin(s.ang) * v * dt;
  const last = s.pts[s.pts.length - 1];
  if (!last || Math.hypot(s.xx - last.xx, s.yy - last.yy) >= SEG) s.pts.push({ xx: s.xx, yy: s.yy });
  if (boosting) {
    s.boostAcc += dt;
    if (s.boostAcc > 0.4) { s.boostAcc = 0; s.sct--; const t = s.pts[0]; if (t) foods.push({ xx: t.xx, yy: t.yy, sz: 6 }); }
  }
  while (s.pts.length > s.sct) s.pts.shift();
  s.sc = scFor(s.sct);
}
const width = (s) => s.sc * 29;
function hits(a, b) {   // a's head into b's body or head
  const r2 = ((width(a) + width(b)) / 2 * 0.85) ** 2;
  if ((a.xx - b.xx) ** 2 + (a.yy - b.yy) ** 2 < r2) return true;
  for (const p of b.pts) if ((a.xx - p.xx) ** 2 + (a.yy - p.yy) ** 2 < r2) return true;
  return false;
}

let me, enemies, foods;
function spawnEnemy() {
  const kindR = rnd();
  const kind = kindR < HUNTER_FRAC ? 'hunter' : kindR < HUNTER_FRAC + 0.2 ? 'circler' : 'wander';
  const len = Math.round(kind === 'circler' ? 60 + rnd() * 100 : 10 + rnd() * 70);
  for (let tries = 0; ; tries++) {   // head 900-1600 away, body trailing outward, nothing within 450 of us
    const a = rnd() * TAU, r = 900 + rnd() * 700;
    const s = makeSnake(me.xx + Math.cos(a) * r, me.yy + Math.sin(a) * r, a + Math.PI + (rnd() - 0.5) * 2.4, len, kind);
    if (tries > 20 || s.pts.every((p) => Math.hypot(p.xx - me.xx, p.yy - me.yy) > 450)) return s;
  }
}
function dropBody(s) {
  for (let i = 0; i < s.pts.length; i += 2) foods.push({ xx: s.pts[i].xx + (rnd() - 0.5) * 20, yy: s.pts[i].yy + (rnd() - 0.5) * 20, sz: 10 + rnd() * 6 });
}
function blockedAt(e, ang, dist) {   // any body (ours or another enemy's) near the point `dist` ahead on `ang`?
  const x = e.xx + Math.cos(ang) * dist, y = e.yy + Math.sin(ang) * dist;
  for (const o of [me, ...enemies]) {
    if (o === e) continue;
    const r2 = ((width(e) + width(o)) / 2 + 30) ** 2;
    if ((o.xx - x) ** 2 + (o.yy - y) ** 2 < r2 * 2) return true;
    for (const p of o.pts) if ((p.xx - x) ** 2 + (p.yy - y) ** 2 < r2) return true;
  }
  return false;
}
function enemyAI(e) {
  e.think -= 0.03;
  if (e.think > 0) return;
  e.think = 0.1;
  const dx = me.xx - e.xx, dy = me.yy - e.yy, d = Math.hypot(dx, dy);
  e.boost = 0;
  // body avoidance first (most of the time, like a decent human)
  if (rnd() < AVOID && (blockedAt(e, e.ang, 90) || blockedAt(e, e.ang, 160))) {
    for (const turn of [0.9, -0.9, 1.8, -1.8, 2.6, -2.6]) {
      if (!blockedAt(e, e.ang + turn, 120)) { e.wang = e.ang + turn; return; }
    }
    return;
  }
  if (e.kind === 'wander') e.wang += (rnd() - 0.5) * 0.8;
  else if (e.kind === 'hunter' && d < 1100) {
    const lead = 150 + width(me) * 2;
    const tx = me.xx + Math.cos(me.ang) * lead - e.xx, ty = me.yy + Math.sin(me.ang) * lead - e.yy;
    e.wang = Math.atan2(ty, tx);
    e.boost = d < 500 && e.sct > 20 && rnd() < 0.7 ? 1 : 0;
  } else if (e.kind === 'circler' && d < 900) {
    const r = 180 + width(e) * 2;
    e.wang = Math.atan2(dy, dx) + (d > r ? 1.2 : Math.PI / 2 + 0.3);   // spiral in, then orbit
  } else e.wang += (rnd() - 0.5) * 0.5;
}
function topUpFood() {
  foods = foods.filter((f) => !f.eaten && Math.hypot(f.xx - me.xx, f.yy - me.yy) < 1600);
  while (foods.length < 300) {
    const a = rnd() * TAU, r = 100 + rnd() * 1400;
    foods.push({ xx: me.xx + Math.cos(a) * r, yy: me.yy + Math.sin(a) * r, sz: 3 + rnd() * 4 });
  }
}

function runGame() {
  me = makeSnake(G + 6000, G, rnd() * TAU, 20, 'me');
  enemies = []; foods = [];
  for (let i = 0; i < N_ENEMIES; i++) enemies.push(spawnEnemy());
  topUpFood();
  window.setAcceleration = (v) => { me.boost = v; };
  window.playing = true; window.slither = me; window.foods = foods; window.grd = G; window.xm = undefined; window.ym = undefined;
  const inputs = [];
  let t = 0, maxLen = me.sct, cause = 'alive', kills = 0, wall = 0, worst = 0;
  while (t < CAP) {
    clock += 30; t += 0.03;
    window.slithers = [me, ...enemies]; window.foods = foods; window.foods_c = foods.length;
    const w0 = process.hrtime.bigint();
    if (wsListener) wsListener();
    tickFns[0]();
    const w = Number(process.hrtime.bigint() - w0) / 1e6;
    wall += w; worst = Math.max(worst, w);
    inputs.push(typeof window.xm === 'number' ? Math.atan2(window.ym, window.xm) : me.ang);
    me.wang = inputs.length > 4 ? inputs[inputs.length - 5] : me.ang;   // ~120 ms input latency
    for (const e of enemies) enemyAI(e);
    moveSnake(me, 0.03);
    for (const e of enemies) moveSnake(e, 0.03);
    const er2 = (width(me) / 2 + 25) ** 2;
    for (const f of foods) {
      if (!f.eaten && (f.xx - me.xx) ** 2 + (f.yy - me.yy) ** 2 < er2) { f.eaten = true; me.grow += f.sz * 0.05; }
    }
    while (me.grow >= 1) { me.grow--; me.sct++; }
    // collisions
    let dead = null;
    for (const e of enemies) if (hits(me, e)) { dead = Math.hypot(e.xx - me.xx, e.yy - me.yy) < 120 ? 'head' : 'body'; break; }
    const gone = new Set();
    for (const e of enemies) {
      if (hits(e, me)) { gone.add(e); kills++; me.kill_count = kills; continue; }
      for (const o of enemies) if (o !== e && hits(e, o)) { gone.add(e); break; }
    }
    for (const e of gone) dropBody(e);
    enemies = enemies.filter((e) => !gone.has(e) && Math.hypot(e.xx - me.xx, e.yy - me.yy) < 2000);
    while (enemies.length < N_ENEMIES) enemies.push(spawnEnemy());
    if (Math.round(t / 0.03) % 10 === 0) topUpFood();
    maxLen = Math.max(maxLen, me.sct);
    if (dead) { cause = dead; break; }
  }
  window.playing = false; me.dead_amt = 1; clock += 30; tickFns[0]();
  const ticks = Math.round(t / 0.03);
  return { secs: Math.round(t), maxLen, cause, kills, msPerTick: +(wall / ticks).toFixed(2), worstMs: +worst.toFixed(1) };
}

const results = [];
for (let i = 0; i < GAMES; i++) results.push(runGame());
const alive = results.filter((r) => r.cause === 'alive').length;
const mean = (k) => +(results.reduce((a, r) => a + r[k], 0) / results.length).toFixed(1);
const causes = {};
for (const r of results) causes[r.cause] = (causes[r.cause] || 0) + 1;
const botCauses = {};
for (const g of window.slitherBot.stats.games) botCauses[g.cause] = (botCauses[g.cause] || 0) + 1;
console.log(JSON.stringify({
  cfg: CFG_OVERRIDE, games: GAMES, capSecs: CAP, survivedCap: alive, meanSecs: mean('secs'), meanMaxLen: mean('maxLen'),
  meanKills: mean('kills'), msPerTick: mean('msPerTick'), worstTickMs: Math.max(...results.map((r) => r.worstMs)),
  simCauses: causes, botCauses, modeMs: window.slitherBot.modeTime,
}));
