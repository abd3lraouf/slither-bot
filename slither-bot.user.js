// ==UserScript==
// @name         slitherBot
// @namespace    https://github.com/abd3lraouf/slither-bot
// @version      3.3
// @description  slither.io autopilot: path simulation against enemy bodies, heads and trails, food route planner, attack strategies, control panel with sliders
// @author       abd3lraouf
// @match        http://slither.io/*
// @match        https://slither.io/*
// @match        http://slither.com/*
// @match        https://slither.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/abd3lraouf/slither-bot/main/slither-bot.user.js
// @downloadURL  https://raw.githubusercontent.com/abd3lraouf/slither-bot/main/slither-bot.user.js
// ==/UserScript==

(function waitForGame(tries) {
  'use strict';
  if (typeof window.oef === 'function' && typeof window.onmousemove === 'function' && Array.isArray(window.slithers) && document.body) {
    startBot();
  } else if (tries < 240) {
    setTimeout(() => waitForGame(tries + 1), 250);
  } else {
    console.warn('[slitherBot] game globals not found after 60 s; not started');
  }
})(0);

function startBot() {
  // slither_bot_console.js  (v3.3 — control panel with live HUD + sliders, target scoring, food route planner, enemy trails)
  // Paste into the DevTools Console on the slither.io page (http://slither.com/io).
  //   B                    toggle bot on/off (off = you steer with the mouse)
  //   V                    toggle the danger overlay (green = free, orange = an enemy head may get there, red = blocked)
  //   T                    toggle the target line (green food, cyan feast, red attack + strategy name)
  //   H                    fold / unfold the control panel (sliders change settings live and are remembered)
  //   slitherBot.report()  summary of saved games: lengths, time alive, how each game ended
  //   slitherBot.stop()    remove the bot
  //   slitherBot.stats     raw per-game results (saved in localStorage; slitherBot.clearStats() resets)
  //   slitherBot.cfg       tunables (change live)
  //
  // Modes (shown in the HUD):
  //   ESCAPE - being encircled by a body: find the widest gap and boost through it early
  //   EVADE  - danger near: take the heading with the most clearance, boost out if cornered
  //   COIL   - chased by heads (not enclosed): circle tightly so our own body shields the head
  //   FEAST  - a safe pile of dead-snake remains: go eat it
  //   ATTACK - a nearby snake can be cut off: get in front of its head first
  //   FEED   - otherwise: go for dense / big food that isn't next to enemy heads
  //   PANIC  - no heading is safe: take the least bad one
  //
  // New in v3.0:
  //   - enemy trails: the stretch an enemy head is about to cross becomes its body, so crossing in front of
  //     a snake that will pass first counts as a collision (the classic cut-off the head-only check missed)
  //   - tail timing: the end of an enemy tail moves away, so a gap behind a tail opens in time (escapes use it)
  //   - surprise boost: a close enemy that is long enough to boost is assumed able to speed up
  //   - food races: food an enemy head reaches first (and is heading for) is worth less
  //   - death causes (cutoff, body, encircled, edge, lag) saved per game; slitherBot.report() sums them up
  //   - time accounting uses real elapsed time; B and V are ignored while typing in the nickname box
  // New in v3.1:
  //   - GREED (0 = safest, 1 = reckless; default 0.4 = the v2.10 balance): food vs safety, attack and feast thresholds.
  //     Hard safety (never take a heading an enemy head can reach in < 0.45 s) does not change with greed.
  //   - attack strategies, best value wins: CUT (just in front of its head), INTERCEPT (meet its path further
  //     ahead), SQUEEZE (running alongside and ahead: turn across its nose), ENCIRCLE (much longer: ring its head)
  //   - target line: a line from our head to what we go for (T toggles): green food, cyan feast, red attack
  //   - real length (the game's own score formula) and rank shown in the HUD and saved per game
  //   - reads food only up to foods_c (the rest of the array is empty slots) and adds moving prey
  // New in v3.2:
  //   - attack targets scored by worth x kill chance / time, with each enemy's turn rate tracked and its curved
  //     path predicted; the earliest point we can reach first is used; the current target keeps a bonus
  //   - food route planner: food value on a 160-unit grid, remains weighted 1.8x, best two-stop route per second
  //   - dying snakes count as food at once (their body becomes remains), so we get there before the others
  //   - version shown in the HUD and saved with every game; slitherBot.report() splits results by version
  //
  // New in v3.3:
  //   - control panel: length, rank, kills, best, average, free-way and surrounded bars, ms per tick, last game
  //   - sliders: greed, safety margin, look ahead, head prediction, enemy boost fear, attack range, food route pull,
  //     remains priority (saved in localStorage); toggles for bot, target line, danger rays, auto respawn
  //   - buttons: Defaults, Report, Clear stats (click twice); mouse and keys inside the panel never reach the game
  //
  // Swapping versions: paste another version's file into the same console. It stops the running bot first
  // (HUD, overlay, timers, keys) and keeps the saved games, so report() then compares the versions.
  (() => {
    const VERSION = '3.3';
    if (window.slitherBot) window.slitherBot.stop();

    const CFG = {
      GREED: 0.4,              // 0 = safest, 1 = reckless (food and attacks over safety margin)
      TARGET_LINE: true,       // draw a line to the current target (T toggles)
      ENCIRCLE_MIN_LEN: 120,   // our length (segments) before we try to ring a snake (greed lowers it)
      ENCIRCLE_SIZE_RATIO: 3,  // and we must be this many times its length
      PREY_WEIGHT: 1.5,        // moving prey counts as this many times its size
      DYING_PT_VALUE: 24,      // every 2nd body point of a dying snake counts as food of this size (remains are ~14 each)
      PLAN_CELL: 160,          // food route planner: grid cell size
      PLAN_W: 8,               // pull toward the planned food spot in FEED
      REMAINS_MULT: 1.8,       // dead-snake remains (size >= FEED_BIG_SZ) count this many times their size in the plan
      HEADINGS: 48,
      UNITS_PER_SP: 32,        // game "sp" -> units/second (measured ~182 u/s at sp 5.7)
      LOOK_TIME: 1.4,          // seconds of travel we check for body collisions
      MIN_LOOK: 380,
      HEAD_HORIZON: 1.3,       // seconds we predict enemy heads ahead
      HEAD_SWERVE: 0.6,        // radians an enemy head may swerve toward us
      TURN_RATE: 4.2,          // rad/s at sc=1 (measured ~3.8 at sc 1.26), divided by sqrt(sc)
      MARGIN: 14,              // extra collision margin (grows with our size)
      BIG_MARGIN: 40,          // extra distance from snakes more than twice our length
      LAG_MARGIN: 25,          // extra margin for 15 s after a network stall
      LATENCY: 0.12,           // seconds before a new steering angle takes effect
      REACT: 0.3,              // seconds an enemy needs to react to us
      REACH_RANGE: 600,        // enemy heads this close: check every point they could reach
      LEAD_RANGE: 700,         // enemy heads this close: also predict an intercept course
      LEAD_MAX: 1.0,

      // v3 prediction
      TRAIL: true,             // the path an enemy head is about to take counts as body
      TAIL_EXPIRE: true,       // enemy tail points vanish as the tail moves on
      NORMAL_V: 5.3 * 32,      // slowest speed a snake moves (its tail moves away at least this fast)
      TAIL_SLACK: 1.25,        // tail timing safety factor (growing snakes keep their tail longer)
      TAIL_PAD: 0.15,
      ENEMY_BOOST_ASSUME: 1.25, // a close enemy that can boost may reach this many times its current speed
      ENEMY_BOOST_RANGE: 400,
      ENEMY_BOOST_MIN_LEN: 15,

      // food
      FOOD_RADIUS: 1000,
      ENEMY_RADIUS: 1300,
      FOOD_NEAR_HEAD: 260,     // food this close to an enemy head is discounted
      FOOD_RIVAL: true,        // food an enemy reaches first (and is heading for) is discounted
      FOOD_RIVAL_RATIO: 0.85,
      FEED_BIG_SZ: 10,         // normal pellets are ~5; dead-snake remains ~14
      FEED_BOOST_FOOD: 70,     // boost for food only if big pellets ahead add up to this
      FEED_BOOST_MIN_LEN: 30,
      FEAST_MIN: 60,
      FEAST_SAFE_LEN: 80,
      FEAST_PER_DIST: 0.15,
      FEAST_RIVAL_R: 220,
      FEAST_CLUSTER_R: 150,
      FEAST_MAX_COVER: 0.45,
      FEAST_BOOST_MIN_LEN: 15,
      FEAST_BOOST_DIST: 160,
      FEAST_BOOST_MAX_DIST: 450,
      FEAST_BOOST_V: 200,
      CENTRE_AVOID_R: 0.25,    // the crowded map centre: push outward inside this fraction of the radius
      CENTRE_AVOID_W: 4,

      // modes
      COIL_FREE_FRAC: 0.18,    // fewer free headings than this -> coil
      COIL_MIN_LEN: 25,
      ATTACK_RANGE: 650,
      ATTACK_MAX_SIZE_RATIO: 2.0,
      ATTACK_BOOST_MIN_LEN: 20,
      ESCAPE_BOOST_MIN_LEN: 10, // speed to escape at almost any size: length < life
      ENCLOSE_COVER: 0.5,      // fraction of directions blocked by nearby bodies = encircled
      WRAP_COVER: 0.4,         // one snake covering this much of our surroundings = it is circling us
      ESCAPE_LOOK_MULT: 2.5,   // look this much further when hunting for a gap
      SHADOW_DIST: 260,        // enemy head this close (beyond widths) = danger

      // boost
      BOOST_SPEED_MULT: 2.1,   // boosting speed vs normal
      BOOST_MAX_TURN: 0.7,     // only boost when the wanted heading is within this (rad)
      URGENT_MAX_TURN: 1.3,    // same, for ESCAPE / EVADE / PANIC

      // heading choice
      STICKY: 0.15,            // preference for keeping the previous heading
      ESCAPE_STICKY: 0.4,

      AUTO_RESPAWN: true,
      TICK_MS: 30,
      OVERLAY: false,          // start with the danger overlay on
    };

    const TAU = Math.PI * 2;
    const angDiff = (a, b) => { let d = (a - b + Math.PI) % TAU; if (d < 0) d += TAU; return d - Math.PI; };
    const clampAbs = (v, m) => (v > m ? m : v < -m ? -m : v);

    // decision state (read by the path simulation too)
    let coilSide = 1, coilUntil = 0, lastTheta = null, lastMode = '', costEma = 0, lastStallAt = -1e9;
    const nbHist = [];   // [time, nearest body gap] for closing-speed detection

    // ---------------- state ----------------
    function leadAngs(s, dx, dy, st, sw) {
      const angs = [s.ang, s.ang + sw];
      const d = Math.hypot(dx, dy);
      if (d < CFG.LEAD_RANGE) {
        const t = d / Math.max((s.sp || 5.7) * CFG.UNITS_PER_SP, 1);
        const la = Math.atan2(Math.sin(st.ang) * st.v * t - dy, Math.cos(st.ang) * st.v * t - dx);
        angs.push(s.ang + clampAbs(angDiff(la, s.ang), CFG.LEAD_MAX));
      }
      return angs;
    }

    const tracks = new Map();   // enemy id -> { t, ang, om (turn rate), seen }
    let trackPrune = 0;
    function readState() {
      const me = window.slither || window.snake;
      if (!window.playing || !me || me.dead_amt > 0) return null;
      const tNow = performance.now();
      const hx = me.xx, hy = me.yy;
      // real length: the game's own formula (sct + rsc segments, fam = fraction of the next one)
      const sct = (me.sct || 0) + (me.rsc || 0), fp = window.fpsls, fm = window.fmlts;
      const score = fp && fm && fp[sct] !== undefined && fm[sct] ? Math.floor((fp[sct] + (me.fam || 0) / fm[sct] - 1) * 15 - 5) : sct;
      const st = {
        x: hx, y: hy, ang: me.ang, w: (me.sc || 1) * 29, sc: me.sc || 1, len: me.sct || 0, score,
        rank: window.rank || 0, count: window.slither_count || 0,
        v: (me.sp || 5.7) * CFG.UNITS_PER_SP, grd: window.grd || 21600,
        kills: me.kill_count || 0, foods: [], enemies: [],
      };
      const fr2 = CFG.FOOD_RADIUS ** 2;
      const foods = window.foods || [];
      const fc = typeof window.foods_c === 'number' ? Math.min(window.foods_c, foods.length) : foods.length;   // slots past foods_c are empty
      for (let i = 0; i < fc; i++) {
        const f = foods[i];
        if (!f || f.eaten) continue;
        const dx = f.xx - hx, dy = f.yy - hy;
        if (dx * dx + dy * dy < fr2) st.foods.push([dx, dy, f.sz || 1]);
      }
      for (const p of window.preys || []) {   // moving prey: worth more
        if (!p || p.eaten) continue;
        const dx = p.xx - hx, dy = p.yy - hy;
        if (dx * dx + dy * dy < fr2) st.foods.push([dx, dy, (p.sz || 5) * CFG.PREY_WEIGHT]);
      }
      const er2 = CFG.ENEMY_RADIUS ** 2;
      const look = Math.max(CFG.MIN_LOOK, st.v * CFG.LOOK_TIME);
      const nr2 = (look + 120) ** 2, far2 = (look * CFG.ESCAPE_LOOK_MULT + 120) ** 2;
      for (const s of window.slithers || window.snakes || []) {
        if (!s || s === me || s.id === me.id) continue;
        if (s.dead_amt > 0) {   // dying: its body turns into big food here in a moment, so go before the others notice
          const sp = s.pts || [];
          for (let k = 0; k < sp.length; k += 2) {
            const p = sp[k];
            if (!p) continue;
            const px = p.xx - hx, py = p.yy - hy;
            if (px * px + py * py < fr2) st.foods.push([px, py, CFG.DYING_PT_VALUE]);
          }
          continue;
        }
        const dx = s.xx - hx, dy = s.yy - hy;
        const ev = (s.sp || 5.7) * CFG.UNITS_PER_SP;
        const raw = s.pts || [], n = raw.length;
        // the game stores pts tail -> head; check which end is at the head so tail timing never lands on the head end
        let tailFirst = true;
        if (n > 1 && raw[0] && raw[n - 1]) {
          const a = raw[0], b = raw[n - 1];
          tailFirst = (b.xx - s.xx) ** 2 + (b.yy - s.yy) ** 2 <= (a.xx - s.xx) ** 2 + (a.yy - s.yy) ** 2;
        }
        const tailV = Math.min(ev, CFG.NORMAL_V);
        const pts = [];
        let near = dx * dx + dy * dy < er2, cum = 0, prev = null;
        for (let k = 0; k < n; k++) {
          const p = raw[tailFirst ? k : n - 1 - k];
          if (!p || p.dying) continue;
          if (prev) cum += Math.hypot(p.xx - prev.xx, p.yy - prev.yy);
          prev = p;
          const px = p.xx - hx, py = p.yy - hy;
          if (px * px + py * py < er2) {
            // seconds until the tail has moved past this point
            const exp = CFG.TAIL_EXPIRE ? (cum / tailV) * CFG.TAIL_SLACK + CFG.TAIL_PAD : Infinity;
            pts.push([px, py, exp]);
            near = true;
          }
        }
        if (!near) continue;
        // turn-rate tracking: how fast this snake's heading is changing (rad/s, smoothed)
        let tr = tracks.get(s.id);
        if (!tr) tracks.set(s.id, (tr = { t: tNow, ang: s.ang, om: 0, seen: tNow }));
        else {
          const dts = (tNow - tr.t) / 1000;
          if (dts > 0.005) {
            tr.om = dts < 0.5 ? tr.om * 0.65 + clampAbs(angDiff(s.ang, tr.ang) / dts, 6) * 0.35 : 0;
            tr.t = tNow; tr.ang = s.ang;
          }
          tr.seen = tNow;
        }
        const toMe = Math.atan2(-dy, -dx);
        const sw = clampAbs(angDiff(toMe, s.ang), CFG.HEAD_SWERVE);
        const len = s.sct || 0, d = Math.hypot(dx, dy);
        const canBoost = len > CFG.ENEMY_BOOST_MIN_LEN && ev < CFG.NORMAL_V * 1.5 && d < CFG.ENEMY_BOOST_RANGE;
        const angs = leadAngs(s, dx, dy, st, sw);
        if (Math.abs(tr.om) > 0.3) angs.push(s.ang + clampAbs(tr.om * 0.5, 1));   // where its current turn takes it
        st.enemies.push({
          id: s.id, x: dx, y: dy, d, ang: s.ang, ca: Math.cos(s.ang), sa: Math.sin(s.ang), om: tr.om,
          w: (s.sc || 1) * 29, len, v: ev, vr: canBoost ? ev * CFG.ENEMY_BOOST_ASSUME : ev, pts,
          fast: ev > CFG.NORMAL_V * 1.5,                                // boosting right now
          near: pts.filter((p) => p[0] * p[0] + p[1] * p[1] < nr2),   // points a normal-range path can reach
          far: pts.filter((p) => p[0] * p[0] + p[1] * p[1] < far2),   // for ESCAPE's longer look
          angs, reach: d < CFG.REACH_RANGE,
          turn: CFG.TURN_RATE / Math.sqrt(Math.max(1, s.sc || 1)),
        });
      }
      if (++trackPrune % 300 === 0) for (const [id, tr] of tracks) if (tNow - tr.seen > 5000) tracks.delete(id);
      return st;
    }

    // ---------------- per-heading safety ----------------
    // Spatial grid of enemy body points, so each simulated step checks only nearby cells.
    // Each entry: x, y, squared collision radius, time the point disappears (tail timing).
    function buildGrid(st, margin, set, look) {
      let cs = 40;
      for (const e of st.enemies) cs = Math.max(cs, (st.w + e.w) / 2 + margin + CFG.BIG_MARGIN);
      const cells = new Map();
      for (const e of st.enemies) {
        const R = (st.w + e.w) / 2 + margin + (e.len > st.len * 2 ? CFG.BIG_MARGIN : 0), R2 = R * R;   // keep away from much bigger snakes (they coil small ones)
        for (const p of e[set]) {
          const k = (Math.floor(p[0] / cs) + 32768) * 65536 + Math.floor(p[1] / cs) + 32768;
          let c = cells.get(k);
          if (!c) cells.set(k, (c = []));
          c.push(p[0], p[1], R2, p[2]);
        }
      }
      const heads = [];
      for (const e of st.enemies) {
        const RT = (st.w + e.w) / 2 + margin, RH = RT + margin * 1.5;
        if (e.d > look + Math.max(e.v, e.vr) * CFG.HEAD_HORIZON + RH) continue;
        heads.push({ e, RH, RH2: RH * RH, RT2: RT * RT, ac: e.angs.map((a) => Math.cos(a)), as: e.angs.map((a) => Math.sin(a)) });
      }
      return { cs, cells, heads };
    }

    function gridHit(cells, cs, x, y, t) {
      const ix = Math.floor(x / cs), iy = Math.floor(y / cs);
      for (let gx = ix - 1; gx <= ix + 1; gx++) {
        for (let gy = iy - 1; gy <= iy + 1; gy++) {
          const c = cells.get((gx + 32768) * 65536 + gy + 32768);
          if (!c) continue;
          for (let j = 0; j < c.length; j += 4) {
            if (t < c[j + 3] && (c[j] - x) ** 2 + (c[j + 1] - y) ** 2 < c[j + 2]) return true;
          }
        }
      }
      return false;
    }

    // Can an enemy head (or the body it leaves behind) be at (x, y) at time t?
    // softId: the snake we are attacking; its "could turn and reach" zone is where we want to be, so only
    // its straight-ahead head and trail are checked.
    function headHit(hl, x, y, t, softId) {
      for (const h of hl) {
        const e = h.e, rx = x - e.x, ry = y - e.y, d2 = rx * rx + ry * ry;
        if (d2 > (Math.max(e.v, e.vr) * t + h.RH) ** 2) continue;
        if (e.reach && e.id !== softId) {   // close heads: any point they can turn to and reach after reacting
          const dist = Math.sqrt(d2) - h.RH, te = t - CFG.REACT;
          if (dist <= 0 || (te > 0 && dist <= e.vr * (te - Math.abs(angDiff(Math.atan2(ry, rx), e.ang)) / e.turn))) return true;
        }
        const ev = e.v * t;
        for (let q = 0; q < h.ac.length; q++) {
          const cq = h.ac[q], sq = h.as[q];
          if (CFG.TRAIL) {   // the stretch its head crosses before t is body by then
            const proj = rx * cq + ry * sq;
            if (proj > 0 && proj < ev - e.w) {
              const ox = rx - cq * proj, oy = ry - sq * proj;
              if (ox * ox + oy * oy < h.RT2) return true;
            }
          }
          const hx = rx - cq * ev, hy = ry - sq * ev;
          if (hx * hx + hy * hy < h.RH2) return true;
        }
      }
      return false;
    }

    // Simulates the real path: the snake turns toward theta at its max turn rate (an arc, not an instant
    // pivot; the first LATENCY seconds still follow the previous command), then goes straight.
    // clear: path length we can travel before touching a body or the edge
    // headT: earliest time an enemy head (or its fresh trail) may meet us on that path (Infinity if none)
    function analyseHeading(theta, st, margin, v = st.v, lookMult = 1, softId = null) {
      const look = Math.max(CFG.MIN_LOOK, st.v * CFG.LOOK_TIME) * lookMult;
      const dt = 0.05, steps = Math.ceil(look / (v * dt));
      const turn = (CFG.TURN_RATE / Math.sqrt(Math.max(1, st.sc))) * dt;
      const g = st.grd, rEdge = g * 0.98 - st.w, ox = st.x - g, oy = st.y - g;
      const set = lookMult > 1 ? 'far' : 'near';
      const gs = st._grids || (st._grids = {}), gk = set + margin;
      const G = gs[gk] || (gs[gk] = buildGrid(st, margin, set, look));
      let x = 0, y = 0, a = st.ang, clear = look, headT = Infinity;
      for (let i = 1; i <= steps; i++) {
        const t = i * dt;
        a += clampAbs(angDiff(t < CFG.LATENCY && lastTheta !== null ? lastTheta : theta, a), turn);
        x += Math.cos(a) * v * dt;
        y += Math.sin(a) * v * dt;
        if ((ox + x) ** 2 + (oy + y) ** 2 > rEdge * rEdge || gridHit(G.cells, G.cs, x, y, t)) {
          clear = Math.max(0, (i - 1) * v * dt);
          break;
        }
        if (headT === Infinity && t <= CFG.HEAD_HORIZON && headHit(G.heads, x, y, t, softId)) headT = t;
      }
      return { clear, look, headT };
    }

    // ---------------- objectives ----------------
    function foodScore(theta, st) {
      if (!st._fw) {
        const fw = (st._fw = []);
        for (const [dx, dy, sz] of st.foods) {
          const dist = Math.hypot(dx, dy) + 1, tMe = dist / st.v;
          let w = sz / dist ** 1.1;
          for (const e of st.enemies) {
            const ex = dx - e.x, ey = dy - e.y, dE = Math.hypot(ex, ey);
            if (dE < CFG.FOOD_NEAR_HEAD) { w *= sz >= CFG.FEED_BIG_SZ ? 0.6 : 0.25; break; }
            if (CFG.FOOD_RIVAL && dE < 700 && dE / e.v < tMe * CFG.FOOD_RIVAL_RATIO && ex * e.ca + ey * e.sa > 0.5 * dE) { w *= 0.4; break; }
          }
          fw.push(dx / dist, dy / dist, w);
        }
      }
      const cx = Math.cos(theta), cy = Math.sin(theta), fw = st._fw;
      let s = 0;
      for (let i = 0; i < fw.length; i += 3) {
        const al = fw[i] * cx + fw[i + 1] * cy;
        if (al <= 0.2) continue;
        const a2 = al * al;
        s += fw[i + 2] * a2 * a2;
      }
      return s * 120;
    }

    // FEAST: densest cluster of big pellets (dead-snake remains), value per distance
    // Food route planner: sum food value on a coarse grid (remains weigh more), then pick the spot whose
    // two-stop route (spot, then the best spot after it) gives the most food per second of travel.
    // Spots an enemy head reaches first, or that sit next to an enemy head, are discounted.
    function foodPlan(st, g) {
      const CS = CFG.PLAN_CELL, cells = new Map();
      for (const [dx, dy, sz] of st.foods) {
        const w = sz >= CFG.FEED_BIG_SZ ? sz * CFG.REMAINS_MULT : sz;
        const k = (Math.floor(dx / CS) + 512) * 1024 + Math.floor(dy / CS) + 512;
        let c = cells.get(k);
        if (!c) cells.set(k, (c = { v: 0, x: 0, y: 0 }));
        c.v += w; c.x += dx * w; c.y += dy * w;
      }
      const myTurn = CFG.TURN_RATE / Math.sqrt(Math.max(1, st.sc));
      const spots = [];
      for (const c of cells.values()) {
        if (c.v < 15) continue;
        const x = c.x / c.v, y = c.y / c.v, dist = Math.hypot(x, y);
        const t = dist / st.v + Math.abs(angDiff(Math.atan2(y, x), st.ang)) / myTurn;
        let v = c.v;
        for (const e of st.enemies) {
          const ex = x - e.x, ey = y - e.y, dE = Math.hypot(ex, ey);
          if (dE < CFG.FOOD_NEAR_HEAD) { v *= 0.35; break; }
          if (dE < 700 && dE / e.v < t * CFG.FOOD_RIVAL_RATIO && ex * e.ca + ey * e.sa > 0.5 * dE) { v *= 0.4; break; }
        }
        spots.push({ x, y, v, t });
      }
      if (!spots.length) return null;
      spots.sort((a, b) => b.v - a.v);
      const top = spots.slice(0, 24);
      let best = null;
      for (const a of top) {
        let next = 0;
        for (const b of top) {
          if (b === a) continue;
          const tab = Math.hypot(b.x - a.x, b.y - a.y) / st.v;
          next = Math.max(next, (b.v * 0.7) / (tab + 0.5));
        }
        const score = (a.v * (0.8 + 0.4 * g)) / (a.t + 0.3) + next * 0.5;
        if (!best || score > best.score) best = { x: a.x, y: a.y, v: a.v, score };
      }
      return best;
    }

    function findFeast(st, g) {
      const feastMin = CFG.FEAST_MIN * (1.4 - g);
      const big = [];
      for (const f of st.foods) if (f[2] >= CFG.FEED_BIG_SZ) big.push(f);
      if (big.length < 3) return null;
      const r2 = CFG.FEAST_CLUSTER_R ** 2, step = Math.max(1, Math.floor(big.length / 60));
      let best = null;
      for (let i = 0; i < big.length; i += step) {
        const sx = big[i][0], sy = big[i][1];
        let v = 0, cx = 0, cy = 0;
        for (const [x, y, sz] of big) if ((x - sx) ** 2 + (y - sy) ** 2 < r2) { v += sz; cx += x * sz; cy += y * sz; }
        if (v < feastMin) continue;
        cx /= v; cy /= v;
        const dist = Math.hypot(cx, cy);
        if (v < feastMin + dist * CFG.FEAST_PER_DIST) continue;
        let rival = false;   // another head already on it, or getting there first
        for (const e of st.enemies) {
          const ex = cx - e.x, ey = cy - e.y, dE = Math.hypot(ex, ey);
          if (dE < CFG.FEAST_RIVAL_R ||
              (CFG.FOOD_RIVAL && dE < 700 && dE / e.v < (dist / st.v) * 0.9 && ex * e.ca + ey * e.sa > 0.5 * dE)) { rival = true; break; }
        }
        if (rival) continue;
        if (st.len < CFG.FEAST_SAFE_LEN) {   // small snakes only eat remains with no bodies around them
          let crowded = false;
          for (const e of st.enemies) {
            for (const p of e.near) if ((p[0] - cx) ** 2 + (p[1] - cy) ** 2 < 40000) { crowded = true; break; }
            if (crowded) break;
          }
          if (crowded) continue;
        }
        const score = v / (dist + 200);
        if (!best || score > best.score) best = { x: cx, y: cy, dist, v, score };
      }
      return best;
    }

    // ATTACK strategies; every candidate is checked on the full path simulation and the best value wins.
    //   CUT       get just in front of its head before it gets there
    //   INTERCEPT meet its path further ahead (it keeps going straight), crossing in front of it
    //   SQUEEZE   we run alongside it with our head ahead of its head: turn across its nose
    //   ENCIRCLE  we are much longer: orbit its head so our body closes a ring around it
    let encircle = null;   // { id, side, until }: keep orbiting the same snake the same way
    function tryEncircle(st, e, analyse, g, now) {
      if (encircle && encircle.id !== e.id && now < encircle.until) return null;
      if (st.len < CFG.ENCIRCLE_MIN_LEN * (1.3 - 0.75 * g) || st.len < e.len * CFG.ENCIRCLE_SIZE_RATIO || e.d > 520) return null;
      const r = Math.max(110, e.w * 2 + st.w * 1.5);
      if (st.len * 42 * 0.85 < TAU * r) return null;            // body too short to close the ring (42 = segment spacing)
      const cx = e.x + e.ca * e.v * 0.3, cy = e.y + e.sa * e.v * 0.3;   // where its head will be in 0.3 s
      const d = Math.hypot(cx, cy), phi = Math.atan2(cy, cx);
      const side = encircle && encircle.id === e.id ? encircle.side : angDiff(st.ang, phi) >= 0 ? 1 : -1;
      const aim = phi + side * (Math.PI / 2 - 0.9 * clampAbs((d - r) / r, 1));   // tangent, bent inward when outside the ring
      const a = analyse(aim, st.v, 1, e.id);
      if (a.clear < st.w + st.v * 0.3 || a.headT < 0.6 - 0.2 * g) { if (encircle && encircle.id === e.id) encircle = null; return null; }
      encircle = { id: e.id, side, until: now + 1500 };
      return { aim, boost: false, strat: 'ENCIRCLE', target: [cx, cy], ring: r, value: ((e.len + 15) * killChance(st, e, cx, cy, 0.2)) / (d / st.v + 1.2) };
    }

    // Its head path for the next 1.6 s, following its current turn rate (the turn fades out over ~0.8 s).
    function predictPath(e) {
      const path = [], dt = 0.1;
      let x = e.x, y = e.y, a = e.ang;
      for (let k = 1; k <= 16; k++) {
        a += e.om * Math.exp(-(k * dt) / 0.8) * dt;
        x += Math.cos(a) * e.v * dt; y += Math.sin(a) * e.v * dt;
        path.push(x, y, a);
      }
      return path;
    }

    // Target choice: score = what the kill is worth x the chance it works / the time it takes, so a quick sure kill
    // beats a slow risky one. The current target keeps a bonus so we don't switch back and forth.
    let lastTargetId = null;
    function killChance(st, e, px, py, ratio) {
      let p = 0.95 - 0.3 * Math.min(1, Math.abs(e.om) / 2);   // turning snakes are hard to predict
      if (e.fast) p += 0.05;                                   // boosting snakes run straight and shrink
      for (const o of st.enemies) {                            // other heads near the kill point may steal it or hit us
        if (o !== e && Math.hypot(o.x - px, o.y - py) < 300) p *= 0.6;
      }
      return Math.max(0.05, p * (1 - 0.5 * ratio));
    }

    function findAttack(st, analyse, g) {
      const sizeMax = 1.4 + 1.5 * g, timing = 0.55 + 0.5 * g, range = CFG.ATTACK_RANGE * (0.8 + 0.5 * g);
      const canBoost = st.len > CFG.ATTACK_BOOST_MIN_LEN, myV = canBoost ? st.v * 2.2 : st.v;
      const myTurn = CFG.TURN_RATE / Math.sqrt(Math.max(1, st.sc));
      const now = performance.now();
      let best = null;
      let cur = null;
      const consider = (c) => {
        if (!c) return;
        c.id = cur.id;
        if (cur.id === lastTargetId) c.value *= 1.35;
        if (!best || c.value > best.value) best = c;
      };
      for (const e of st.enemies) {
        cur = e;
        if (e.d > range * 1.3) continue;
        consider(tryEncircle(st, e, analyse, g, now));
        if (e.d > range || e.len > st.len * sizeMax) continue;
        // CUT / INTERCEPT: earliest point on its predicted (curving) path where we can be first, crossing its nose
        const path = predictPath(e), lead = e.w + st.w * 0.5 + 30;
        for (let k = 0; k < 16; k++) {
          const tau = (k + 1) * 0.1, ha = path[k * 3 + 2];
          const px = path[k * 3] + Math.cos(ha) * lead, py = path[k * 3 + 1] + Math.sin(ha) * lead, dP = Math.hypot(px, py);
          const aim = Math.atan2(py, px), turnNeed = Math.abs(angDiff(aim, st.ang));
          if (turnNeed > 1.7) continue;                       // no U-turn attacks
          const tMe = dP / myV + (turnNeed / myTurn) * 0.5 + CFG.LATENCY;
          if (tMe > tau * timing) continue;
          const a = analyse(aim, st.v, 1, e.id);
          if (a.clear < Math.min(dP, a.look) * 0.9 || a.headT < tMe + 0.2) break;   // the earliest workable point is unsafe: skip this snake
          const ratio = tMe / tau;
          consider({ aim, boost: canBoost && ratio > 0.35, strat: tau <= 0.5 ? 'CUT' : 'INTERCEPT', target: [px, py],
            value: ((e.len + 15) * killChance(st, e, px, py, ratio)) / (tMe + 0.4) });
          break;
        }
        // SQUEEZE: same direction, our head ahead of its head and beside its path
        if (Math.abs(angDiff(e.ang, st.ang)) < 0.6 && canBoost) {
          const along = -(e.x * e.ca + e.y * e.sa);            // how far our head is ahead of its head, along its heading
          const lat = Math.abs(e.x * e.sa - e.y * e.ca);       // sideways distance from its path
          if (along > e.w * 0.5 && lat > (st.w + e.w) / 2 + 20 && lat < 350) {
            const lead = along + 150 + e.w;
            const px = e.x + e.ca * lead, py = e.y + e.sa * lead, dP = Math.hypot(px, py);
            const aim = Math.atan2(py, px);
            const a = analyse(aim, st.v, 1, e.id);
            if (a.clear >= Math.min(dP, a.look) * 0.9 && a.headT > dP / myV + 0.2) {
              const tMe = dP / myV;
              consider({ aim, boost: true, strat: 'SQUEEZE', target: [px, py], value: ((e.len + 15) * killChance(st, e, px, py, 0.3)) / (tMe + 0.4) });
            }
          }
        }
      }
      return best;
    }

    // ---------------- decision ----------------
    const marginFor = (st) => CFG.MARGIN + Math.min(40, st.len / 40) + (performance.now() - lastStallAt < 15000 ? CFG.LAG_MARGIN : 0);

    function decide(st) {
      const margin = marginFor(st);       // more careful when big
      const cache = new Map();
      const g = Math.max(0, Math.min(1, CFG.GREED));
      const analyse = (theta, v = st.v, lookMult = 1, softId = null) => {
        const k = Math.round(theta * 1000) + ':' + v.toFixed(0) + ':' + lookMult + ':' + softId;
        let r = cache.get(k);
        if (!r) cache.set(k, (r = analyseHeading(theta, st, margin, v, lookMult, softId)));
        return r;
      };
      const sticky = (theta) => (lastTheta === null ? 0 : Math.cos(angDiff(theta, lastTheta)));
      const now = performance.now();

      // --- per-heading safety ---
      const minClear = st.w + st.v * 0.35;
      const heads = [];
      let free = 0;
      const NH = costEma > 14 ? 24 : costEma > 8 || st.enemies.length > 8 ? 32 : CFG.HEADINGS;
      for (let i = 0; i < NH; i++) {
        const theta = st.ang + angDiff(-Math.PI + (i * TAU) / NH, st.ang);
        const a = analyse(theta);
        const safety = a.clear / a.look - (a.headT < Infinity ? 1.2 / (a.headT + 0.15) : 0);
        const ok = a.clear >= minClear && a.headT > 0.45;
        if (a.clear >= a.look * 0.6 && a.headT === Infinity) free++;
        heads.push({ theta, a, safety, ok });
      }
      const freeFrac = free / NH;
      const cur = analyse(st.ang);

      // --- threats: nearest head, nearest body gap, body closing speed, enclosure ---
      let near = null, nearD = Infinity, nb = Infinity;
      const bins = new Uint8Array(36), encR = 450 + st.w * 4, encR2 = encR * encR;
      let wrap = 0;                                   // largest coverage by a single snake
      for (const e of st.enemies) {
        const d = e.d - (st.w + e.w) / 2;
        if (d < nearD) { nearD = d; near = e; }
        const eb = new Uint8Array(36);
        for (const p of e.pts) {
          const d2 = p[0] * p[0] + p[1] * p[1];
          if (d2 < encR2) { const k = Math.floor(((Math.atan2(p[1], p[0]) + Math.PI) / TAU) * 36) % 36; bins[k] = 1; eb[k] = 1; }
          const gap = Math.sqrt(d2) - (st.w + e.w) / 2;
          if (gap < nb) nb = gap;
        }
        let ec = 0;
        for (const b of eb) ec += b;
        wrap = Math.max(wrap, ec / 36);
      }
      let cover = 0;
      for (const b of bins) cover += b;
      cover /= 36;
      // widest run of empty direction bins -> centre of the escape gap
      let gapLen = 0, gapStart = 0;
      for (let i = 0, run = 0, start = 0; i < 72; i++) {
        if (!bins[i % 36]) { if (run === 0) start = i; run++; if (run > gapLen && run <= 36) { gapLen = run; gapStart = start; } }
        else run = 0;
      }
      const gapAng = ((gapStart + gapLen / 2) / 36) * TAU - Math.PI;
      nbHist.push([now, nb]);
      while (nbHist.length && now - nbHist[0][0] > 300) nbHist.shift();
      const closing = nbHist.length > 2 && nb < 260 &&
        (nbHist[0][1] - nb) / ((now - nbHist[0][0]) / 1000 + 1e-3) > st.v * 0.6;
      const shadowed = near && nearD < CFG.SHADOW_DIST;
      const away = near ? Math.atan2(-near.y, -near.x) : 0;
      const enclosed = (cover >= CFG.ENCLOSE_COVER && (freeFrac < 0.35 || closing)) ||
        (wrap >= CFG.WRAP_COVER && cover >= CFG.WRAP_COVER);   // one snake circling us: leave early
      const curDanger = cur.clear < cur.look * 0.5 || cur.headT < 0.8 || shadowed || closing;
      const info = { freeFrac, cover, wrap, closing, rays: heads };

      const headAvoid = (theta) => {
        let p = 0;
        for (const e of st.enemies) {
          if (e.d > 450) continue;
          const c = Math.cos(angDiff(theta, Math.atan2(e.y, e.x)));
          if (c > 0) p += 1.2 * (1 - e.d / 450) * c * c;
        }
        return p;
      };

      // ESCAPE: encircled -> widest long-range gap, boost through it once lined up
      if (enclosed) {
        let best = null, bs = -Infinity;
        for (const h of heads) {
          const far = analyse(h.theta, st.v, CFG.ESCAPE_LOOK_MULT);
          const s = far.clear / far.look + 0.3 * h.safety + CFG.ESCAPE_STICKY * sticky(h.theta)
            - (h.a.headT < 0.45 ? 2 : 0)
            + (gapLen > 0 && gapLen < 36 ? 0.6 * Math.cos(angDiff(h.theta, gapAng)) : 0)
            - Math.abs(angDiff(h.theta, st.ang)) * 0.05 - headAvoid(h.theta);
          if (s > bs) { bs = s; best = h; }
        }
        if (best) return { theta: best.theta, boost: st.len > CFG.ESCAPE_BOOST_MIN_LEN, mode: 'ESCAPE', ...info };
      }

      // COIL: chased by heads (not enclosed by a body) and the coil path is clearly safe
      if (st.len >= CFG.COIL_MIN_LEN && !enclosed && !closing &&
          (freeFrac < CFG.COIL_FREE_FRAC || now < coilUntil)) {
        if (now >= coilUntil) {
          let L = 0, R = 0;
          for (const h of heads) { const d = angDiff(h.theta, st.ang); if (d > 0) R += h.safety; else L += h.safety; }
          coilSide = R >= L ? 1 : -1;
          coilUntil = now + 900;
        }
        const theta = st.ang + coilSide * 1.4;
        const a = analyse(theta);
        if (a.clear >= minClear * 1.5 && a.headT > 0.8) return { theta, boost: false, mode: 'COIL', ...info };
        coilUntil = 0;
      }

      const candidates = heads.filter((h) => h.ok);
      if (candidates.length === 0) {                       // nothing is safe: least-bad heading
        const h = heads.reduce((p, c) => (c.safety + CFG.STICKY * sticky(c.theta) > p.safety + CFG.STICKY * sticky(p.theta) ? c : p));
        return { theta: h.theta, boost: st.len > CFG.ESCAPE_BOOST_MIN_LEN, mode: 'PANIC', ...info };
      }

      const feast = findFeast(st, g);
      if (feast && !closing && cover < CFG.FEAST_MAX_COVER && now - lastStallAt > 15000) {
        const theta = Math.atan2(feast.y, feast.x);
        const a = analyse(theta);
        if (a.clear >= Math.min(feast.dist, a.look) * (lastMode === 'FEAST' ? 0.7 : 0.9) && a.headT > (curDanger ? 0.8 : 0.5) &&
            (!shadowed || nearD > CFG.SHADOW_DIST * 0.5)) {
          const boost = st.len > CFG.FEAST_BOOST_MIN_LEN && feast.dist > CFG.FEAST_BOOST_DIST && feast.dist < CFG.FEAST_BOOST_MAX_DIST &&
            feast.v >= CFG.FEAST_BOOST_V * (1.4 - g) && a.headT === Infinity;
          return { theta, boost, mode: 'FEAST', fv: Math.round(feast.v), fd: Math.round(feast.dist), target: [feast.x, feast.y], ...info };
        }
      }

      if (curDanger) {                                     // EVADE: safety first, then away from the threat
        let h = null, hs = -Infinity;
        for (const c of candidates) {
          const s = c.safety - headAvoid(c.theta) + (shadowed ? 0.6 * Math.cos(angDiff(c.theta, away)) : 0)
            + foodScore(c.theta, st) * 0.002 + CFG.STICKY * sticky(c.theta);
          if (s > hs) { hs = s; h = c; }
        }
        const threat = cur.headT < 1.0 || cur.clear < st.v * 0.6 || closing || (shadowed && nearD < CFG.SHADOW_DIST * 0.6);
        return { theta: h.theta, boost: st.len > CFG.ESCAPE_BOOST_MIN_LEN && threat && h.a.headT > 0.6, mode: 'EVADE', ...info };
      }

      const atk = findAttack(st, analyse, g);              // ATTACK
      lastTargetId = atk ? atk.id : null;
      if (atk) return { theta: atk.aim, boost: atk.boost, mode: 'ATTACK', strat: atk.strat, target: atk.target, ring: atk.ring, softId: atk.id, ...info };
      encircle = null;

      // FEED: food weighted by safety, small penalty for turning
      const rC = Math.hypot(st.x - st.grd, st.y - st.grd), outA = Math.atan2(st.y - st.grd, st.x - st.grd);
      const centreBias = (theta) => (rC < st.grd * CFG.CENTRE_AVOID_R
        ? CFG.CENTRE_AVOID_W * (1 - rC / (st.grd * CFG.CENTRE_AVOID_R)) * Math.cos(angDiff(theta, outA)) : 0);
      const plan = foodPlan(st, g);
      const planAng = plan ? Math.atan2(plan.y, plan.x) : 0;
      let best = null, bestScore = -Infinity;
      for (const h of candidates) {
        const s = foodScore(h.theta, st) * (0.6 + g) + h.safety * 6 * (1.4 - g) + centreBias(h.theta)
          - Math.abs(angDiff(h.theta, st.ang)) * 0.8 + CFG.STICKY * 10 * sticky(h.theta)
          + (plan ? CFG.PLAN_W * (0.6 + g) * Math.max(0, Math.cos(angDiff(h.theta, planAng))) : 0);
        if (s > bestScore) { bestScore = s; best = h; }
      }
      // target = the most attractive pellet along the chosen heading; boost only for a tight cluster of big pellets ahead
      let bigAhead = 0, target = null, tw = 0;
      const bx = Math.cos(best.theta), by = Math.sin(best.theta);
      for (const [dx, dy, sz] of st.foods) {
        const dist = Math.hypot(dx, dy), al = (dx * bx + dy * by) / (dist + 1);
        if (al < 0.8) continue;
        const w = (sz / (dist + 1) ** 1.1) * al ** 4;
        if (w > tw) { tw = w; target = [dx, dy]; }
        if (sz >= CFG.FEED_BIG_SZ && dist < 400 && al > 0.85) bigAhead += sz;
      }
      const boost = st.len > CFG.FEED_BOOST_MIN_LEN && bigAhead >= CFG.FEED_BOOST_FOOD * (1.4 - g) && best.a.clear >= best.a.look && best.a.headT === Infinity;
      // line to the planned spot when we are heading roughly there, else to the pellet we are about to take
      if (plan && Math.cos(angDiff(best.theta, planAng)) > 0.7) target = [plan.x, plan.y];
      return { theta: best.theta, boost, mode: 'FEED', target, ...info };
    }

    // Boost only when roughly lined up, and only if the path is clear at boost speed.
    function gateBoost(d, st) {
      if (!d.boost) return d;
      const margin = marginFor(st);
      const urgent = d.mode === 'ESCAPE' || d.mode === 'PANIC' || d.mode === 'EVADE';
      if (Math.abs(angDiff(d.theta, st.ang)) > (urgent ? CFG.URGENT_MAX_TURN : CFG.BOOST_MAX_TURN)) return { ...d, boost: false };
      const vb = st.v * CFG.BOOST_SPEED_MULT;
      const a = analyseHeading(d.theta, st, margin, vb, 1, d.softId);
      if (urgent) {
        const n = analyseHeading(d.theta, st, margin, st.v, 1);
        return a.clear >= st.w * (d.closing ? 0.9 : 1.5) && (a.headT >= 0.3 || a.headT >= n.headT) ? d : { ...d, boost: false };
      }
      const need = Math.min(a.look, vb * 0.5);
      if (a.clear < need || a.headT < 0.4) return { ...d, boost: false };
      return d;
    }

    // How the last game ended, from the last tick before death.
    function deathCause(s) {
      if (!s) return 'unknown';
      if (s.lag) return 'lag';
      if (s.edge < 80) return 'edge';
      if (s.cover >= CFG.ENCLOSE_COVER) return 'encircled';
      if (s.nh < 250 && s.nh - s.nb < 80) return 'cutoff';   // the closest thing was a head or right next to it
      return 'body';
    }

    // ---------------- overlay ----------------
    const ov = document.createElement('canvas');
    ov.style.cssText = 'position:fixed;left:0;top:0;z-index:99998;pointer-events:none';
    document.body.appendChild(ov);
    let overlayOn = CFG.OVERLAY, targetLineOn = CFG.TARGET_LINE, ovDirty = false, mcBox = null, mcBoxAt = 0;
    const ctx2d = () => (typeof ov.getContext === 'function' ? ov.getContext('2d') : null);
    function clearOverlay() {
      if (!ovDirty) return;
      const c = ctx2d();
      if (c) c.clearRect(0, 0, ov.width, ov.height);
      ovDirty = false;
    }
    // world -> screen uses the game's own camera (view_xx/view_yy, zoom gsc, half-screen mww2/mhh2)
    const TARGET_COLOR = { FEED: '#3f6', FEAST: '#0ef', ATTACK: '#f33' };
    function drawOverlay(st, d) {
      const line = targetLineOn && d.target && TARGET_COLOR[d.mode];
      if (!overlayOn && !line) { clearOverlay(); return; }
      const c = ctx2d();
      if (!c || typeof window.gsc !== 'number' || typeof window.view_xx !== 'number' || typeof window.view_yy !== 'number') return;
      // the game draws at mww2 + (x - view_xx) * gsc on its canvas (mc, mww x mhh), then CSS-scales that canvas;
      // map through the canvas's on-screen box (refreshed every second) so the overlay lands on the right pixels
      const W = window.innerWidth, H = window.innerHeight;
      if (ov.width !== W || ov.height !== H) { ov.width = W; ov.height = H; }
      c.clearRect(0, 0, W, H);
      ovDirty = true;
      const now = performance.now();
      if (!mcBox || now - mcBoxAt > 1000) {
        mcBoxAt = now;
        const mc = window.mc, b = mc && mc.getBoundingClientRect ? mc.getBoundingClientRect() : null;
        const mw = window.mww || (mc && mc.width) || W;
        mcBox = b && b.width ? { x: b.left, y: b.top, k: b.width / mw } : { x: 0, y: 0, k: 1 };
      }
      const s = window.gsc * mcBox.k;
      const cx = mcBox.x + ((typeof window.mww2 === 'number' ? window.mww2 : W / 2) + (st.x - window.view_xx) * window.gsc) * mcBox.k;
      const cy = mcBox.y + ((typeof window.mhh2 === 'number' ? window.mhh2 : H / 2) + (st.y - window.view_yy) * window.gsc) * mcBox.k;
      if (overlayOn) {
        c.lineWidth = 2;
        for (const h of d.rays || []) {
          const L = Math.max(8, h.a.clear) * s;
          c.strokeStyle = !h.ok ? 'rgba(255,60,60,.7)' : h.a.headT < Infinity ? 'rgba(255,170,0,.7)' : 'rgba(60,255,90,.5)';
          c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(h.theta) * L, cy + Math.sin(h.theta) * L); c.stroke();
        }
        c.lineWidth = 4;
        c.strokeStyle = d.boost ? '#ff0' : '#fff';
        c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(d.theta) * 220 * s, cy + Math.sin(d.theta) * 220 * s); c.stroke();
      }
      if (line) {   // a bare line from our head to the target, plus a ring for ENCIRCLE
        const tx = cx + d.target[0] * s, ty = cy + d.target[1] * s;
        c.strokeStyle = line; c.lineWidth = d.mode === 'ATTACK' ? 3 : 2;
        c.setLineDash(d.mode === 'FEED' ? [6, 6] : []);
        c.beginPath(); c.moveTo(cx, cy); c.lineTo(tx, ty); c.stroke();
        c.setLineDash([]);
        c.beginPath(); c.arc(tx, ty, d.ring ? d.ring * s : 10, 0, TAU); c.stroke();
        if (d.strat) { c.fillStyle = line; c.font = 'bold 13px monospace'; c.fillText(d.strat, tx + 12, ty - 12); }
      }
    }

    const noop = function () {};
    const savedMouse = typeof window.onmousemove === 'function' ? window.onmousemove : noop;
    const setMouse = (on) => { window.onmousemove = on ? savedMouse : noop; };
    setMouse(false);

    // ---------------- stats ----------------
    // per-game results persist in localStorage so traces survive a reload / closed tab
    const LS_KEY = 'slitherBotStats';
    let stats = { games: [], best: 0 };
    try { const sv = JSON.parse(localStorage.getItem(LS_KEY)); if (sv && Array.isArray(sv.games)) stats = sv; } catch (e) { /* no storage */ }
    const saveStats = () => { try { stats.games = stats.games.slice(-40); localStorage.setItem(LS_KEY, JSON.stringify(stats)); } catch (e) { /* no storage */ } };
    let enabled = true, wasPlaying = false, gameBest = 0, gameRank = 0, gameKills = 0, gameStart = 0, deadSince = 0;
    const modeTime = { FEED: 0, FEAST: 0, EVADE: 0, PANIC: 0, ATTACK: 0, COIL: 0, ESCAPE: 0 };
    let boostMs = 0, ticks = 0, slowTicks = 0;
    // per-game data for tuning: mode time, boost time, length timeline, length gained per mode
    let gMode = {}, gGain = {}, gBoost = 0, timeline = [], lastLen = 0, lastSample = 0, snap = null;
    const MODE_CODE = { FEED: 'F', FEAST: 'K', EVADE: 'E', PANIC: 'P', ATTACK: 'A', COIL: 'C', ESCAPE: 'X' };
    let fEp = null;
    const feasts = [];
    let hookedWs = null, lastNetMsg = 0, netOutages = 0, netSilence = 0;
    let lastXY = null, frozenMs = 0, stalls = 0, maxStall = 0;
    const trace = [];   // "mode boost nearestBody nearestHead myWidth turn distFromCentre cover% free% wrap% | headBearing headAimOff headLen headSpeedRatio myAng myLen"

    // Frame pump: Chrome throttles requestAnimationFrame to ~1 fps when the window is covered or minimized.
    // The game moves, steers and sends input only in its rAF loop (oef), so when frames stop we run it ourselves.
    let lastFrame = performance.now(), pumped = 0, rafOn = true;
    const frameWatch = () => { lastFrame = performance.now(); if (rafOn) requestAnimationFrame(frameWatch); };
    requestAnimationFrame(frameWatch);
    const pumpFrame = () => {
      if (typeof window.oef !== 'function' || performance.now() - lastFrame < 70) return;
      window.no_raf = true;
      try { window.oef(); pumped++; } catch (e) { /* ignore */ } finally { window.no_raf = false; }
    };

    // ---------------- loop ----------------
    // Tick scheduling: a covered/minimized window also gets its timers clamped to ~1/s, so besides setInterval the
    // tick also runs from WebSocket messages and a Web Worker timer (neither is throttled); lastTickAt dedupes them.
    let lastTickAt = 0, wsTicks = 0, workerTicks = 0, stopped = false;
    const maybeTick = () => { if (!stopped && performance.now() - lastTickAt >= CFG.TICK_MS - 4) { tick(); return true; } return false; };
    const tick = () => {
      const tNow = performance.now();
      const dtMs = lastTickAt ? Math.min(250, Math.max(0, tNow - lastTickAt)) : CFG.TICK_MS;
      lastTickAt = tNow;
      pumpFrame();
      if (!enabled) { hudOff(); clearOverlay(); return; }
      const st = readState();
      if (!st) {
        if (wasPlaying) {
          const cause = deathCause(snap);
          stats.games.push({ ver: VERSION, len: gameBest, bestRank: gameRank || null, kills: gameKills, secs: Math.round((tNow - gameStart) / 1000), cause,
            trace: trace.slice(-100), at: new Date().toISOString(),
            modeMs: gMode, gainByMode: gGain, boostMs: gBoost, timeline, stalls, maxStall, frozenAtDeath: frozenMs, netOutages,
            netSilenceAtDeath: Math.round(netSilence) });
          netOutages = 0; stalls = 0; maxStall = 0; frozenMs = 0; snap = null; lastXY = null; fEp = null;
          saveStats();
          console.log('[slitherBot] died — length', gameBest, 'kills', gameKills, 'cause', cause);
          wasPlaying = false; deadSince = tNow;
        }
        if (!deadSince) deadSince = tNow;     // loaded on a menu/death screen
        if (CFG.AUTO_RESPAWN && !window.playing && tNow - deadSince > 2500) {
          const btn = document.querySelector('#playh .btnt, .btnt');
          if (btn && btn.offsetParent !== null) { btn.click(); deadSince = tNow + 3000; }
        }
        clearOverlay();
        hudWaiting();
        return;
      }
      if (!wasPlaying) {
        wasPlaying = true; gameBest = 0; gameRank = 0; gameKills = 0; gameStart = tNow; trace.length = 0;
        gMode = {}; gGain = {}; gBoost = 0; timeline = []; lastLen = st.len; lastSample = 0;
      }

      if (window.ws && window.ws !== hookedWs) {
        hookedWs = window.ws;
        hookedWs.addEventListener('message', () => { lastNetMsg = performance.now(); if (maybeTick()) wsTicks++; });
        lastNetMsg = tNow;
      }
      const prevSilence = netSilence;
      netSilence = tNow - lastNetMsg;
      if (netSilence > 250) { lastStallAt = tNow; if (prevSilence <= 250) netOutages++; }
      const moved = lastXY ? Math.hypot(st.x - lastXY[0], st.y - lastXY[1]) : 99;
      lastXY = [st.x, st.y];
      if (moved < ((st.v * dtMs) / 1000) * 0.35) frozenMs += dtMs;
      else { if (frozenMs >= 150) { stalls++; maxStall = Math.max(maxStall, frozenMs); } frozenMs = 0; }
      if (frozenMs >= 400 || (frozenMs >= 150 && netSilence > 150)) lastStallAt = tNow;

      const t0 = performance.now();
      const d = gateBoost(decide(st), st);
      lastTheta = d.theta; lastMode = d.mode;
      const cost = performance.now() - t0;
      costEma = costEma * 0.9 + cost * 0.1;
      ticks++;
      if (cost > CFG.TICK_MS) slowTicks++;
      window.xm = Math.cos(d.theta) * 150;
      window.ym = Math.sin(d.theta) * 150;
      if (window.setAcceleration) window.setAcceleration(d.boost ? 1 : 0);
      if (d.boost) boostMs += dtMs;
      drawOverlay(st, d);

      // death recorder: nearest enemy body point / head, and what we decided
      let nb = Infinity, nh = Infinity, ne = null;
      for (const e of st.enemies) {
        if (e.d < nh) { nh = e.d; ne = e; }
        for (const p of e.pts) nb = Math.min(nb, Math.hypot(p[0], p[1]));
      }
      const rC = Math.hypot(st.x - st.grd, st.y - st.grd);
      snap = { nb, nh, cover: d.cover, edge: st.grd * 0.98 - rC - st.w / 2, lag: frozenMs >= 150 || netSilence > 250 };
      // nearest head: bearing relative to our heading, its heading relative to pointing straight at us, its length, speed ratio
      const hb = ne ? +angDiff(Math.atan2(ne.y, ne.x), st.ang).toFixed(2) : 0;
      const ha = ne ? +angDiff(ne.ang, Math.atan2(-ne.y, -ne.x)).toFixed(2) : 0;
      const hl = ne ? ne.len : 0, hv = ne ? Math.round((ne.v / st.v) * 10) / 10 : 0;
      trace.push([MODE_CODE[d.mode], d.boost ? 1 : 0, Math.round(nb), Math.round(nh), Math.round(st.w),
        +angDiff(d.theta, st.ang).toFixed(2), Math.round(rC),
        Math.round(d.cover * 100), Math.round(d.freeFrac * 100), Math.round(d.wrap * 100),
        '|', hb, ha, hl, hv, st.ang.toFixed(2), Math.round(st.len), frozenMs ? 'FROZEN' + frozenMs : '',
        netSilence > 150 ? 'NET' + Math.round(netSilence) : ''].join(' '));
      if (trace.length > 120) trace.shift();
      // feast episodes: value/distance at start, closest approach, boost spent, length gained
      if (d.mode === 'FEAST' && !fEp) fEp = { v: d.fv, d: d.fd, len: st.len, t: tNow, boost: 0, minD: d.fd };
      if (fEp && d.mode === 'FEAST') { fEp.minD = Math.min(fEp.minD, d.fd); if (d.boost) fEp.boost += dtMs; fEp.lastT = tNow; }
      if (fEp && d.mode !== 'FEAST' && tNow - fEp.lastT > 1500) {
        feasts.push({ v: fEp.v, d: fEp.d, minD: fEp.minD, ms: Math.round(fEp.lastT - fEp.t), boost: fEp.boost, gain: st.len - fEp.len, endMode: d.mode });
        if (feasts.length > 40) feasts.shift();
        fEp = null;
      }
      modeTime[d.mode] = (modeTime[d.mode] || 0) + dtMs;
      gMode[d.mode] = (gMode[d.mode] || 0) + dtMs;
      if (d.boost) gBoost += dtMs;
      if (st.len !== lastLen) { gGain[d.mode] = (gGain[d.mode] || 0) + (st.len - lastLen); lastLen = st.len; }
      if (tNow - lastSample > 10000) { lastSample = tNow; timeline.push(st.len); }
      gameBest = Math.max(gameBest, st.score); gameKills = st.kills;
      if (st.rank > 0 && (!gameRank || st.rank < gameRank)) gameRank = st.rank;
      stats.best = Math.max(stats.best, gameBest);
      hudPlaying(st, d);
    };

    // ---------------- control panel: live HUD + sliders ----------------
    // Sliders change CFG live and are saved in localStorage (slitherBotCfg); Defaults restores them.
    // H (or a click on the title bar) folds the panel. Mouse and keys inside the panel never reach the game.
    const SLIDERS = [
      { k: 'GREED', label: 'Greed', min: 0, max: 1, step: 0.05, tip: '0 = safest, 1 = reckless (food and attacks over margin)' },
      { k: 'MARGIN', label: 'Safety margin', min: 0, max: 40, step: 1, tip: 'extra distance kept from bodies' },
      { k: 'LOOK_TIME', label: 'Look ahead (s)', min: 0.8, max: 2.5, step: 0.1, tip: 'seconds of path checked for bodies' },
      { k: 'HEAD_HORIZON', label: 'Head predict (s)', min: 0.6, max: 2, step: 0.1, tip: 'seconds enemy heads are predicted' },
      { k: 'ENEMY_BOOST_ASSUME', label: 'Enemy boost fear', min: 1, max: 2.2, step: 0.05, tip: 'how much faster a close enemy may suddenly get' },
      { k: 'ATTACK_RANGE', label: 'Attack range', min: 0, max: 1000, step: 25, tip: '0 = never attack' },
      { k: 'PLAN_W', label: 'Food route pull', min: 0, max: 20, step: 1, tip: 'pull toward the planned food spot' },
      { k: 'REMAINS_MULT', label: 'Remains priority', min: 1, max: 4, step: 0.1, tip: 'dead-snake food weight in the route plan' },
    ];
    const CFG_KEY = 'slitherBotCfg', DEFAULTS = { AUTO_RESPAWN: CFG.AUTO_RESPAWN };
    for (const s of SLIDERS) DEFAULTS[s.k] = CFG[s.k];
    try {
      const sv = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
      if (sv) for (const k in DEFAULTS) if (typeof sv[k] === typeof DEFAULTS[k]) CFG[k] = sv[k];
    } catch (e) { /* no storage */ }
    const saveCfg = () => { try { const o = {}; for (const k in DEFAULTS) o[k] = CFG[k]; localStorage.setItem(CFG_KEY, JSON.stringify(o)); } catch (e) { /* no storage */ } };

    const MODE_COLOR = { FEED: '#1f9d55', FEAST: '#0a9fbb', ATTACK: '#d03030', EVADE: '#d98200', ESCAPE: '#ff5a1f', COIL: '#8a5cf6', PANIC: '#d0248f' };
    const style = document.createElement('style');
    style.textContent = `
  #sbot{position:fixed;top:10px;left:10px;z-index:99999;width:268px;font:12px/1.4 Consolas,ui-monospace,monospace;color:#cfe9d8;
   background:rgba(8,12,18,.82);border:1px solid rgba(80,255,140,.22);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.5);user-select:none}
  #sbot *{box-sizing:border-box}
  #sbot .hd{display:flex;align-items:center;gap:7px;padding:7px 10px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,.07)}
  #sbot .dot{width:9px;height:9px;border-radius:50%;flex:none}
  #sbot .mode{font-weight:700;padding:1px 7px;border-radius:5px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:130px}
  #sbot .mode.boost{box-shadow:0 0 0 2px #ffd400 inset}
  #sbot .ver{margin-left:auto;opacity:.55}
  #sbot .bd{padding:7px 10px 9px}
  #sbot .row{display:flex;justify-content:space-between;gap:6px}
  #sbot .big{font-size:19px;font-weight:700;color:#fff}
  #sbot .dim{opacity:.6;font-size:11px}
  #sbot b{color:#fff;font-weight:600}
  #sbot .bar{height:5px;background:rgba(255,255,255,.09);border-radius:3px;overflow:hidden;margin:2px 0 4px}
  #sbot .bar i{display:block;height:100%;width:0;transition:width .15s}
  #sbot .note{margin-top:4px;opacity:.75;font-size:11px;min-height:15px}
  #sbot .sec{margin-top:7px;padding-top:6px;border-top:1px solid rgba(255,255,255,.07)}
  #sbot summary{cursor:pointer;opacity:.8}
  #sbot label.sl{display:block;margin-top:4px}
  #sbot label.sl span{float:right;color:#fff}
  #sbot input[type=range]{width:100%;margin:1px 0 0;accent-color:#3fd07a;cursor:pointer}
  #sbot .tg{display:grid;grid-template-columns:1fr 1fr;gap:3px 8px}
  #sbot .tg label{cursor:pointer}
  #sbot .btns{display:flex;gap:6px}
  #sbot button{flex:1;background:#17241c;color:#cfe9d8;border:1px solid rgba(80,255,140,.3);border-radius:6px;padding:3px 0;font:inherit;cursor:pointer}
  #sbot button:hover{background:#1f3326}
  #sbot.min .bd{display:none}`;
    document.head.appendChild(style);
    const panel = document.createElement('div');
    panel.id = 'sbot';
    panel.innerHTML = `
  <div class="hd" title="click or H to fold"><span class="dot"></span><b>slitherBot</b><span class="mode">-</span><span class="ver">v${VERSION}</span></div>
  <div class="bd">
   <div class="row"><span class="big" data-f="len">-</span><span class="big" data-f="rank">-</span></div>
   <div class="row dim"><span>length</span><span>rank</span></div>
   <div class="row" style="margin-top:4px"><span>kills <b data-f="kills">0</b></span><span>best <b data-f="best">0</b></span><span>avg <b data-f="avg">-</b></span></div>
   <div class="row" style="margin-top:4px"><span>free way</span><span data-f="freeT">-</span></div><div class="bar"><i data-f="free" style="background:#3fd07a"></i></div>
   <div class="row"><span>surrounded</span><span data-f="coverT">-</span></div><div class="bar"><i data-f="cover" style="background:#ff9a1f"></i></div>
   <div class="row dim"><span>enemies <b data-f="en">0</b></span><span>food <b data-f="food">0</b></span><span><b data-f="ms">0</b> ms/tick</span></div>
   <div class="note" data-f="note"></div>
   <details class="sec" open><summary>Tuning</summary><div data-f="sliders"></div></details>
   <div class="sec tg">
    <label title="B"><input type="checkbox" data-t="bot"> Bot (B)</label><label title="target line"><input type="checkbox" data-t="line"> Target (T)</label>
    <label title="danger rays"><input type="checkbox" data-t="ov"> Rays (V)</label><label title="auto respawn"><input type="checkbox" data-t="resp"> Respawn</label>
   </div>
   <div class="sec btns"><button data-b="def">Defaults</button><button data-b="rep">Report</button><button data-b="clr">Clear stats</button></div>
  </div>`;
    document.body.appendChild(panel);
    for (const ev of ['mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'wheel', 'contextmenu', 'keydown', 'keyup',
      'pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend']) panel.addEventListener(ev, (e) => e.stopPropagation());
    const F = {}, TG = {};
    for (const n of ['len', 'rank', 'kills', 'best', 'avg', 'freeT', 'free', 'coverT', 'cover', 'en', 'food', 'ms', 'note', 'sliders']) F[n] = panel.querySelector(`[data-f=${n}]`);
    for (const n of ['bot', 'line', 'ov', 'resp']) TG[n] = panel.querySelector(`[data-t=${n}]`);
    const modeEl = panel.querySelector('.mode'), dotEl = panel.querySelector('.dot');
    const sliderShow = {};
    for (const s of SLIDERS) {
      const lab = document.createElement('label');
      lab.className = 'sl'; lab.title = s.tip;
      lab.innerHTML = `${s.label}<span></span><input type="range" min="${s.min}" max="${s.max}" step="${s.step}">`;
      const inp = lab.querySelector('input'), val = lab.querySelector('span');
      const show = () => { inp.value = CFG[s.k]; val.textContent = (+CFG[s.k]).toFixed(s.step < 1 ? 2 : 0); };
      inp.addEventListener('input', () => { CFG[s.k] = +inp.value; show(); saveCfg(); });
      inp.addEventListener('change', () => inp.blur());   // give the keys back to the game
      sliderShow[s.k] = show;
      show();
      F.sliders.appendChild(lab);
    }
    const setEnabled = (on) => {
      enabled = on; setMouse(!on);
      if (!on && window.setAcceleration) window.setAcceleration(0);
      syncToggles();
    };
    function syncToggles() {
      TG.bot.checked = enabled; TG.ov.checked = overlayOn; TG.line.checked = targetLineOn; TG.resp.checked = CFG.AUTO_RESPAWN;
      dotEl.style.background = enabled ? '#3fd07a' : '#ff4d4d';
    }
    TG.bot.addEventListener('change', () => setEnabled(TG.bot.checked));
    TG.ov.addEventListener('change', () => { overlayOn = TG.ov.checked; clearOverlay(); });
    TG.line.addEventListener('change', () => { targetLineOn = TG.line.checked; clearOverlay(); });
    TG.resp.addEventListener('change', () => { CFG.AUTO_RESPAWN = TG.resp.checked; saveCfg(); });
    for (const el of Object.values(TG)) el.addEventListener('change', () => el.blur());
    panel.querySelector('.hd').addEventListener('click', () => panel.classList.toggle('min'));
    panel.querySelector('[data-b=def]').addEventListener('click', (e) => {
      for (const k in DEFAULTS) CFG[k] = DEFAULTS[k];
      for (const k in sliderShow) sliderShow[k]();
      saveCfg(); syncToggles(); e.target.blur();
    });
    panel.querySelector('[data-b=rep]').addEventListener('click', (e) => {
      const r = window.slitherBot.report();
      F.note.textContent = r ? `report: ${r.all.games} games, avg ${r.all.avgLen}, best ${r.all.best} (table in console)` : 'no games saved yet';
      noteHoldUntil = performance.now() + 6000; e.target.blur();
    });
    let clearArmed = 0;
    panel.querySelector('[data-b=clr]').addEventListener('click', (e) => {   // two clicks within 3 s, no blocking dialog
      const b = e.target;
      if (performance.now() - clearArmed < 3000) { window.slitherBot.clearStats(); b.textContent = 'Cleared'; clearArmed = 0; avgCache = -1; }
      else { clearArmed = performance.now(); b.textContent = 'Sure?'; }
      setTimeout(() => { b.textContent = 'Clear stats'; }, 3000);
      b.blur();
    });
    syncToggles();

    let lastHud = 0, noteHoldUntil = 0, avgCache = -1, avgText = '-', lastModeText = '';
    const hudDue = () => { const n = performance.now(); if (n - lastHud < 100) return false; lastHud = n; return true; };   // 10 updates/s
    const setText = (el, v) => { v = String(v); if (el.textContent !== v) el.textContent = v; };
    function setMode(text, color, boost) {
      if (text !== lastModeText) { modeEl.textContent = text; modeEl.style.background = color; lastModeText = text; }
      modeEl.classList.toggle('boost', !!boost);
    }
    function hudGames() {
      const g = stats.games;
      if (avgCache !== g.length) { avgCache = g.length; avgText = g.length ? String(Math.round(g.reduce((a, b) => a + b.len, 0) / g.length)) : '-'; }
      setText(F.best, stats.best); setText(F.avg, avgText);
      if (performance.now() > noteHoldUntil) {
        const last = g[g.length - 1];
        setText(F.note, last ? `last game: ${last.len} long, ${last.secs}s, ${last.cause || '?'}  (${g.length} saved)` : 'no games saved yet');
      }
    }
    function hudOff() {
      if (!hudDue()) return;
      setMode('OFF: you steer', '#555', false); syncToggles(); hudGames();
    }
    function hudWaiting() {
      if (!hudDue()) return;
      setMode('WAITING', '#3b4a5a', false); hudGames();
    }
    function hudPlaying(st, d) {
      if (!hudDue()) return;
      setMode(d.strat ? 'ATTACK ' + d.strat : d.mode, MODE_COLOR[d.mode] || '#3b4a5a', d.boost);
      setText(F.len, st.score);
      setText(F.rank, st.rank ? `#${st.rank}/${st.count}` : '-');
      setText(F.kills, st.kills);
      const fr = Math.round(d.freeFrac * 100), cv = Math.round(d.cover * 100);
      setText(F.freeT, fr + '%'); F.free.style.width = fr + '%';
      setText(F.coverT, cv + '%'); F.cover.style.width = cv + '%';
      setText(F.en, st.enemies.length); setText(F.food, st.foods.length); setText(F.ms, costEma.toFixed(1));
      hudGames();
    }

    const timer = setInterval(maybeTick, CFG.TICK_MS);
    let worker = null;
    try {
      const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${CFG.TICK_MS});`], { type: 'text/javascript' }));
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = () => { if (maybeTick()) workerTicks++; };
    } catch (e) { worker = null; }

    const onKey = (e) => {
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;   // typing a nickname
      const k = (e.key || '').toLowerCase();
      if (k === 'b') setEnabled(!enabled);
      else if (k === 'v') { overlayOn = !overlayOn; clearOverlay(); syncToggles(); }
      else if (k === 't') { targetLineOn = !targetLineOn; clearOverlay(); syncToggles(); }
      else if (k === 'h') panel.classList.toggle('min');
    };
    document.addEventListener('keydown', onKey);

    window.slitherBot = {
      version: VERSION, cfg: CFG, stats, modeTime, feasts,
      get game() { return { modeMs: gMode, gainByMode: gGain, boostMs: gBoost, timeline }; },   // current game's tuning data
      report() {
        const g = stats.games;
        if (!g.length) { console.log('[slitherBot] no games saved yet'); return null; }
        const sum = (list) => {
          const lens = list.map((x) => x.len).sort((a, b) => a - b);
          const causes = {};
          for (const x of list) causes[x.cause || 'unknown'] = (causes[x.cause || 'unknown'] || 0) + 1;
          return {
            games: list.length, best: lens[lens.length - 1],
            avgLen: Math.round(lens.reduce((a, b) => a + b, 0) / lens.length), medianLen: lens[lens.length >> 1],
            avgSecs: Math.round(list.reduce((a, b) => a + (b.secs || 0), 0) / list.length),
            avgKills: +(list.reduce((a, b) => a + (b.kills || 0), 0) / list.length).toFixed(1), causes,
          };
        };
        const byVersion = {};
        for (const x of g) (byVersion[x.ver || 'old'] = byVersion[x.ver || 'old'] || []).push(x);
        const out = { all: sum(g) };
        for (const v of Object.keys(byVersion)) out['v' + v] = sum(byVersion[v]);
        console.table(Object.fromEntries(Object.entries(out).map(([k, s]) => [k, { games: s.games, best: s.best, avgLen: s.avgLen, medianLen: s.medianLen, avgSecs: s.avgSecs, avgKills: s.avgKills }])));
        return out;
      },
      clearStats() { stats.games.length = 0; stats.best = 0; saveStats(); },
      get boostMs() { return boostMs; },
      get perf() { return { ticks, slowTicks, costEma: +costEma.toFixed(1), pumped, wsTicks, workerTicks, worker: !!worker }; },
      stop() {
        clearInterval(timer); rafOn = false; if (worker) worker.terminate(); stopped = true;
        document.removeEventListener('keydown', onKey);
        setMouse(true); if (window.setAcceleration) window.setAcceleration(0);
        panel.remove(); style.remove(); ov.remove(); delete window.slitherBot;
      },
    };
    console.log('[slitherBot v' + VERSION + '] running — B toggles, V overlay, T target line, slitherBot.report(), slitherBot.stop() quits');
  })();

}
