// Builds slither-bot.user.js (Tampermonkey / Violentmonkey) from slither_bot_console.js.
// usage: node build.js        (run after every change to the console script; versions/ keeps a frozen copy)
'use strict';
const fs = require('fs');
const path = require('path');

const root = __dirname;
const src = fs.readFileSync(path.join(root, 'slither_bot_console.js'), 'utf8');
const m = src.match(/const VERSION = '([\d.]+)'/);
if (!m) throw new Error('VERSION not found in slither_bot_console.js');
const version = m[1];
const RAW = 'https://raw.githubusercontent.com/abd3lraouf/slither-bot/main/slither-bot.user.js';

const header = `// ==UserScript==
// @name         slitherBot
// @namespace    https://github.com/abd3lraouf/slither-bot
// @version      ${version}
// @description  slither.io autopilot: path simulation against enemy bodies, heads and trails, food route planner, attack strategies, control panel with sliders
// @author       abd3lraouf
// @match        http://slither.io/*
// @match        https://slither.io/*
// @match        http://slither.com/*
// @match        https://slither.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    ${RAW}
// @downloadURL  ${RAW}
// ==/UserScript==
`;

// The game defines its globals (oef, slithers, foods, onmousemove...) when its own script loads, which can be
// after document-idle. Start the bot only once they exist, so the bot's mouse override is not undone by the game.
const wrapped = `${header}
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
${src.replace(/^/gm, '  ').replace(/^  $/gm, '')}
}
`;

fs.writeFileSync(path.join(root, 'slither-bot.user.js'), wrapped.replace(/\r\n/g, '\n'));
fs.mkdirSync(path.join(root, 'versions'), { recursive: true });
fs.copyFileSync(path.join(root, 'slither_bot_console.js'), path.join(root, 'versions', `slither_bot_v${version}.js`));
console.log(`built slither-bot.user.js v${version} (${wrapped.length} chars) + versions/slither_bot_v${version}.js`);
