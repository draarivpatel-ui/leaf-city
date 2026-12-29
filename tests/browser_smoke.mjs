#!/usr/bin/env node
/*
 * Leaf City browser smoke test. Node built ins only.
 * Serves this folder on a free local port, drives headless Chrome over the DevTools protocol with real
 * pointer and keyboard input, and checks that the page loads without errors, the guided demo works,
 * drawing, editing, undo, units, themes, exports, project files, autosave, offline reload, print, reduced
 * motion, the responsive layouts, and a keyboard-only run of the guide all behave. The analysis year, typed
 * coordinates and site sizes, override keys, card labels, and keyboard-only creation are checked against the
 * engine, text contrast is measured in both themes, and the Compare step layout, the clean sample plan notes, and
 * the refusal message below the map tools are checked. The thermal lens, the live placement preview and one key undo
 * run at three sizes. Screenshots, the PDF, and downloads go to a temporary
 * folder that is deleted.
 *
 *   node tests/browser_smoke.mjs            run everything
 *   node tests/browser_smoke.mjs --keep     keep the temporary output folder and print its path
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, existsSync, writeFileSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { createRequire } from 'node:module';

const E = createRequire(import.meta.url)('../src/canopy_engine.js');

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const KEEP = process.argv.includes('--keep');
const OUT = mkdtempSync(join(tmpdir(), 'leaf-city-smoke-'));
// A stopped run must not leave its browser or its temporary folder behind, so INT, TERM, and HUP clean up too.
let chromeProcess = null;
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (!KEEP) rmSync(OUT, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      process.exit(code);
    };
    if (chromeProcess && chromeProcess.exitCode === null && chromeProcess.signalCode === null) {
      chromeProcess.once('exit', finish);
      chromeProcess.kill();
      setTimeout(finish, 3000);
    } else finish();
  });
}
const DOWNLOADS = join(OUT, 'downloads');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let failures = 0;
let passed = 0;

function check(name, ok, detail) {
  if (ok) passed += 1;
  else failures += 1;
  process.stdout.write((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' ' + detail : '') + '\n');
}

async function waitFor(read, predicate, label, timeoutMs) {
  const limit = Date.now() + (timeoutMs || 8000);
  let last;
  while (Date.now() < limit) {
    last = await read();
    if (predicate(last)) return last;
    await sleep(80);
  }
  throw new Error('Timed out waiting for ' + label + ', last value ' + JSON.stringify(last));
}

function serve() {
  const requested = [];
  const server = createServer((request, response) => {
    requested.push(request.url);
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/embed') {
      response.writeHead(200, { 'content-type': MIME['.html'] });
      response.end('<!doctype html><link rel="icon" href="data:,"><style>body,iframe{margin:0;border:0;display:block}</style><iframe src="/" width="640" height="360"></iframe>');
      return;
    }
    const file = resolve(ROOT, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(readFileSync(file));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ server, port: server.address().port, requested })));
}

function connect(url) {
  return new Promise((resolvePromise, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    const listeners = [];
    let nextId = 1;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const waiter = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message));
        else waiter.resolve(message.result);
        return;
      }
      listeners.forEach((listener) => listener(message));
    });
    socket.addEventListener('error', reject);
    socket.addEventListener('open', () => resolvePromise({
      send: (method, params, sessionId) => new Promise((resolveSend, rejectSend) => {
        const id = nextId;
        nextId += 1;
        pending.set(id, { resolve: resolveSend, reject: rejectSend });
        socket.send(JSON.stringify({ id, method, params: params || {}, sessionId }));
      }),
      on: (listener) => listeners.push(listener),
      close: () => socket.close(),
    }));
  });
}

function launchChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  const binary = candidates.find((candidate) => existsSync(candidate));
  if (!binary) throw new Error('No Chrome or Chromium binary found. Set CHROME_PATH.');
  const profile = mkdtempSync(join(OUT, 'profile-'));
  const child = spawn(binary, [
    '--headless=new', '--mute-audio', '--remote-debugging-port=0', '--remote-allow-origins=*', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', '--window-size=1440,900', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  chromeProcess = child;
  return new Promise((resolvePromise, reject) => {
    let buffer = '';
    child.stderr.on('data', (chunk) => {
      buffer += chunk;
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) resolvePromise({ child, url: match[1] });
    });
    child.on('exit', (code) => reject(new Error('Chrome exited early with code ' + code)));
  });
}

// A 96 by 60 orange PNG written by hand, so the reference image test needs no fixture file.
function samplePng() {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    bytes.forEach((byte) => { c = crcTable[(c ^ byte) & 255] ^ (c >>> 8); });
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(96, 0);
  header.writeUInt32BE(60, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = [];
  for (let y = 0; y < 60; y += 1) rows.push(Buffer.from([0].concat(Array.from({ length: 96 }, () => [230, 140, 60]).flat())));
  const pixels = Buffer.concat(rows);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

async function main() {
  const { server, port, requested } = await serve();
  const base = 'http://127.0.0.1:' + port;
  const home = await (await fetch(base + '/')).text();
  check('the local server answers with the Leaf City document before the page opens', home.includes('<title>Leaf City</title>'));
  const chrome = await launchChrome();
  const cdp = await connect(chrome.url);
  const problems = [];
  let ignoreNetwork = false;
  let exitCode = 1;
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const sid = sessionId;
    cdp.on((message) => {
      if (message.sessionId !== sid) return;
      const params = message.params;
      if (message.method === 'Runtime.exceptionThrown') problems.push('page error ' + (params.exceptionDetails.exception ? params.exceptionDetails.exception.description : params.exceptionDetails.text));
      else if (message.method === 'Runtime.consoleAPICalled' && (params.type === 'error' || params.type === 'assert')) problems.push('console error ' + params.args.map((arg) => (arg.value === undefined ? arg.description : arg.value)).join(' '));
      else if (message.method === 'Log.entryAdded' && params.entry.level === 'error') problems.push('log error ' + params.entry.text);
      else if (!ignoreNetwork && message.method === 'Network.responseReceived' && params.response.status >= 400) problems.push('HTTP ' + params.response.status + ' ' + params.response.url);
      else if (!ignoreNetwork && message.method === 'Network.loadingFailed' && !params.canceled && params.type !== 'Image') problems.push('request failed ' + params.errorText);
    });
    for (const domain of ['Page', 'Runtime', 'Log', 'Network', 'DOM']) await cdp.send(domain + '.enable', {}, sid);
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.__revokedUrls = 0; const originalRevoke = URL.revokeObjectURL.bind(URL); URL.revokeObjectURL = (url) => { window.__revokedUrls += 1; return originalRevoke(url); }; window.__gains = []; window.__tones = []; if (window.AudioContext) { const start = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...args) { window.__tones.push(this.frequency.value); return start.apply(this, args); }; const originalCreateGain = AudioContext.prototype.createGain; AudioContext.prototype.createGain = function () { const node = originalCreateGain.call(this); window.__gains.push(node); return node; }; }',
    }, sid);
    mkdirSync(DOWNLOADS);
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS, eventsEnabled: true });

    const evaluate = async (fn, ...args) => {
      const reply = await cdp.send('Runtime.evaluate', {
        expression: '(' + fn.toString() + ')(' + args.map((arg) => JSON.stringify(arg)).join(',') + ')',
        awaitPromise: true,
        returnByValue: true,
      }, sid);
      if (reply.exceptionDetails) throw new Error('Page script failed, ' + (reply.exceptionDetails.exception ? reply.exceptionDetails.exception.description : reply.exceptionDetails.text));
      return reply.result.value;
    };
    const mouse = (type, x, y, extra) => cdp.send('Input.dispatchMouseEvent', Object.assign({ type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, extra || {}), sid);
    const click = async (x, y, clickCount) => {
      await mouse('mouseMoved', x, y, { button: 'none', buttons: 0 });
      await mouse('mousePressed', x, y, { clickCount: clickCount || 1 });
      await mouse('mouseReleased', x, y, { clickCount: clickCount || 1 });
      await sleep(120);
    };
    const drag = async (x1, y1, x2, y2) => {
      await mouse('mouseMoved', x1, y1, { button: 'none', buttons: 0 });
      await mouse('mousePressed', x1, y1);
      for (let step = 1; step <= 6; step += 1) {
        await mouse('mouseMoved', x1 + ((x2 - x1) * step) / 6, y1 + ((y2 - y1) * step) / 6);
        await sleep(30);
      }
      await mouse('mouseReleased', x2, y2);
      await sleep(350);
    };
    // A button reacts to the Enter keypress, which Chrome builds only when the key event carries its text.
    // An unmodified character carries its text too, so a select can react to type ahead.
    const key = async (name, modifiers, pause) => {
      const codes = { Delete: 46, Escape: 27, Enter: 13, Tab: 9, Backspace: 8 };
      const code = name.length === 1 ? 'Key' + name.toUpperCase() : name;
      const base = { key: name, code, modifiers: modifiers || 0, windowsVirtualKeyCode: codes[name] || (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0) };
      const typed = name === 'Enter' ? '\r' : (name.length === 1 && !modifiers ? name : '');
      await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base, typed ? { text: typed, unmodifiedText: typed } : {}), sid);
      await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base), sid);
      await sleep(pause === undefined ? 150 : pause);
    };
    const text = (selector) => evaluate((sel) => {
      const node = document.querySelector(sel);
      return node ? node.textContent.trim() : null;
    }, selector);
    const rect = (selector) => evaluate((sel) => {
      const node = document.querySelector(sel);
      if (!node) return null;
      node.scrollIntoView({ block: 'center', inline: 'nearest' });
      const box = node.getBoundingClientRect();
      return { x: box.left, y: box.top, w: box.width, h: box.height };
    }, selector);
    const clickSelector = async (selector) => {
      const box = await rect(selector);
      if (!box || box.w === 0) throw new Error('Cannot click ' + selector);
      await click(box.x + box.w / 2, box.y + box.h / 2);
    };
    const setSelect = (selector, value) => evaluate((sel, wanted) => {
      const node = document.querySelector(sel);
      node.focus();
      node.value = wanted;
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }, selector, value);
    const typeInto = async (selector, value) => {
      const box = await rect(selector);
      await click(box.x + box.w / 2, box.y + box.h / 2, 3);
      await cdp.send('Input.insertText', { text: value }, sid);
      await key('Tab');
    };
    const setViewport = async (width, height) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sid);
      await sleep(400);
    };
    const overflow = () => evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const optionCount = () => evaluate(() => document.getElementById('objectSelect').options.length);
    const shot = async (name) => {
      const image = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
      writeFileSync(join(OUT, name + '.png'), Buffer.from(image.data, 'base64'));
    };
    const loaded = () => waitFor(() => evaluate(() => Boolean(globalThis.LeafCityEngine) && document.getElementById('cardCanopyValue').textContent), (value) => value && value !== 'not applicable' && value !== 'Draw a site to see this result.', 'the sample plan to render');
    const savedProject = () => evaluate(() => { const raw = localStorage.getItem('leaf-city-project-v1'); return raw ? JSON.parse(raw) : null; });
    const activeId = () => evaluate(() => (document.activeElement ? document.activeElement.id || document.activeElement.tagName.toLowerCase() : 'none'));
    const focusNote = async () => 'focus is on ' + (await activeId());
    const tabTo = async (id, limit) => {
      for (let presses = 0; presses < limit; presses += 1) {
        if ((await activeId()) === id) return presses;
        await key('Tab', 0, 30);
      }
      return -1;
    };
    // The cards round the same way, so each can be compared with an engine run on the plan the page saved.
    const grouped = (value, increment) => String(E.formatNumber(value, increment)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const area = (m2) => grouped(m2, 0.1) + ' m²';
    const flow = (m3s) => grouped(m3s, 0.001) + ' m³/s';
    // What the coordinate editor holds, for the detail line of a failed keyboard check.
    const draftState = () => evaluate(() => ({
      focus: document.activeElement ? document.activeElement.id || document.activeElement.tagName.toLowerCase() : 'none',
      fields: Array.from(document.querySelectorAll('#coordinateFields input, #coordinateFields textarea')).map((node) => node.id + '=' + node.value),
      draft: document.querySelectorAll('#mapSvg .draft').length,
      toast: document.getElementById('toastRegion').textContent,
      message: document.getElementById('validationRegion').hidden ? '' : document.getElementById('validationRegion').textContent,
    }));
    // WCAG contrast of every rendered text node against the nearest painted ancestor background, and of the
    // bloom calendar labels against their own fill. Disabled controls are exempt.
    const contrastReport = () => evaluate(() => {
      const rgba = (color) => { const parts = color.match(/[\d.]+/g).map(Number); return [parts[0], parts[1], parts[2], parts[3] === undefined ? 1 : parts[3]]; };
      const luminance = (rgb) => rgb.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((sum, v, index) => sum + v * [0.2126, 0.7152, 0.0722][index], 0);
      const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
      const background = (node) => {
        const layers = [];
        for (let held = node; held; held = held.parentElement) {
          const layer = rgba(getComputedStyle(held).backgroundColor);
          if (layer[3] > 0) layers.unshift(layer);
          if (layer[3] === 1) break;
        }
        return layers.reduce((base, layer) => base.map((channel, index) => layer[index] * layer[3] + channel * (1 - layer[3])), [255, 255, 255]);
      };
      const low = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const holder = node.parentElement;
        const label = node.textContent.trim();
        if (!label || !holder || holder.closest('[disabled]') || holder.getClientRects().length === 0) continue;
        const style = getComputedStyle(holder);
        const size = parseFloat(style.fontSize);
        const large = size >= 24 || (size >= 18.66 && parseInt(style.fontWeight, 10) >= 700);
        const measured = ratio(rgba(style.color), background(holder));
        if (measured < (large ? 3 : 4.5)) low.push(label.slice(0, 24) + ' ' + measured.toFixed(2) + ':1');
      }
      const cell = document.querySelector('#bloomCalendar td.bloom-on');
      const cellStyle = cell ? getComputedStyle(cell) : null;
      const primary = ['#judgeDemoBtn:focus-visible', '#sampleToggle:hover'].map(selector => {
        const node = document.querySelector(selector);
        return node ? ratio(rgba(getComputedStyle(node).color), background(node)) : 0;
      });
      return { low, primary, bloom: cell ? ratio(rgba(cellStyle.color), rgba(cellStyle.backgroundColor)) : 0, bloomInk: cell ? cellStyle.color + ' on ' + cellStyle.backgroundColor : 'no bloom cell' };
    });

    // Load
    await cdp.send('Page.navigate', { url: base + '/' }, sid);
    const canopy = await loaded();
    check('page loads from the static server with the engine and the sample plan', (await text('#cardCanopyDetail')).includes('m²'), canopy + ' | ' + await text('#cardCanopyDetail'));
    check('the first load asks for the versioned stylesheet and scripts', ['/styles.css?shell=1', '/src/canopy_engine.js?shell=1', '/src/app.js?shell=1'].every((path) => requested.includes(path)), requested.slice(0, 5).join(' '));
    check('no horizontal overflow at 1440 px', (await overflow()) <= 0);
    check('all six impact cards hold a value', await evaluate(() => Array.from(document.querySelectorAll('#impactCards .impact-value')).every((node) => node.textContent !== 'not applicable' && node.textContent.length > 0)));
    check('bloom calendar and budget table render', await evaluate(() => document.querySelectorAll('#bloomCalendar td.bloom-on').length > 0 && document.querySelectorAll('#budgetTable tr').length >= 7));
    check('the title stands alone without a tagline', await evaluate(() => {
      const title = document.querySelector('header > h1');
      return title?.innerText.trim() === 'Leaf City' && title.nextElementSibling?.id === 'headerMenuBtn' &&
        !document.querySelector('header p, header .tagline');
    }));
    const stats = () => evaluate(() => Array.from(document.querySelectorAll('#sampleStats strong'), node => node.textContent));
    const expected = ['129.5 → 1,619 m²', '1,550 → 1,250 m²', '124.9 → 101.9 m³', '0.4 → 6.78 °C', '48.5 → 95.5', '2 → 12'];
    const landing = await stats();
    const visibleSample = () => evaluate(() => {
      const box = document.getElementById('sample').getBoundingClientRect();
      return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
    });
    check('the first render shows all six existing and proposed values above the fold', await visibleSample() && landing.join('|') === expected.join('|'), landing.join(', '));
    const proposedCount = () => evaluate(() => document.querySelectorAll('#objectSelect option[value^="planting:demo-"]:not([value^="planting:demo-existing"])').length);
    check('the landing map and impact cards have all 17 proposals and a live gain', await proposedCount() === 17 && canopy === '+1,489.5 m²' &&
      (await text('#cardCoolingValue')).includes('6.78 °C') && (await text('#cardBiodiversityDetail')).includes('48.5 to 95.5') &&
      !(await text('#impactCards')).includes('no change yet') && (await text('#sampleToggle')) === 'Show existing', canopy);
    await shot('01-desktop-applied');
    await setViewport(1280, 800);
    const wide = await evaluate(() => {
      const stage = document.getElementById('mapStage').getBoundingClientRect();
      const fold = window.innerHeight;
      const ids = ['cardCanopy', 'cardCooling', 'cardRunoff', 'cardBiodiversity', 'cardPeak', 'cardWater', 'sampleToggle', 'judgeDemoBtn'];
      const aboveFold = ids.every((id) => {
        const box = document.getElementById(id).getBoundingClientRect();
        return box.top >= 0 && box.bottom <= fold && box.left >= 0 && box.right <= window.innerWidth;
      });
      const site = document.querySelector('#mapSvg .shape').getBoundingClientRect();
      return { stage: Math.round(stage.height), top: Math.round(stage.top), aboveFold, overflow: document.documentElement.scrollWidth - window.innerWidth, notesHidden: document.getElementById('warningStrip').hidden,
        fillW: site.width / stage.width, fillH: site.height / stage.height, pageHeight: document.documentElement.scrollHeight };
    });
    check('the map fills its pane at 1280 by 800 and the page does not scroll', wide.fillW >= 0.8 && wide.fillH >= 0.8 && wide.pageHeight <= 801, JSON.stringify(wide));
    check('all six cards, the sample toggle, and Show me sit above the fold at 1280 by 800 with no sideways overflow and zero plan notes', wide.aboveFold && wide.overflow <= 0 && wide.notesHidden === true, JSON.stringify(wide));
    await shot('01c-desktop-1280');
    await setViewport(360, 740);
    check('the sample comparison, toggle and map fit on a phone', await visibleSample() && await overflow() <= 0 &&
      await evaluate(() => document.getElementById('mapStage').getBoundingClientRect().bottom <= document.getElementById('leftRail').getBoundingClientRect().top + 1));
    await shot('01b-phone-applied');
    await setViewport(1440, 800);
    check('all six results fit above the fold on a short desktop', await visibleSample());
    await clickSelector('#sampleToggle');
    check('Show existing restores only the original three trees in one click', await proposedCount() === 0 && await optionCount() === 7 &&
      await text('#cardCanopyValue') === 'no change yet' && await text('#sampleToggle') === 'Apply plan' && (await stats())[0] === '129.5 m²');
    await clickSelector('#sampleToggle');
    check('Apply plan restores the full landing comparison in one click', await proposedCount() === 17 &&
      (await stats()).join('|') === expected.join('|') && await text('#cardCanopyValue') === canopy);
    await setViewport(1440, 900);

    for (const theme of ['light', 'dark']) {
      await clickSelector('#themeBtn');
      const box = await rect('#sampleToggle');
      await mouse('mouseMoved', box.x + box.w / 2, box.y + box.h / 2, { button: 'none', buttons: 0 });
      await evaluate(() => document.querySelector('.skip-link').focus());
      await key('Tab');
      const { primary } = await contrastReport();
      check('primary button focus and hover contrast in ' + theme, await text('#themeState') === (theme === 'light' ? 'Light' : 'Dark') &&
        primary.every(ratio => ratio >= 4.5), primary.map(ratio => ratio.toFixed(2) + ':1').join(', '));
    }
    await clickSelector('#themeBtn');

    const intact = () => evaluate(() => document.getElementById('sampleToggle').getClientRects().length > 0 &&
      document.getElementById('sampleTitle').textContent.startsWith('Community courtyard') && document.getElementById('displayUnits').value === 'imperial');
    await setSelect('#displayUnits', 'imperial');
    const imperialGain = await text('#cardCanopyValue');
    check('the imperial sample headline converts the unrounded canopy gain', imperialGain === '+16,032.8 ft²' && await intact(), imperialGain);
    await waitFor(savedProject, p => p?.site.displayUnits === 'imperial', 'imperial units to save');
    await cdp.send('Page.reload', {}, sid);
    await loaded();
    await waitFor(() => text('#coordinateHint'), value => value?.includes('Restored'), 'the imperial sample to reload');
    check('reloading the imperial sample keeps Show existing', await intact() && await text('#sampleToggle') === 'Show existing' &&
      await text('#cardCanopyValue') === imperialGain);
    await clickSelector('#sampleToggle');
    check('the original site retains imperial units', await text('#sampleToggle') === 'Apply plan' && (await stats())[0] === '1,393.9 ft²');
    await clickSelector('#sampleToggle');
    check('reapplying the plan preserves the unit preference', await intact() && await text('#cardCanopyValue') === imperialGain);

    await setViewport(390, 844);
    await clickSelector('#headerMenuBtn');
    await clickSelector('#judgeDemoBtn');
    check('the imperial sample opens the guide without a replacement prompt', await activeId() === 'guideNextBtn' &&
      await evaluate(() => !document.getElementById('confirmDialog').open && document.getElementById('displayUnits').value === 'imperial'));
    for (let step = 1; step < 6; step++) await key('Enter');
    check('mobile step 6 opens Export with focus inside', await text('#guideStepLabel') === 'Step 6 of 6' &&
      await evaluate(() => document.getElementById('exportMenu').contains(document.activeElement)));
    await key('Escape');
    check('Escape from Export returns to Finish on mobile', await activeId() === 'guideFinishBtn', await focusNote());
    await key('Enter');
    const backToTrigger = () => evaluate(() => document.getElementById('guidePanel').hidden &&
      document.activeElement.id === 'judgeDemoBtn' && document.activeElement.getClientRects().length > 0);
    check('Finish restores focus to the visible mobile Show me button', await backToTrigger(), await focusNote());
    await clickSelector('#judgeDemoBtn');
    await clickSelector('#guideCloseBtn');
    check('Close guide restores mobile trigger focus', await backToTrigger(), await focusNote());
    await clickSelector('#judgeDemoBtn');
    await key('Escape');
    check('Escape restores mobile trigger focus', await backToTrigger(), await focusNote());
    await setViewport(1440, 900);
    await evaluate(() => window.scrollTo(0, 0));
    await clickSelector('#sampleToggle');
    await setSelect('#displayUnits', 'metric');
    check('switching back to metric retains the complete sample', await text('#cardCanopyValue') === canopy &&
      await visibleSample() && await text('#sampleToggle') === 'Show existing');

    // Guided demo, which must reach the comparison within four clicks
    await clickSelector('#judgeDemoBtn');
    check('Judge demo opens the six step guide', await evaluate(() => !document.getElementById('guidePanel').hidden && document.getElementById('guideStepLabel').textContent === 'Step 1 of 6'));
    check('the finished sample starts the guide at the baseline without prompting', await proposedCount() === 0 &&
      await evaluate(() => !document.getElementById('confirmDialog').open && document.getElementById('sample').hidden));
    await clickSelector('#guideNextBtn');
    check('the planting step offers Apply plan before advancing', await evaluate(() => document.getElementById('guideNextBtn').hidden && !document.getElementById('applyPlanBtn').hidden));
    const beforePlan = await text('#cardCanopyValue');
    await clickSelector('#applyPlanBtn');
    const afterPlan = await waitFor(() => text('#cardCanopyValue'), (value) => value !== beforePlan, 'the proposed plan to change canopy');
    check('Apply plan adds the 17 proposed plantings and lands on the comparison in three clicks', afterPlan !== beforePlan && (await text('#guideStepLabel')) === 'Step 3 of 6', beforePlan + ' to ' + afterPlan);
    check('canopy card shows the change with baseline to proposed in the detail', afterPlan.includes('+') && (await text('#cardCanopyDetail')).includes('1,619'), afterPlan + ' | ' + await text('#cardCanopyDetail'));
    check('compare mode turns on for the comparison step', await evaluate(() => document.getElementById('compareBtn').getAttribute('aria-pressed') === 'true'));
    check('comparison chart draws paired bars for every measure', await evaluate(() => document.querySelectorAll('#compareChart rect.bar-proposed').length >= 6 && document.querySelectorAll('#compareChart text.bar-proposed-value').length === document.querySelectorAll('#compareChart text.bar-value').length / 2));
    check('planting day comparison sits beside the year selector', await evaluate(() => !document.getElementById('yearComparison').hidden && document.querySelectorAll('#yearComparison tr').length >= 5));
    await shot('02-desktop-compare');

    // The Compare step keeps the four key numbers on screen without scrolling, and the finished sample shows no plan notes
    const keyNumbersOffScreen = () => evaluate(() => {
      const panel = document.getElementById('evidencePanel').getBoundingClientRect();
      return ['cardCanopyValue', 'cardCoolingValue', 'cardRunoffValue', 'cardBiodiversityValue'].filter((id) => {
        const box = document.getElementById(id).getBoundingClientRect();
        return box.top < panel.top || box.bottom > Math.min(panel.bottom, window.innerHeight);
      });
    });
    const planNotes = () => evaluate(() => {
      const strip = document.getElementById('warningStrip');
      const details = strip.querySelector('details');
      return { hidden: strip.hidden, open: details ? details.open : null, summary: details ? details.querySelector('summary').textContent : '', text: strip.textContent, strip: Math.round(strip.getBoundingClientRect().height) };
    });
    const folded = await planNotes();
    const off900 = await keyNumbersOffScreen();
    check('after Apply plan at 1440 by 900 the four key numbers are on screen without scrolling and the finished sample shows zero plan notes', off900.length === 0 && folded.hidden === true && folded.strip === 0, 'off screen ' + JSON.stringify(off900) + ', notes ' + JSON.stringify(folded));
    await setViewport(1440, 800);
    await clickSelector('#guideBackBtn');
    await clickSelector('#guideNextBtn');
    const off800 = await keyNumbersOffScreen();
    check('the Compare step at 1440 by 800 keeps the same four numbers on screen without scrolling', off800.length === 0 && (await text('#guideStepLabel')) === 'Step 3 of 6', 'off screen ' + JSON.stringify(off800));
    await shot('02b-desktop-compare-800');
    await setViewport(1440, 900);
    await clickSelector('#guideNextBtn');
    const inspectNotes = await planNotes();
    check('the inspect step keeps the finished sample free of plan notes', inspectNotes.hidden === true && inspectNotes.strip === 0, JSON.stringify(inspectNotes));
    check('inspect step highlights the canopy card', await evaluate(() => document.getElementById('cardCanopy').getAttribute('aria-pressed') === 'true' && document.getElementById('cardCooling').getAttribute('aria-pressed') === 'false'));
    await clickSelector('#cardCooling');
    check('choosing another card moves the highlight', await evaluate(() => document.getElementById('cardCooling').getAttribute('aria-pressed') === 'true' && document.getElementById('cardCanopy').getAttribute('aria-pressed') === 'false' && document.getElementById('mapExplanation').textContent.includes('cooling')));
    await clickSelector('#guideNextBtn');
    check('methods step opens the methods panel', await evaluate(() => Array.from(document.querySelectorAll('.evidence-panel .methods')).some((node) => node.open)));
    await clickSelector('#guideNextBtn');
    // Headless Chromium can drop its own downloads.html into the temp folder, so only non-browser files count as exports.
    check('export step opens the export menu without exporting', await evaluate(() => document.getElementById('exportMenu').open) && readdirSync(DOWNLOADS).filter((name) => !name.startsWith('downloads.html')).length === 0);
    await clickSelector('#exportCloseBtn');
    await clickSelector('#guideFinishBtn');
    check('guide closes on Finish', await evaluate(() => document.getElementById('guidePanel').hidden));

    // Labels the contract requires beside the headline numbers, read from the rendered evidence panel with the methods fold open
    await evaluate(() => { document.getElementById('cardMethods').open = true; });
    const panelText = (await evaluate(() => document.getElementById('evidencePanel').innerText)).toLowerCase();
    const phrases = ['screening estimate', 'proposed minus baseline', 'baseline minus proposed', 'habitat influence at the selected analysis year', 'target hardscape area', 'shade-intensity indicator', 'not total heat avoided'];
    check('every label the contract requires appears in the impact cards or their methods fold', phrases.every((phrase) => panelText.includes(phrase)), phrases.filter((phrase) => !panelText.includes(phrase)).join(', '));
    const coolingDetail = await text('#cardCoolingDetail');
    const foldText = await text('#cardMethods');
    check('the cooling card keeps one short line and the fold keeps the existing area, mean, and range', coolingDetail.includes('Target hardscape area ' + area(1250)) && foldText.includes(area(1550) + ' existing') && foldText.includes('range'), coolingDetail + ' | ' + foldText);
    check('the methods fold names the tier the engine gives each method', await evaluate(() => {
      const notes = Array.from(document.querySelectorAll('#cardMethods .impact-note'));
      return notes.length === 6 && notes.every((node) => /Published equation|Source-calibrated estimate|Planning assumption/.test(node.textContent));
    }));
    await evaluate(() => { document.getElementById('cardMethods').open = false; });
    const canopyCard = (await evaluate(() => document.getElementById('cardCanopy').innerText)).replace(/\n/g, ' | ');
    check('the canopy card names the analysis year beside its label', canopyCard.startsWith('Canopy cover, year 5 |'), canopyCard);

    // Analysis year: every option is accepted, saved as a number, and matched by the cards
    // A condition that may honestly not be met returns false on a timeout. Any other error is a test fault and
    // is thrown, so a mistake in a check can never pass as a quiet failure.
    const settles = async (read, predicate, label) => {
      try {
        return Boolean(await waitFor(read, predicate, label, 3000));
      } catch (error) {
        if (!/^Timed out/.test(error.message)) throw error;
        return false;
      }
    };
    const yearCards = [];
    for (const year of E.ANALYSIS_YEARS) {
      await setSelect('#analysisYear', String(year));
      const saved = await waitFor(savedProject, (project) => project && project.settings.analysisYear === year, 'analysis year ' + year + ' to be saved');
      const result = E.computeAll(saved);
      const expected = result.delta.canopyAreaBenefitM2 === 0 ? 'no change yet' : (result.delta.canopyAreaBenefitM2 > 0 ? '+' : '-') + area(Math.abs(result.delta.canopyAreaBenefitM2));
      yearCards.push(year + ':' + await waitFor(() => text('#cardCanopyValue'), (value) => value === expected, 'the canopy card to read ' + expected + ' at year ' + year));
    }
    check('all six analysis years are saved as numbers and move the cards to the engine values', yearCards.length === 6 && await settles(() => evaluate(() => document.getElementById('validationRegion').hidden && !document.getElementById('analysisYear').hasAttribute('aria-invalid') && document.getElementById('cardCanopyLabel').textContent === 'Canopy cover, year 10' && document.getElementById('yearComparison').textContent.includes('Year 10')), Boolean, 'year 10 to settle'), yearCards.join(' '));
    await evaluate(() => document.getElementById('analysisYear').focus());
    await key('0');
    check('a type ahead keystroke on the focused year select changes the year', await settles(() => text('#cardCanopyLabel'), (value) => value === 'Canopy cover, year 0', 'year 0 by type ahead') && await settles(savedProject, (project) => project && project.settings.analysisYear === 0, 'year 0 to be saved'), await text('#cardCanopyLabel'));
    await setSelect('#analysisYear', '5');
    await waitFor(() => text('#cardCanopyLabel'), (value) => value === 'Canopy cover, year 5', 'year 5 to return');

    // Drawing with the pointer, on the roof where no planting covers the new surface
    const stage = await rect('#mapStage');
    const objectsBefore = await optionCount();
    await clickSelector('#drawSurfaceBtn');
    check('Draw surface switches to a drawing tool', await evaluate(() => document.getElementById('toolRect').getAttribute('aria-pressed') === 'true' || document.getElementById('toolPolygon').getAttribute('aria-pressed') === 'true' || document.getElementById('toolCircle').getAttribute('aria-pressed') === 'true'));
    await drag(stage.x + stage.w * 0.61, stage.y + stage.h * 0.4, stage.x + stage.w * 0.73, stage.y + stage.h * 0.22);
    const objectsAfterDraw = await waitFor(optionCount, (count) => count > objectsBefore, 'the drawn surface to appear');
    check('dragging a rectangle on the map adds a surface', objectsAfterDraw === objectsBefore + 1, objectsBefore + ' to ' + objectsAfterDraw + ' objects');
    check('the new surface opens in the coordinate editor', await evaluate(() => !document.getElementById('coordinateEditor').hidden && document.getElementById('coordW').value > 0));

    // Moving with the pointer, deleting with the keyboard, and undo
    const westBefore = await evaluate(() => Number(document.getElementById('coordX').value));
    const stableStage = await rect('#mapStage');
    check('opening the coordinate editor keeps the map stage size stable', Math.abs(stableStage.h - stage.h) <= 1, stage.h + ' px then ' + stableStage.h + ' px');
    await drag(stableStage.x + stableStage.w * 0.67, stableStage.y + stableStage.h * 0.31, stableStage.x + stableStage.w * 0.63, stableStage.y + stableStage.h * 0.23);
    const westAfter = await waitFor(() => evaluate(() => Number(document.getElementById('coordX').value)), (value) => value !== westBefore, 'the dragged surface to move');
    check('dragging a shape moves it and updates its coordinates', westAfter !== westBefore, westBefore + ' to ' + westAfter);
    await key('Delete');
    const afterDelete = await waitFor(optionCount, (count) => count < objectsAfterDraw, 'Delete to remove the shape');
    check('Delete removes the selected shape', afterDelete === objectsAfterDraw - 1);
    await key('z', 2);
    await waitFor(optionCount, (count) => count === objectsAfterDraw, 'undo to restore the shape');
    check('Ctrl+Z restores the deleted shape', (await optionCount()) === objectsAfterDraw);
    check('the sample switch cannot replace an edited plan', await evaluate(() => document.getElementById('sampleToggle').hidden));
    await shot('03-desktop-edited');

    // Exact typed coordinates are stored as whole millimeters. The tree moves to open turf, since a trunk
    // on pavement without depaving is a validation error.
    await setSelect('#objectSelect', 'planting:demo-tree-large-1');
    await typeInto('#coordX', '62');
    await typeInto('#coordY', '44');
    await typeInto('#coordR', '4');
    await clickSelector('#applyCoordinatesBtn');
    const typedTree = await waitFor(savedProject, (project) => project && project.plantings.some((item) => item.id === 'demo-tree-large-1' && item.shape.cx === 62000), 'the typed tree center to be saved');
    const typedShape = typedTree.plantings.find((item) => item.id === 'demo-tree-large-1').shape;
    const typedField = await evaluate(() => document.getElementById('coordX').value);
    check('typing 62 m, 44 m, and 4 m then Apply stores exactly 62000, 44000, and 4000 mm', typedShape.cx === 62000 && typedShape.cy === 44000 && typedShape.r === 4000 && typedField === '62', JSON.stringify(typedShape) + ', field shows ' + typedField);

    // The edited plan now overlaps one crown, so plan notes appear and must read with singular labels
    const noteText = () => evaluate(() => document.getElementById('warningStrip').textContent);
    const singularNotes = await waitFor(() => noteText(), (value) => value.includes('plan note'), 'the plan notes to appear');
    check('one intentional overlap shows singular plan note labels', singularNotes.includes('1 plan note, 1 canopy overlap'), singularNotes.slice(0, 90));
    const toggle1 = await planNotes();
    await clickSelector('#warningStrip summary');
    const toggle2 = await planNotes();
    await clickSelector('#warningStrip summary');
    const toggle3 = await planNotes();
    check('the plan notes open from their summary line and fold again', toggle1.open !== toggle2.open && toggle2.open !== toggle3.open && toggle1.open === toggle3.open && toggle2.summary === (toggle2.open ? 'Hide the 1 note' : 'Show the 1 note') && toggle3.summary === (toggle3.open ? 'Hide the 1 note' : 'Show the 1 note'), [toggle1, toggle2, toggle3].map((t) => t.summary + ':' + t.open).join(' | '));
    await setSelect('#objectSelect', 'planting:demo-tree-small-4');
    await typeInto('#coordX', '62.5');
    await typeInto('#coordY', '44');
    await clickSelector('#applyCoordinatesBtn');
    const pluralNotes = await waitFor(() => noteText(), (value) => value.includes('canopy overlaps'), 'plural plan note labels');
    check('a second overlap pluralizes the plan note labels', pluralNotes.includes('4 plan notes') && pluralNotes.includes('3 canopy overlaps') && pluralNotes.includes('1 close trunk'), pluralNotes.slice(0, 110));
    await key('z', 2);
    await waitFor(() => noteText(), (value) => value.includes('1 plan note, 1 canopy overlap'), 'the singular labels to return after undo');

    // Units, theme, and a custom species
    await setSelect('#displayUnits', 'imperial');
    check('imperial units reach the cards and the unit notes', (await waitFor(() => text('#cardCanopyValue'), (value) => value.includes('ft²'), 'imperial canopy')).includes('ft²') && (await evaluate(() => Array.from(document.querySelectorAll('.unit-note')).some((node) => node.textContent === 'ft'))));
    const imperial = await stats();
    const edited = E.computeAll(typedTree);
    const editedGain = '+' + grouped(E.UNITS.m2ToSquareFeet(edited.delta.canopyAreaBenefitM2), 0.1) + ' ft²';
    check('the imperial headline exactly matches the edited tree radius', editedGain !== imperialGain &&
      await text('#cardCanopyValue') === editedGain, await text('#cardCanopyValue') + ' expected ' + editedGain);
    const cooling = edited.proposed.microclimate.surfaceCoolingMeanC;
    check('the comparison follows edited units and converts cooling as a temperature difference',
      imperial[0].endsWith(' ft²') && imperial[2].endsWith(' ft³') && imperial[3].endsWith(' → ' + grouped(cooling * 1.8, 0.01) + ' °F') &&
      (await text('#cardCoolingValue')) === grouped(cooling * 1.8, 0.01) + ' °F cooler', imperial.join(', '));
    await setSelect('#displayUnits', 'metric');
    await clickSelector('#themeBtn');
    check('theme button switches the theme', await waitFor(() => evaluate(() => document.documentElement.getAttribute('data-theme') + ' ' + localStorage.getItem('leaf-city-theme-v1')), (value) => value === 'light light', 'light theme'));
    const lightContrast = await contrastReport();
    await clickSelector('#themeBtn');
    await waitFor(() => evaluate(() => document.documentElement.getAttribute('data-theme')), (value) => value === 'dark', 'dark theme');
    const darkContrast = await contrastReport();
    await shot('03b-desktop-dark');
    check('every rendered text node meets 4.5 to 1, or 3 to 1 when large, in the light theme', lightContrast.low.length === 0, lightContrast.low.slice(0, 6).join(' | '));
    check('every rendered text node meets 4.5 to 1, or 3 to 1 when large, in the dark theme', darkContrast.low.length === 0, darkContrast.low.slice(0, 6).join(' | '));
    check('bloom calendar labels hold 4.5 to 1 on their fill in both themes', lightContrast.bloom >= 4.5 && darkContrast.bloom >= 4.5, 'light ' + lightContrast.bloom.toFixed(2) + ':1 ' + lightContrast.bloomInk + ', dark ' + darkContrast.bloom.toFixed(2) + ':1 ' + darkContrast.bloomInk);
    await clickSelector('#themeBtn');
    check('theme cycles back to automatic', (await evaluate(() => localStorage.getItem('leaf-city-theme-v1'))) === 'auto');
    const movingElements = () => evaluate(() => Array.from(document.querySelectorAll('*')).filter((node) => { const style = getComputedStyle(node); return style.transitionDuration !== '0s' || style.animationDuration !== '0s'; }).length);
    const normalMotion = await movingElements();
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sid);
    const reducedMotion = await movingElements();
    await cdp.send('Emulation.setEmulatedMedia', { features: [] }, sid);
    check('reduced motion switches off every transition and animation', normalMotion > 0 && reducedMotion === 0, normalMotion + ' moving elements, then ' + reducedMotion);
    await evaluate(() => { document.querySelector('#groupPlants details').open = true; });
    const libraryBefore = await evaluate(() => document.getElementById('librarySpecies').options.length);
    await clickSelector('#copySpeciesBtn');
    check('Copy as custom opens the species dialog', await evaluate(() => document.getElementById('speciesDialog').open));
    await typeInto('#csCommon', 'Smoke test flower');
    await clickSelector('#saveSpeciesBtn');
    check('a custom species can be saved to the library', (await waitFor(() => evaluate(() => document.getElementById('librarySpecies').options.length + (document.getElementById('speciesDialog').open ? 1000 : 0)), (value) => value === libraryBefore + 1, 'the custom species')) === libraryBefore + 1);

    // Reference image, two point calibration, and clearing
    const imagePath = join(OUT, 'reference.png');
    writeFileSync(imagePath, samplePng());
    await evaluate(() => { document.querySelector('#groupSite details').open = true; });
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 }, sid);
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#referenceImageInput' }, sid);
    await cdp.send('DOM.setFileInputFiles', { files: [imagePath], nodeId }, sid);
    check('a local reference image loads and stays on the device', Boolean(await waitFor(() => text('#referenceStatus'), (value) => value && value.startsWith('Image loaded'), 'the image to load')));
    await clickSelector('#calibrateScaleBtn');
    const stageNow = await rect('#mapStage');
    await click(stageNow.x + stageNow.w / 2, stageNow.y + stageNow.h / 2);
    await click(stageNow.x + stageNow.w / 2 + 60, stageNow.y + stageNow.h / 2);
    check('calibration asks for the real length of the drawn line', Boolean(await waitFor(() => text('#validationRegion'), (value) => value && value.includes('real length'), 'the length prompt')));
    await typeInto('#scaleDistance', '12');
    await clickSelector('#calibrateScaleBtn');
    check('two point calibration applies a scale to the image', Boolean(await waitFor(() => text('#referenceStatus'), (value) => value && value.startsWith('Calibrated'), 'calibration')));
    await clickSelector('#clearReferenceBtn');
    check('clearing the image resets calibration and revokes its object URL', (await text('#referenceStatus')) === 'No image loaded.' && (await evaluate(() => window.__revokedUrls)) >= 1);

    // Exports
    const wanted = [['#exportMetricsBtn', '-metrics.csv'], ['#exportPlantingsBtn', '-plantings.csv'], ['#exportMarkdownBtn', '-report.md'], ['#exportProjectBtn', '-project.json']];
    for (const [id, suffix] of wanted) {
      await clickSelector('#exportBtn');
      await clickSelector(id);
      await waitFor(() => readdirSync(DOWNLOADS).filter((name) => name.endsWith(suffix)).length, (count) => count >= 1, 'download of ' + suffix);
    }
    // Chrome may fetch its own components into the same folder at startup, so only the four app files are counted.
    check('all four file exports download', wanted.every(([id, suffix]) => readdirSync(DOWNLOADS).some((name) => name.endsWith(suffix))), readdirSync(DOWNLOADS).filter((name) => /^fictional-community-courtyard-canopy-plan-/.test(name)).length + ' app files');
    const metricsFile = readdirSync(DOWNLOADS).find((name) => name.endsWith('-metrics.csv'));
    const metrics = readFileSync(join(DOWNLOADS, metricsFile), 'utf8');
    check('metrics CSV starts with the contract header and carries rows', metrics.startsWith('section,key,phase,value,unit,method,note\n') && metrics.split('\n').length > 100, (metrics.split('\n').length - 1) + ' lines');
    const projectFile = readdirSync(DOWNLOADS).find((name) => name.endsWith('-project.json'));
    check('project JSON exports without image pixels', JSON.parse(readFileSync(join(DOWNLOADS, projectFile), 'utf8')).site.boundary.type === 'rect');

    // Project files: a malformed file changes nothing, and a saved file opens again
    const planState = () => evaluate(() => ({ canopy: document.getElementById('cardCanopyValue').textContent, objects: document.getElementById('objectSelect').options.length, saved: localStorage.getItem('leaf-city-project-v1') }));
    const setProjectFile = async (path) => {
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 }, sid);
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#projectFileInput' }, sid);
      await cdp.send('DOM.setFileInputFiles', { files: [path], nodeId }, sid);
    };
    const beforeImport = await planState();
    const brokenPath = join(OUT, 'broken.json');
    writeFileSync(brokenPath, '{"version": 1, "site": {"boundary": ');
    await setProjectFile(brokenPath);
    check('a malformed project file is rejected with a message', Boolean(await waitFor(() => text('#toastRegion'), (value) => value && value.includes('not a valid Leaf City project'), 'the rejection message')));
    const afterBroken = await planState();
    check('the rejected file leaves the open plan and its saved copy unchanged', afterBroken.canopy === beforeImport.canopy && afterBroken.objects === beforeImport.objects && afterBroken.saved === beforeImport.saved);
    await setProjectFile(join(DOWNLOADS, projectFile));
    check('a saved project file opens again', Boolean(await waitFor(() => text('#toastRegion'), (value) => value && value.includes('Project opened'), 'the opened message')) && (await planState()).objects === beforeImport.objects);
    await evaluate(() => { window.print = () => { window.__printRequested = true; }; });
    await clickSelector('#exportBtn');
    await clickSelector('#exportPrintBtn');
    check('print report fills the print layout and asks the browser to print', await evaluate(() => window.__printRequested === true && document.getElementById('printReport').querySelectorAll('h2').length >= 4));
    // US Letter, 8.5 by 11 inches, which the specification names for the print report
    const pdf = await cdp.send('Page.printToPDF', { printBackground: true, paperWidth: 8.5, paperHeight: 11 }, sid);
    const pdfBytes = Buffer.from(pdf.data, 'base64');
    writeFileSync(join(OUT, 'report.pdf'), pdfBytes);
    const pages = (pdfBytes.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
    check('print report produces two to four pages', pages >= 2 && pages <= 4, pages + ' pages, ' + pdfBytes.length + ' bytes');

    // Autosave and restore
    await waitFor(() => evaluate(() => Boolean(localStorage.getItem('leaf-city-project-v1'))), Boolean, 'autosave');
    await cdp.send('Page.reload', {}, sid);
    await loaded();
    check('the autosaved plan is restored after a reload', Boolean(await waitFor(() => text('#coordinateHint'), (value) => value && value.includes('Restored'), 'the restore message')));

    // Offline reload through the service worker
    await waitFor(() => evaluate(() => Promise.all([navigator.serviceWorker.ready, caches.keys()]).then(([registration, keys]) => Boolean(registration.active) && keys.includes('leaf-city-shell-v16') && Boolean(navigator.serviceWorker.controller))), Boolean, 'service worker control');
    ignoreNetwork = true;
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, sid);
    await cdp.send('Page.reload', {}, sid);
    const offlineCanopy = await loaded();
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, sid);
    ignoreNetwork = false;
    check('the app reloads with the network offline from the service worker cache', offlineCanopy.includes('m²'), offlineCanopy);

    // Responsive layouts
    await setViewport(768, 1000);
    check('no horizontal overflow at 768 px', (await overflow()) <= 0);
    check('evidence panel moves below the map at 768 px', await evaluate(() => {
      const map = document.getElementById('mapStage').getBoundingClientRect();
      return document.getElementById('evidencePanel').getBoundingClientRect().top >= map.bottom - 2;
    }));
    await shot('04-tablet');
    await setViewport(360, 740);
    check('no horizontal overflow at 360 px', (await overflow()) <= 0);
    check('on a phone the tool sheet starts closed, so it leaves the map in view', await evaluate(() => {
      const rail = document.getElementById('leftRail').getBoundingClientRect();
      const map = document.getElementById('mapStage').getBoundingClientRect();
      return document.getElementById('leftRail').getAttribute('data-collapsed') === 'true' && rail.height <= window.innerHeight * 0.2 && map.bottom <= rail.top + 1;
    }), await evaluate(() => Math.round(document.getElementById('leftRail').getBoundingClientRect().height) + ' px sheet in a ' + window.innerHeight + ' px viewport'));
    check('header menu button is shown on a phone width', await evaluate(() => document.getElementById('headerMenuBtn').getBoundingClientRect().width > 0));
    await clickSelector('#headerMenuBtn');
    check('header menu opens its actions', await evaluate(() => document.getElementById('headerActions').getAttribute('data-open') === 'true'));
    await shot('05-phone-menu');
    await clickSelector('#headerMenuBtn');
    await clickSelector('#tabPlants');
    check('rail tabs show one group at a time on a phone', await evaluate(() => !document.getElementById('groupPlants').hidden && document.getElementById('groupSite').hidden));
    check('choosing a tool group opens the sheet on a phone', await evaluate(() => document.getElementById('leftRail').getAttribute('data-collapsed') === 'false' && document.getElementById('sheetToggleBtn').textContent === 'Collapse tools'));
    await clickSelector('#sheetToggleBtn');
    check('tools collapse into a bottom sheet', await evaluate(() => document.getElementById('leftRail').getAttribute('data-collapsed') === 'true'));
    await clickSelector('#sheetToggleBtn');
    await shot('05-phone');
    // Mobile rail tabs at 390 by 844: the btn class must give a distinct selected state with safe contrast,
    // both at rest and under the sticky hover a touch tap leaves behind
    await setViewport(390, 844);
    await clickSelector('#tabSite');
    const priorTheme = await evaluate(() => document.documentElement.getAttribute('data-theme'));
    const railState = () => evaluate(() => {
      const luminance = (rgb) => rgb.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
      const rgb = (value) => (value.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number);
      const behind = (el) => {
        for (let node = el.parentElement; node; node = node.parentElement) {
          const bg = getComputedStyle(node).backgroundColor;
          if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return rgb(bg);
        }
        return [255, 255, 255];
      };
      const tabs = Array.from(document.querySelectorAll('.rail-tab')).map((tab) => {
        const style = getComputedStyle(tab);
        return { id: tab.id, btn: tab.classList.contains('btn'), selected: tab.getAttribute('aria-selected') === 'true',
          height: tab.getBoundingClientRect().height, fill: style.backgroundColor,
          text: ratio(rgb(style.color), rgb(style.backgroundColor)), border: ratio(rgb(style.borderTopColor), behind(tab)) };
      });
      const small = [];
      for (const el of document.querySelectorAll('button, [role="tab"], select, a[href], summary, input:not([type="range"]), .choice')) {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        let box = el.getBoundingClientRect();
        if (el.matches('input[type="checkbox"], input[type="radio"]')) {
          const label = el.closest('label');
          if (label) box = label.getBoundingClientRect();
        }
        if (!box.width && !box.height) continue;
        if (box.height < 44) small.push((el.id || el.tagName) + ':' + Math.round(box.height));
      }
      return { tabs, small, overflow: document.documentElement.scrollWidth - window.innerWidth };
    });
    for (const theme of ['light', 'dark']) {
      await evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await mouse('mouseMoved', 195, 28, { button: 'none', buttons: 0 });
      const rest = await railState();
      const tabBox = await rect('#tabSite');
      await mouse('mouseMoved', tabBox.x + tabBox.w / 2, tabBox.y + tabBox.h / 2, { button: 'none', buttons: 0 });
      const hover = await railState();
      const active = rest.tabs.find((tab) => tab.selected);
      const others = rest.tabs.filter((tab) => !tab.selected);
      const hovered = hover.tabs.find((tab) => tab.selected);
      check('mobile rail tabs carry btn, stand 44 px, and show a distinct selected fill in ' + theme,
        rest.tabs.length === 5 && rest.tabs.every((tab) => tab.btn && tab.height >= 44) && Boolean(active) && others.every((tab) => tab.fill !== active.fill),
        rest.tabs.map((tab) => tab.id + ':' + Math.round(tab.height) + (tab.selected ? '*' : '')).join(' '));
      check('mobile rail tab text contrast 4.5:1 and border contrast 3:1 in ' + theme,
        Boolean(active) && rest.tabs.every((tab) => tab.text >= 4.5 && tab.border >= 3),
        rest.tabs.map((tab) => tab.id + ' text ' + tab.text.toFixed(2) + ' border ' + tab.border.toFixed(2)).join(' '));
      check('the selected mobile rail tab keeps 4.5:1 text and 3:1 border under the sticky touch hover in ' + theme,
        Boolean(hovered) && hovered.text >= 4.5 && hovered.border >= 3 && hover.tabs.filter((tab) => !tab.selected).every((tab) => tab.fill !== hovered.fill),
        'selected text ' + (hovered ? hovered.text.toFixed(2) : 'none') + ' border ' + (hovered ? hovered.border.toFixed(2) : 'none') + ' fill ' + (hovered ? hovered.fill : 'none'));
      check('no sub-44px targets and no horizontal overflow at 390 by 844 in ' + theme,
        rest.small.length === 0 && rest.overflow <= 0, rest.small.join(',') + ' overflow ' + rest.overflow);
    }
    await evaluate((t) => { if (t === null) document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t); }, priorTheme);
    await setViewport(1440, 900);

    // A new project: typed site sizes, honest wording when runoff rises, every override key, keyboard-only creation
    await clickSelector('#newProjectBtn');
    await clickSelector('#confirmOkBtn');
    await waitFor(() => text('#toastRegion'), (value) => value && value.includes('New project started'), 'the new project');
    // The browser returns focus after the confirm dialog closes in a later task, which must land first.
    await sleep(300);
    await evaluate(() => document.getElementById('boundaryPolygonBtn').focus());
    await key('Enter');
    const boundaryDraft = await evaluate(() => document.activeElement.id === 'coordPoints' && document.getElementById('mapSvg').querySelectorAll('.draft').length === 1);
    await key('Escape');
    const escapedToButton = (await activeId()) === 'boundaryPolygonBtn';
    await evaluate(() => document.getElementById('boundaryPolygonBtn').focus());
    await key('Enter');
    await key('Enter');
    const keyBoundary = await settles(savedProject, (project) => project && project.site.boundary !== null && project.site.boundary.type === 'polygon', 'the boundary created by keyboard');
    check('the site boundary can be drawn by keyboard, and Escape returns to its button', boundaryDraft && escapedToButton && keyBoundary, 'draft drawn with vertex focus ' + boundaryDraft + ', Escape back to the button ' + escapedToButton + ', boundary saved ' + keyBoundary);
    await typeInto('#siteWidth', '10');
    await typeInto('#siteHeight', '10');
    await clickSelector('#createBoundaryBtn');
    const smallSite = await waitFor(savedProject, (project) => project && project.site.boundary.type === 'rect' && project.site.boundary.w === 10000, 'the typed 10 m site');
    check('a typed 10 by 10 m site is stored as 10000 mm a side and rasterizes to 100 m²', smallSite.site.boundary.w === 10000 && smallSite.site.boundary.h === 10000 && E.computeAll(smallSite).proposed.geometry.rasterSiteAreaM2 === 100, JSON.stringify(smallSite.site.boundary));
    await typeInto('#siteWidth', '40');
    await typeInto('#siteHeight', '25');
    await clickSelector('#createBoundaryBtn');
    const typedSite = await waitFor(savedProject, (project) => project && project.site.boundary.w === 40000, 'the typed 40 m site');
    const typedCells = E.rasterizeProject(typedSite, 5).latticeCellCount;
    const typedArea = E.computeAll(typedSite).proposed.geometry.rasterSiteAreaM2;
    check('a typed 40 by 25 m site is stored as 40000 by 25000 mm and rasterizes to exactly 1000 m²', typedSite.site.boundary.h === 25000 && typedCells === 16000 && typedArea === 1000 && (await evaluate(() => document.getElementById('siteWidth').value)) === '40', JSON.stringify(typedSite.site.boundary) + ', ' + typedCells + ' cells, ' + typedArea + ' m²');

    // A polygon clicked on the map with the pointer still finishes on Enter
    await clickSelector('#drawSurfaceBtn');
    await clickSelector('#toolPolygon');
    const bareStage = await rect('#mapStage');
    for (const [fx, fy] of [[0.2, 0.25], [0.4, 0.25], [0.4, 0.5], [0.2, 0.5]]) await click(bareStage.x + bareStage.w * fx, bareStage.y + bareStage.h * fy);
    await key('Enter');
    const clickedPolygon = await settles(savedProject, (project) => project && project.surfaces.some((item) => item.shape.type === 'polygon' && item.shape.points.length === 4 && item.shape.points[0].x < 14000), 'the polygon clicked with the pointer');
    check('a polygon clicked on the map with the pointer finishes on Enter', clickedPolygon, JSON.stringify(((await savedProject()) || { surfaces: [] }).surfaces.map((item) => item.shape.type + ':' + (item.shape.points ? item.shape.points[0].x : item.shape.x))));

    // A plan that paves turf raises runoff, and the cards must say so
    await clickSelector('#drawSurfaceBtn');
    await clickSelector('#toolRect');
    await clickSelector('#surfacePhaseProposed');
    await setSelect('#surfaceType', 'asphalt');
    await clickSelector('#drawSurfaceBtn');
    for (const [id, value] of [['#coordX', '5'], ['#coordY', '5'], ['#coordW', '20'], ['#coordH', '10']]) await typeInto(id, value);
    await clickSelector('#applyCoordinatesBtn');
    const paved = await waitFor(savedProject, (project) => project && project.surfaces.some((item) => item.surfaceType === 'asphalt' && item.shape.w === 20000 && item.shape.h === 10000), 'the proposed asphalt to be saved');
    const pavedDelta = E.computeAll(paved).delta;
    const runoffWording = await text('#cardRunoffValue');
    const peakWording = await text('#cardPeakValue');
    check('when a plan raises runoff and peak flow the cards state an increase, never a negative amount of less', pavedDelta.combinedRunoffVolumeReductionM3 < 0 && pavedDelta.rationalPeakFlowReductionM3s < 0 && /\d% more/.test(runoffWording) && !/less|-/.test(runoffWording) && /\d% more/.test(peakWording) && !/less|-/.test(peakWording), runoffWording + ' // ' + peakWording);

    // Overrides: every key the editor offers must save, and what is saved must reach the results
    const plainPeak = await text('#cardPeakValue');
    await evaluate(() => { document.querySelector('#groupSettings details').open = true; });
    const overrideGroups = ['rationalCByCoverKey', 'materialAbsorptanceBySurfaceType', 'groundEtCoefficientByCoverKey', 'seasonalFactorByHabit', 'leafOffShadeMultiplierByHabit', 'leafOffLeafFractionByHabit'];
    const offeredKeys = [];
    for (let group = 0; group < overrideGroups.length; group += 1) {
      await setSelect('#overrideGroup', String(group));
      offeredKeys.push(...(await evaluate(() => Array.from(document.getElementById('overrideKey').options).map((option) => option.value))).map((key) => [group, key]));
    }
    const unsaved = [];
    for (const [group, key] of offeredKeys) {
      await setSelect('#overrideGroup', String(group));
      await setSelect('#overrideKey', key);
      await typeInto('#overrideValue', '0.5');
      await clickSelector('#overrideSetBtn');
      if (!(await settles(savedProject, (project) => project && project.settings.modelOverrides[overrideGroups[group]][key] === 0.5, 'override ' + overrideGroups[group] + '.' + key))) unsaved.push(overrideGroups[group] + '.' + key);
    }
    check('every override key the editor offers saves, all ' + offeredKeys.length + ' across six groups', unsaved.length === 0 && offeredKeys.length === 28, unsaved.join(', ') || overrideGroups.map((name, group) => offeredKeys.filter(([offered]) => offered === group).length + ' ' + name).join(', '));
    const peakWithOverrides = await text('#cardPeakValue');
    const overrideResult = E.computeAll(await savedProject());
    const overriddenPeakTotal = flow(overrideResult.proposed.stormwater.rationalPeakFlowM3s);
    check('saved overrides reach the results, so the peak flow card changes from the engine run on the saved plan', peakWithOverrides !== plainPeak && (await text('#cardPeakDetail')).includes(overriddenPeakTotal), plainPeak + ' before, ' + peakWithOverrides + ' with overrides');
    await clickSelector('#resetOverridesBtn');
    await waitFor(savedProject, (project) => project && overrideGroups.every((name) => Object.keys(project.settings.modelOverrides[name]).length === 0), 'overrides to reset');
    check('Reset overrides to defaults clears every group and restores the result', (await text('#cardPeakValue')) === plainPeak);

    // Keyboard-only creation: arm with Enter, type coordinates, create with Enter, cancel with Escape
    await clickSelector('#surfacePhaseBaseline');
    await setSelect('#surfaceType', 'concrete');
    const beforeKeyboard = await optionCount();
    await evaluate(() => document.getElementById('drawSurfaceBtn').focus());
    await key('Enter');
    const armed = await evaluate(() => ({ tool: document.querySelector('#mapToolbar [data-tool][aria-pressed="true"]').id, editor: !document.getElementById('coordinateEditor').hidden, cancel: !document.getElementById('cancelDrawBtn').hidden, draft: document.querySelectorAll('#mapSvg .draft').length }));
    check('Enter on Draw surface starts a draft with visible coordinates and moves focus into them', armed.tool === 'toolRect' && armed.editor && armed.cancel && armed.draft === 1 && (await activeId()) === 'coordX', JSON.stringify(armed) + ', ' + await focusNote());
    // Tab enters a field with its text selected, so a Shift+Tab and Tab pair re-enters the first field that way.
    const focusInFields = () => evaluate(() => document.getElementById('coordinateFields').contains(document.activeElement));
    await key('Tab', 8, 40);
    await key('Tab', 0, 40);
    for (const [value, last] of [['6', false], ['6', false], ['18', false], ['9', true]]) {
      await cdp.send('Input.insertText', { text: value }, sid);
      if (!last) await key('Tab', 0, 40);
    }
    await key('Enter');
    const keySurface = await settles(savedProject, (project) => project && project.surfaces.some((item) => item.surfaceType === 'concrete' && item.shape.x === 6000 && item.shape.y === 6000 && item.shape.w === 18000 && item.shape.h === 9000), 'the surface created by keyboard');
    check('typing coordinates and pressing Enter creates the surface without a pointer', keySurface && (await optionCount()) === beforeKeyboard + 1 && await focusInFields(), JSON.stringify(await draftState()));
    // Two Enter presses place a tree at the drafted center of the 40 by 25 m site
    await evaluate(() => document.getElementById('drawPlantingBtn').focus());
    await key('Enter');
    await key('Enter');
    const keyPlanted = await settles(savedProject, (project) => project && project.plantings.some((item) => item.shape.cx === 20000 && item.shape.cy === 12500), 'the planting created by keyboard');
    const keyTree = keyPlanted ? (await savedProject()).plantings.find((item) => item.shape.cx === 20000 && item.shape.cy === 12500) : null;
    check('Enter on Draw planting and Enter again creates a tree that depaves the proposed pavement under it and stores its 1 m pit as 1000 mm', Boolean(keyTree) && keyTree.kind === 'tree' && keyTree.shape.type === 'circle' && keyTree.pitRadiusMm === 1000 && keyTree.groundAction === 'depave-plant' && await focusInFields(), JSON.stringify(keyTree && { kind: keyTree.kind, shape: keyTree.shape, pit: keyTree.pitRadiusMm, action: keyTree.groundAction }) + ', ' + JSON.stringify(await draftState()));
    await evaluate(() => document.getElementById('drawPlantingBtn').focus());
    await key('Enter');
    await key('Escape');
    check('Escape cancels a keyboard draft and returns focus to the draw button', await evaluate(() => document.getElementById('coordinateEditor').hidden && document.getElementById('cancelDrawBtn').hidden && document.querySelectorAll('#mapSvg .draft').length === 0) && (await activeId()) === 'drawPlantingBtn', await focusNote());
    await clickSelector('#drawSurfaceBtn');
    await evaluate(() => document.getElementById('toolPolygon').focus());
    await key('Enter');
    const vertexFocus = (await activeId()) === 'coordPoints';
    await key('Enter');
    const keyPolygon = await settles(savedProject, (project) => project && project.surfaces.filter((item) => item.shape.type === 'polygon' && item.shape.points.length === 4).length === 2, 'the polygon created by keyboard');
    const savedShapes = ((await savedProject()) || { surfaces: [] }).surfaces.map((item) => item.shape.type + ':' + (item.shape.points ? item.shape.points.length : item.shape.w)).join(' ');
    check('Enter on the Polygon tool opens a vertex editor that a second Enter finishes', vertexFocus && keyPolygon, 'vertex editor focused ' + vertexFocus + ', saved shapes ' + savedShapes);

    // A refused creation: the message sits under the toolbar and never covers a map tool, the draft and its editor
    // stay open for a correction, and the message can be dismissed
    const refuseRect = async () => {
      await clickSelector('#drawSurfaceBtn');
      await clickSelector('#toolRect');
      await typeInto('#coordX', '95');
      await clickSelector('#applyCoordinatesBtn');
    };
    const refusalState = () => evaluate(() => {
      const region = document.getElementById('validationRegion');
      const box = (node) => node.getBoundingClientRect();
      const message = region.hidden ? null : box(region);
      const covered = Array.from(document.querySelectorAll('#mapToolbar .btn')).filter((button) => { const b = box(button); return message && message.left < b.right && message.right > b.left && message.top < b.bottom && message.bottom > b.top; }).map((button) => button.id);
      const centre = (id) => { const b = box(document.getElementById(id)); const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return hit && hit.closest('button') ? hit.closest('button').id : null; };
      return {
        shown: !region.hidden, text: region.textContent.trim(), covered, hits: ['toolMeasure', 'toolRect', 'toolCircle', 'toolPolygon'].map(centre),
        draft: document.querySelectorAll('#mapSvg .draft').length, invalid: document.querySelectorAll('#mapSvg .draft.shape-invalid').length, editor: !document.getElementById('coordinateEditor').hidden, west: document.getElementById('coordX') ? document.getElementById('coordX').value : null,
      };
    });
    await refuseRect();
    const refused = await waitFor(refusalState, (value) => value.shown, 'the refusal message');
    check('a refused change shows its message below the toolbar, so it covers no map tool and a pointer reaches Measure, Rectangle, Circle, and Polygon', refused.text.includes('not applied') && refused.covered.length === 0 && refused.hits.join() === 'toolMeasure,toolRect,toolCircle,toolPolygon', JSON.stringify(refused));
    check('the refused draft stays on the map with its editor open and the typed coordinates kept', refused.draft === 1 && refused.editor && refused.west === '95', JSON.stringify(refused));
    check('the refused draft carries the shape-invalid class for a red outline', refused.invalid === 1, JSON.stringify(refused));
    for (const [id, value] of [['#coordX', '30'], ['#coordY', '18'], ['#coordW', '8'], ['#coordH', '6']]) await typeInto(id, value);
    await evaluate(() => document.getElementById('coordX').focus());
    await key('Enter');
    const corrected = await settles(savedProject, (project) => project && project.surfaces.some((item) => item.shape.type === 'rect' && item.shape.x === 30000 && item.shape.y === 18000 && item.shape.w === 8000 && item.shape.h === 6000), 'the corrected surface to be saved');
    check('after a refusal, corrected coordinates and Enter create the surface and clear the message', corrected && await evaluate(() => document.getElementById('validationRegion').hidden), JSON.stringify(await draftState()));
    // An exact half millimeter typed with a fourth decimal is stored half away from zero
    await typeInto('#coordX', '30.5005');
    await clickSelector('#applyCoordinatesBtn');
    const tie = await settles(savedProject, (project) => project && project.surfaces.some((item) => item.shape.type === 'rect' && item.shape.x === 30501 && item.shape.y === 18000), 'the typed 30.5005 m to be stored as 30501 mm');
    check('typing 30.5005 m stores 30501 mm, half away from zero', tie, 'field shows ' + (await evaluate(() => document.getElementById('coordX').value)));
    await refuseRect();
    await waitFor(refusalState, (value) => value.shown, 'the second refusal message');
    await clickSelector('#validationRegion button');
    check('the message can be dismissed, which hides it and returns focus to the open coordinate editor', await evaluate(() => document.getElementById('validationRegion').hidden && document.activeElement.id === 'coordX'), await focusNote());
    check('dismissing the message clears the shape-invalid class from the draft', await evaluate(() => document.querySelectorAll('#mapSvg .draft.shape-invalid').length === 0 && document.querySelectorAll('#mapSvg .draft').length === 1), await focusNote());
    await refuseRect();
    await waitFor(refusalState, (value) => value.shown, 'the third refusal message');
    const toolBefore = await evaluate(() => document.querySelector('#mapToolbar [data-tool][aria-pressed="true"]').id);
    await clickSelector('#toolCircle');
    check('while the message is shown a pointer click on the Circle tool still selects Circle', toolBefore === 'toolRect' && (await evaluate(() => document.querySelector('#mapToolbar [data-tool][aria-pressed="true"]').id)) === 'toolCircle', toolBefore + ' before the click, ' + await focusNote());

    // The guided demo once more, with Tab and Enter only
    // Chrome keeps tabbing from the last focused control, so the walk starts on the page's first tab stop.
    await evaluate(() => document.querySelector('.skip-link').focus());
    check('Judge demo is the next tab stop after the skip link', (await tabTo('judgeDemoBtn', 3)) >= 0, await focusNote());
    await key('Enter');
    check('Judge demo asks before replacing a plan that was edited', await evaluate(() => document.getElementById('confirmDialog').open));
    check('the question puts focus on Continue', (await activeId()) === 'confirmOkBtn', await focusNote());
    await key('Enter');
    check('opening the guide by keyboard moves focus to its main action', await evaluate(() => !document.getElementById('guidePanel').hidden && document.getElementById('guidePanel').contains(document.activeElement)), await focusNote());
    const baselineAgain = await waitFor(() => text('#cardCanopyDetail'), (value) => value.includes('129.5'), 'the baseline canopy detail');
    check('the demo restarts from the sample baseline', baselineAgain.includes('129.5'), baselineAgain);
    const keyboardSteps = [['guideNextBtn', 'Step 2 of 6'], ['applyPlanBtn', 'Step 3 of 6'], ['guideNextBtn', 'Step 4 of 6'], ['guideNextBtn', 'Step 5 of 6'], ['guideNextBtn', 'Step 6 of 6']];
    const labels = [];
    for (const [id, label] of keyboardSteps) {
      if ((await tabTo(id, 40)) < 0) break;
      await key('Enter');
      labels.push(await waitFor(() => text('#guideStepLabel'), (value) => value === label, 'the guide to show ' + label));
      if (label === 'Step 4 of 6') {
        const found = (await tabTo('cardCooling', 220)) >= 0;
        if (found) await key('Enter');
        check('an impact card can be chosen by keyboard', found && await evaluate(() => document.getElementById('cardCooling').getAttribute('aria-pressed') === 'true'), await focusNote());
      }
    }
    check('Tab and Enter carry the guide from step 1 to step 6', labels.length === keyboardSteps.length, labels.join(', '));
    check('the export step opens a dialog that holds focus', await evaluate(() => document.getElementById('exportMenu').open && document.getElementById('exportMenu').contains(document.activeElement)), await focusNote());
    await key('Escape');
    check('closing the export dialog returns focus to the guide', (await activeId()) === 'guideFinishBtn', await focusNote());
    await key('Enter');
    check('the guide closes by keyboard and focus returns to Judge demo', await evaluate(() => document.getElementById('guidePanel').hidden) && (await activeId()) === 'judgeDemoBtn', await focusNote());

    // Escape on the guide, and Ctrl+Z inside and outside a text field
    await evaluate(() => document.getElementById('judgeDemoBtn').focus());
    await key('Enter');
    await key('Enter');
    await waitFor(() => evaluate(() => !document.getElementById('guidePanel').hidden), Boolean, 'the guide to reopen');
    await key('Escape');
    check('Escape closes the guide and returns focus to Judge demo', await evaluate(() => document.getElementById('guidePanel').hidden) && (await activeId()) === 'judgeDemoBtn', await focusNote());
    const canopyBeforeFieldUndo = await text('#cardCanopyValue');
    await evaluate(() => document.getElementById('projectName').focus());
    await key('Tab', 8, 40);
    await key('Tab', 0, 40);
    await cdp.send('Input.insertText', { text: 'Typed by the smoke test' }, sid);
    await key('z', 2);
    const afterFieldUndo = await evaluate(() => ({ toast: document.getElementById('toastRegion').textContent }));
    check('Ctrl+Z inside a text field never runs the plan level undo', !/Undid/.test(afterFieldUndo.toast) && (await text('#cardCanopyValue')) === canopyBeforeFieldUndo, canopyBeforeFieldUndo + ' before and after, toast ' + JSON.stringify(afterFieldUndo.toast));
    await key('Tab');
    await waitFor(savedProject, (project) => project && project.projectName === 'Typed by the smoke test', 'the typed name to be saved');
    await evaluate(() => document.getElementById('judgeDemoBtn').focus());
    await key('z', 2);
    check('Ctrl+Z outside a text field still undoes the last plan change', await settles(savedProject, (project) => project && project.projectName !== 'Typed by the smoke test', 'undo of the name'), await text('#toastRegion'));

    // Mute toggle, interface sounds, and the in-game AI disclosure
    const muteState = () => evaluate(() => ({
      pressed: document.getElementById('muteBtn').getAttribute('aria-pressed'),
      label: document.getElementById('muteState').textContent,
      stored: localStorage.getItem('leaf-city-muted-v1'),
      master: window.__gains && window.__gains.length ? window.__gains[0].gain.value : null,
    }));
    check('the game UI carries the AI disclosure footer', await evaluate(() => {
      const footer = document.querySelector('.app-footer');
      return Boolean(footer) && footer.textContent === "AI coding tools wrote most of the code and tests under Aariv's direction." && footer.getClientRects().length > 0;
    }));
    for (const [width, height] of [[640, 360], [960, 540], [390, 844], [1280, 800]]) {
      await setViewport(width, height);
      const spot = await evaluate(() => {
        const button = document.getElementById('muteBtn').getBoundingClientRect();
        const footer = document.querySelector('.app-footer');
        return { w: Math.round(button.width), h: Math.round(button.height), top: Math.round(button.top), overflow: document.documentElement.scrollWidth - window.innerWidth, footer: Boolean(footer) && footer.getClientRects().length > 0, page: document.documentElement.scrollHeight };
      });
      check('mute button near the top and disclosure present at ' + width + 'x' + height + ' with no sideways overflow', spot.w > 0 && spot.top >= 0 && spot.top < 120 && spot.overflow <= 0 && spot.footer && (width > 759 || spot.h >= 44), JSON.stringify(spot));
      if (width === 1280) check('the page still does not scroll at 1280 by 800 with the footer', spot.page <= 801, String(spot.page));
    }
    await setViewport(1440, 900);
    await evaluate(() => document.getElementById('muteBtn').focus());
    await key('Enter');
    const keyMuted = await muteState();
    check('the mute toggle works from the keyboard and persists', keyMuted.pressed === 'true' && keyMuted.label === 'Muted' && keyMuted.stored === '1', JSON.stringify(keyMuted));
    await clickSelector('#muteBtn');
    const unmutedOnce = await muteState();
    check('unmuting restores the label and a live master gain', unmutedOnce.pressed === 'false' && unmutedOnce.label === 'On' && unmutedOnce.stored === '0' && unmutedOnce.master === 1, JSON.stringify(unmutedOnce));
    await clickSelector('#muteBtn');
    const mutedTwice = await muteState();
    check('muting silences the master gain immediately', mutedTwice.pressed === 'true' && mutedTwice.master === 0, JSON.stringify(mutedTwice));
    await cdp.send('Page.reload', {}, sid);
    await loaded();
    const afterReload = await muteState();
    check('the muted choice survives a reload', afterReload.pressed === 'true' && afterReload.label === 'Muted' && afterReload.stored === '1', JSON.stringify(afterReload));

    // Start each viewport on the untouched sample. Click the map without scrolling it into view.
    const canvasSnapshot = () => evaluate(() => document.querySelector('#mapCanvas').toDataURL());
    const motion = value => cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value }],
    }, sid);
    for (const [width, height] of [[640, 360], [390, 844], [1280, 800]]) {
      const size = width + 'x' + height;
      await setViewport(width, height);
      await motion('no-preference');
      // Clear the test site's storage after the app's pagehide autosave.
      await evaluate(() => {
        window.scrollTo(0, 0);
        window.addEventListener('pagehide', () => localStorage.clear(), { once: true });
      });
      await cdp.send('Page.reload', {}, sid);
      await loaded();
      await sleep(300);
      check('fresh sample at ' + size, await proposedCount() === 17 && await optionCount() === 24);
      const start = await canvasSnapshot();
      await sleep(240);
      check('canopy movement at ' + size, start !== await canvasSnapshot());
      const place = async east => {
        await clickSelector('#quickTree');
        const site = await evaluate(() => {
          const box = document.querySelector('#mapSvg .shape').getBoundingClientRect();
          const rail = document.querySelector('#leftRail').getBoundingClientRect();
          const mute = document.querySelector('#muteBtn').getBoundingClientRect();
          return { x: box.left, y: box.top, w: box.width, h: box.height, scroll: scrollY,
            bottom: innerWidth < 760 ? rail.top : innerHeight, mute: mute.height };
        });
        await click(site.x + site.w * east / 80, site.y + site.h * 0.45);
        return site;
      };
      const site = await place(38);
      check('map and 44px Sound above fold at ' + size, site.scroll === 0 && site.y >= 56 &&
        site.y + site.h <= site.bottom && site.mute >= 44 && await overflow() === 0, JSON.stringify(site));
      await place(43);
      await sleep(180);
      const feedback = await evaluate(() => ({
        badge: document.querySelector('.gain text')?.textContent,
        gold: document.querySelectorAll('.corridor path[stroke="#ffe990"]').length,
        blue: document.querySelectorAll('.corridor path[stroke="#76e5ff"]').length,
        selected: document.querySelector('#objectSelect').value,
        notices: document.querySelectorAll('.planted').length,
        notes: window.__tones, overflow: document.documentElement.scrollWidth - innerWidth,
        error: document.querySelector('#validationRegion').textContent,
      }));
      check('real corridor placement and rising planting notes at ' + size, feedback.gold > 0 && feedback.blue === 1 &&
        feedback.badge?.includes('link') && feedback.selected.startsWith('planting:') &&
        feedback.notes.includes(330) && feedback.notes.includes(370) && feedback.notes.includes(740) &&
        feedback.notices === 1 && feedback.overflow === 0, JSON.stringify(feedback));
      await shot('corridor-' + size);
      await motion('reduce');
      await clickSelector('#muteBtn');
      await place(48);
      const still = await canvasSnapshot();
      await sleep(250);
      check('muted placement keeps static corridor with reduced motion at ' + size, still === await canvasSnapshot() &&
        await evaluate(count => window.__tones.length === count && document.querySelector('.corridor path') !== null &&
          !document.querySelector('.corridor').getAnimations({ subtree: true }).length, feedback.notes.length));
      await waitFor(() => evaluate(() => !document.querySelector('.corridor')), Boolean, 'corridor to clear');
    }

    // Thermal lens, live placement preview and one key undo, driven with a real pointer and keyboard.
    for (const [width, height] of [[640, 360], [390, 844], [1280, 800]]) {
      const size = width + 'x' + height;
      await setViewport(width, height);
      await motion('reduce');
      await evaluate(() => {
        window.scrollTo(0, 0);
        window.addEventListener('pagehide', () => localStorage.clear(), { once: true });
      });
      await cdp.send('Page.reload', {}, sid);
      await loaded();
      await clickSelector('#sampleToggle');
      await waitFor(savedProject, (project) => project && project.plantings.length === 3, 'the existing site to save');
      await evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
      const lens = () => evaluate(() => {
        const box = (selector) => { const b = document.querySelector(selector).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, h: b.height }; };
        return { on: document.querySelector('#lensBtn').getAttribute('aria-pressed') === 'true', key: !document.querySelector('#lensKey').hidden,
          mean: document.querySelector('#lensMean').textContent, tiles: Array.from(document.querySelectorAll('.lens-tile'), (node) => node.textContent),
          button: box('#lensBtn'), undo: box('#undoBtn'), legend: box('#lensKey'), site: box('#mapSvg .shape'), canvas: document.querySelector('#mapCanvas').toDataURL() };
      });
      const clear = (a, b) => a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
      const off = await lens();
      await key('t');
      const lit = await lens();
      check('T turns on the thermal lens at ' + size, !off.on && !off.tiles.length && lit.on && lit.key && lit.canvas !== off.canvas && lit.mean === 'Est. air avg +1.1 °C' &&
        lit.tiles.length >= 20 && lit.tiles.includes('0') && lit.tiles.some((value) => Number(value) >= 3) && lit.tiles.some((value) => Number(value) <= -2), lit.mean + ' ' + lit.tiles.join(' '));
      check((width < 760 ? '44px' : 'desktop') + ' lens and undo buttons stay in view and clear of the site at ' + size, [lit.button, lit.undo].every((box) => box.h >= (width < 760 ? 44 : 32)) && lit.button.t >= 0 && lit.undo.b <= height &&
        [lit.button, lit.undo].every((box) => clear(box, lit.site) && clear(box, lit.legend)) && clear(lit.legend, lit.site) && await overflow() <= 0, JSON.stringify([lit.button, lit.undo, lit.legend, lit.site]));
      await shot('lens-' + size);
      await key('t');
      check('T again restores the plain map at ' + size, (await lens()).canvas === off.canvas);
      await clickSelector('#lensBtn');
      check('the Thermal button turns the lens on at ' + size, (await lens()).on);
      const before = await savedProject();
      await clickSelector('#quickTree');
      const target = await evaluate(() => { const b = document.querySelector('#mapSvg .shape').getBoundingClientRect(); return { x: b.left + b.width * 0.3, y: b.top + b.height * 0.55 }; });
      await mouse('mouseMoved', target.x, target.y, { button: 'none', buttons: 0 });
      const promised = await waitFor(() => text('.gain-next text'), Boolean, 'the placement preview');
      const forecast = await text('#lensMean');
      check('hovering previews cooling, the crown and the city average at ' + size, /^-\d.* avg surface/.test(promised) && / → /.test(forecast) &&
        await evaluate(() => document.querySelector('.preview .draft') !== null) && E.stableStringify(await savedProject()) === E.stableStringify(before), promised + ' | ' + forecast);
      await shot('preview-' + size);
      // A real hand shakes, so the pointer slips 3 px while the button is down.
      await mouse('mousePressed', target.x, target.y);
      await mouse('mouseMoved', target.x + 2, target.y + 2);
      await mouse('mouseReleased', target.x + 2, target.y + 2);
      await sleep(120);
      const placed = await text('.gain text');
      const reached = await text('#lensMean');
      check('the placed tree delivers exactly what the preview said at ' + size, placed === promised && reached === 'Est. air avg ' + forecast.split(' → ')[1], placed + ' | ' + reached);
      check('the placement is saved and Undo is ready at ' + size, (await waitFor(savedProject, (project) => project.plantings.length === 4, 'the tree to save')) && await evaluate(() => !document.querySelector('#undoBtn').disabled));
      if (width === 1280) {
        await evaluate(() => { document.querySelector('#projectName').focus(); document.querySelector('#projectName').select(); });
        await key('z');
        await key('t');
        check('T and Z stay ordinary letters inside a text field', (await evaluate(() => document.querySelector('#projectName').value)) === 'zt' && (await lens()).on && await optionCount() === 8);
        await evaluate((name) => { document.querySelector('#projectName').value = name; }, before.projectName);
      }
      await evaluate(() => document.activeElement.blur());
      await key('z');
      const undone = await waitFor(savedProject, (project) => project.plantings.length === 3, 'the undone plan to save');
      check('Z restores the exact earlier plan and heat map at ' + size, E.stableStringify(undone) === E.stableStringify(before) && (await text('#lensMean')) === lit.mean);
      if (width === 390) {
        await clickSelector('#quickTree');
        await evaluate(() => window.scrollTo(0, 0));
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }, sid);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [target] }, sid);
        const held = await waitFor(() => text('.gain-next text'), Boolean, 'the preview under a finger');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sid);
        const tapped = await waitFor(() => text('.gain text'), Boolean, 'the tapped tree');
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }, sid);
        check('a held finger previews the tree it then plants', held === promised && tapped === held, held + ' | ' + tapped);
      }
      if (width === 1280) {
        await evaluate(() => document.querySelector('#quickTree').focus());
        await key('Enter');
        const seeded = await waitFor(() => text('.gain-next text'), Boolean, 'the drafted tree preview');
        await typeInto('#coordX', '24');
        await typeInto('#coordY', '22.5');
        const typed = await waitFor(() => text('.gain-next text'), (value) => value && value !== seeded, 'the preview to follow the typed coordinates');
        await evaluate(() => document.querySelector('#coordY').focus());
        await key('Enter');
        check('typed coordinates preview the tree that Enter plants', typed === await text('.gain text'), seeded + ' | ' + typed);
      }
      await motion('no-preference');
    }

    await motion('no-preference');
    await evaluate(() => window.addEventListener('pagehide', () => localStorage.clear(), { once: true }));
    await cdp.send('Page.navigate', { url: base + '/embed' }, sid);
    const embedded = await waitFor(() => evaluate(() => {
      const doc = document.querySelector('iframe')?.contentDocument;
      const board = doc?.querySelector('#mapSvg .shape')?.getBoundingClientRect();
      if (!board?.width) return null;
      const button = doc.getElementById('quickTree').getBoundingClientRect();
      return { x: button.x + button.width / 2, y: button.y + button.height / 2,
        treeX: board.x + board.width * 0.475, treeY: board.y + board.height * 0.45 };
    }), Boolean, 'embedded board');
    await click(embedded.x, embedded.y);
    await click(embedded.treeX, embedded.treeY);
    const frameResult = await evaluate(() => {
      const doc = document.querySelector('iframe').contentDocument;
      return { scroll: doc.defaultView.scrollY, overflow: doc.documentElement.scrollWidth - 640,
        badge: doc.querySelector('.gain text')?.textContent };
    });
    check('640x360 iframe supports a linked tree without scrolling', frameResult.scroll === 0 &&
      frameResult.overflow === 0 && frameResult.badge?.includes('link'), JSON.stringify(frameResult));
    await shot('embedded');

    // Phantom-press regression: a window blur or hidden tab in the middle of a pointer drag
    // must cancel the in-progress gesture, so the next move drags nothing and the next release
    // commits no shape the pointer never finished. Without this the drag state survives the
    // blur and the following hover keeps drawing and committing.
    await cdp.send('Page.navigate', { url: base + '/' }, sid);
    await loaded();
    await sleep(300);
    {
      const stage = await rect('#mapStage');
      await clickSelector('#drawSurfaceBtn');
      await sleep(120);
      const objectsBefore = await optionCount();
      const x1 = stage.x + stage.w * 0.61, y1 = stage.y + stage.h * 0.4;
      const x2 = stage.x + stage.w * 0.73, y2 = stage.y + stage.h * 0.22;
      const x3 = stage.x + stage.w * 0.45, y3 = stage.y + stage.h * 0.62;
      await mouse('mouseMoved', x1, y1, { button: 'none', buttons: 0 });
      await mouse('mousePressed', x1, y1);
      await mouse('mouseMoved', x2, y2);
      await sleep(80);
      const draftMidDrag = await evaluate(() => document.querySelectorAll('#mapSvg .draft').length);
      // A real window blur, as an app switch or alt-tab produces: focus another target and return.
      const { targetId: blurTarget } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      await cdp.send('Target.activateTarget', { targetId: blurTarget });
      await sleep(200);
      await cdp.send('Target.activateTarget', { targetId });
      await sleep(200);
      await cdp.send('Target.closeTarget', { targetId: blurTarget }).catch(() => {});
      const draftAfterBlur = await evaluate(() => document.querySelectorAll('#mapSvg .draft').length);
      // With no button held, a move must not drag the canceled gesture.
      await mouse('mouseMoved', x3, y3, { button: 'none', buttons: 0 });
      await sleep(80);
      const draftAfterMove = await evaluate(() => document.querySelectorAll('#mapSvg .draft').length);
      await mouse('mouseReleased', x3, y3);
      await sleep(200);
      const objectsAfter = await optionCount();
      check('a window blur mid-drag cancels the gesture, so no phantom shape follows the cursor or commits',
        draftMidDrag === 1 && draftAfterBlur === 0 && draftAfterMove === 0 && objectsAfter === objectsBefore,
        'draft mid-drag ' + draftMidDrag + ', after blur ' + draftAfterBlur + ', after move ' + draftAfterMove + ', objects ' + objectsBefore + ' to ' + objectsAfter);
    }

    check('no console errors, page errors, or failed requests', problems.length === 0, problems.join(' | '));
    exitCode = failures === 0 ? 0 : 1;
  } catch (error) {
    check('smoke run completed without throwing', false, error.message + (problems.length ? ' Page problems: ' + problems.join(' | ') : ''));
    try {
      const state = await evaluate(() => ({
        selected: document.getElementById('objectSelect').value,
        editorHidden: document.getElementById('coordinateEditor').hidden,
        fields: Array.from(document.querySelectorAll('#coordinateFields input, #coordinateFields textarea')).map((node) => node.id),
        tool: Array.from(document.querySelectorAll('#mapToolbar [data-tool][aria-pressed="true"]')).map((node) => node.id),
        message: document.getElementById('validationRegion').textContent,
      }));
      process.stdout.write('  Page state at failure ' + JSON.stringify(state) + '\n');
    } catch (diagnosticError) {
      process.stdout.write('  No page state available\n');
    }
  } finally {
    cdp.close();
    chrome.child.kill();
    await new Promise((done) => {
      chrome.child.once('exit', done);
      setTimeout(done, 3000);
    });
    await new Promise((done) => server.close(done));
    if (KEEP) process.stdout.write('Output kept in ' + OUT + '\n');
    else rmSync(OUT, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  process.stdout.write(passed + ' passed, ' + failures + ' failed\n');
  process.exit(exitCode);
}

main();
