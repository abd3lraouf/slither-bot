# slitherBot

An autopilot for [slither.io](http://slither.io) that runs in the browser: as a Tampermonkey / Violentmonkey
userscript, or pasted into the DevTools console. It reads the game's own state and steers by writing the
same mouse target the game reads, so it needs nothing but the page.

## Install

**Userscript (starts with every game):**

1. Install [Tampermonkey](https://www.tampermonkey.net/) or Violentmonkey.
2. Open [`slither-bot.user.js`](https://raw.githubusercontent.com/abd3lraouf/slither-bot/main/slither-bot.user.js) and confirm the install.
3. Open http://slither.io. The panel appears top-left and the bot clicks Play by itself.

**Console (one session):** copy [`slither_bot_console.js`](slither_bot_console.js), paste it into the DevTools console on
the game page and press Enter. Pasting another version stops the running one first and keeps the saved games.

## Controls

| Key | Does |
| --- | --- |
| `B` | bot on / off (off = you steer with the mouse) |
| `T` | target line: green food, cyan dead-snake remains, red attack with the strategy name |
| `V` | danger rays: every checked heading, green free, orange an enemy head may get there, red blocked |
| `H` | fold / unfold the panel |

The panel shows length, rank, kills, best and average length, how free the way ahead is, how surrounded the
snake is, enemies and food in view, and the decision time per tick. Its sliders change settings live and are
remembered in the browser:

| Slider | Effect |
| --- | --- |
| Greed | 0 = safest, 1 = reckless. 0.4 is the tuned balance. The hard safety rule (never take a heading an enemy head can reach in under 0.45 s) does not change |
| Safety margin | extra distance kept from bodies |
| Look ahead | seconds of path checked for bodies |
| Head predict | seconds enemy heads are predicted |
| Enemy boost fear | how much faster a close enemy may suddenly get |
| Attack range | 0 turns attacks off |
| Food route pull | how strongly the snake follows the planned food route |
| Remains priority | weight of dead-snake food in the route plan |

Console helpers: `slitherBot.report()` (results per version), `slitherBot.stats`, `slitherBot.cfg` (every setting),
`slitherBot.clearStats()`, `slitherBot.stop()`.

## How it decides

Every 30 ms it simulates 24 to 48 headings as real turning arcs (turn rate, input latency) and checks each one
against enemy bodies (with tail points that move away in time), enemy heads (straight, swerving toward us, an
intercept course, their current turn), the trail an enemy head leaves behind, and the map edge. Then, in order:

- **ESCAPE** when encircled: the widest long-range gap, boosting through it.
- **COIL** when chased by several heads: circle so the body shields the head.
- **FEAST** on safe piles of dead-snake remains (and dying snakes, before their food appears).
- **EVADE** when danger is near: the safest heading away from the threat.
- **ATTACK**, the best of CUT, INTERCEPT, SQUEEZE and ENCIRCLE, scored as worth x kill chance / time.
- **FEED** otherwise, following a two-stop food route on a grid of food value.

## Develop

- `node build.js` rebuilds `slither-bot.user.js` from `slither_bot_console.js` and keeps a copy in `versions/`.
- `node sim/harness.js slither_bot_console.js [games] [secs] [seed] '{"GREED":0.6}'` runs a toy Node world with
  scripted enemies for crash, speed and A/B checks (harsher than the real game).
- `sim/cdp.js` and `sim/poll.sh` drive a Chromium started with `--remote-debugging-port=9333` for live tests.
