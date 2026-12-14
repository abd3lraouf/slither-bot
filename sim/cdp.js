// Minimal Chrome DevTools Protocol driver for live testing (the chrome-devtools MCP refuses plain-http pages).
// usage: node cdp.js nav <url> | eval "<js expr>" | file <path.js> | shot <out.png>
// Talks to the first page tab of the Chrome on 127.0.0.1:9222 (override with CDP_PORT).
'use strict';
const fs = require('fs');
const port = process.env.CDP_PORT || 9222;
const [cmd, arg] = process.argv.slice(2);

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const tab = tabs.find((t) => t.type === 'page' && /slither/.test(t.url)) || tabs.find((t) => t.type === 'page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) return 'EXCEPTION: ' + JSON.stringify(r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description || r.result.exceptionDetails.text);
    return r.result && r.result.result ? r.result.result.value : r;
  };
  let out;
  if (cmd === 'nav') { await send('Page.enable'); out = await send('Page.navigate', { url: arg }); await new Promise((r) => setTimeout(r, 4000)); out = await evaluate('location.href + " | " + document.title'); }
  else if (cmd === 'eval') out = await evaluate(arg);
  else if (cmd === 'file') out = await evaluate(fs.readFileSync(arg, 'utf8'));
  else if (cmd === 'shot') { const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); fs.writeFileSync(arg, Buffer.from(r.result.data, 'base64')); out = 'saved ' + arg; }
  console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1));
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('cdp error:', e.message); process.exit(1); });
