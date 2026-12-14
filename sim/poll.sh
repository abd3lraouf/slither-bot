#!/bin/bash
# poll live bot status every 30 s for $1 minutes
export CDP_PORT=9333
end=$(( $(date +%s) + ${1:-10} * 60 ))
while [ $(date +%s) -lt $end ]; do
  node "$(dirname "$0")/cdp.js" eval "(() => { const h = document.querySelector('div[style*=monospace]'); const g = slitherBot.stats.games; return new Date().toTimeString().slice(0,8) + ' | ' + (h ? h.textContent.split('\n')[0].replace(/\s+/g,' ') : '?') + ' | games ' + g.length + (g.length ? ' last ' + g[g.length-1].len + ':' + g[g.length-1].cause + ':' + g[g.length-1].secs + 's' : '') + ' | ms ' + slitherBot.perf.costEma + ' slow ' + slitherBot.perf.slowTicks; })()"
  sleep 30
done
node "$(dirname "$0")/cdp.js" eval "JSON.stringify({report: slitherBot.report(), games: slitherBot.stats.games.map(g => ({len: g.len, rank: g.bestRank, kills: g.kills, secs: g.secs, cause: g.cause, modes: g.modeMs})), modeTime: slitherBot.modeTime, perf: slitherBot.perf})"
