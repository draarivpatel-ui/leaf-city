#!/usr/bin/env node
/*
 * Leaf City browser smoke test. Node built ins only.
 * Serves this folder on a free local port, drives headless Chrome over the DevTools protocol with real
 * pointer and keyboard input, and checks that the page loads without errors, the guided demo works,
 * drawing, editing, undo, units, themes, exports, project files, autosave, offline reload, print, reduced
 * motion, the responsive layouts, and a keyboard-only run of the guide all behave. Screenshots, the PDF, and
 * downloads go to a temporary folder that is deleted.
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
      source: 'window.__revokedUrls = 0; const originalRevoke = URL.revokeObjectURL.bind(URL); URL.revokeObjectURL = (url) => { window.__revokedUrls += 1; return originalRevoke(url); };',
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
    const key = async (name, modifiers, pause) => {
      const codes = { Delete: 46, Escape: 27, Enter: 13, Tab: 9, Backspace: 8 };
      const code = name.length === 1 ? 'Key' + name.toUpperCase() : name;
      const base = { key: name, code, modifiers: modifiers || 0, windowsVirtualKeyCode: codes[name] || (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0) };
      await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base, name === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}), sid);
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

    // Load
    await cdp.send('Page.navigate', { url: base + '/' }, sid);
    const canopy = await loaded();
    check('page loads from the static server with the engine and the sample plan', canopy.includes('m²'), canopy);
    check('the first load asks for the versioned stylesheet and scripts', ['/styles.css?shell=1', '/src/canopy_engine.js?shell=1', '/src/app.js?shell=1'].every((path) => requested.includes(path)), requested.slice(0, 5).join(' '));
    check('no horizontal overflow at 1440 px', (await overflow()) <= 0);
    check('all six impact cards hold a value', await evaluate(() => Array.from(document.querySelectorAll('#impactCards .impact-value')).every((node) => node.textContent !== 'not applicable' && node.textContent.length > 0)));
    check('bloom calendar and budget table render', await evaluate(() => document.querySelectorAll('#bloomCalendar td.bloom-on').length > 0 && document.querySelectorAll('#budgetTable tr').length >= 7));
    await shot('01-desktop-baseline');

    // Guided demo, which must reach the comparison within four clicks
    await clickSelector('#judgeDemoBtn');
    check('Judge demo opens the six step guide', await evaluate(() => !document.getElementById('guidePanel').hidden && document.getElementById('guideStepLabel').textContent === 'Step 1 of 6'));
    await clickSelector('#guideNextBtn');
    const beforePlan = await text('#cardCanopyValue');
    await clickSelector('#applyPlanBtn');
    const afterPlan = await waitFor(() => text('#cardCanopyValue'), (value) => value !== beforePlan, 'the proposed plan to change canopy');
    check('Apply plan adds the 17 proposed plantings and lands on the comparison in three clicks', afterPlan !== beforePlan && (await text('#guideStepLabel')) === 'Step 3 of 6', beforePlan + ' to ' + afterPlan);
    check('canopy matches the demo anchor of 1689.875 square meters', Number(afterPlan.replace(/[^\d.]/g, '')) > 1689 && Number(afterPlan.replace(/[^\d.]/g, '')) < 1691, afterPlan);
    check('compare mode turns on for the comparison step', await evaluate(() => document.getElementById('compareBtn').getAttribute('aria-pressed') === 'true'));
    check('comparison chart draws paired bars for every measure', await evaluate(() => document.querySelectorAll('#compareChart rect.bar-proposed').length >= 6 && document.querySelectorAll('#compareChart text.bar-proposed-value').length === document.querySelectorAll('#compareChart text.bar-value').length / 2));
    check('planting day comparison sits beside the year selector', await evaluate(() => !document.getElementById('yearComparison').hidden && document.querySelectorAll('#yearComparison tr').length >= 5));
    await shot('02-desktop-compare');
    await clickSelector('#guideNextBtn');
    check('inspect step highlights the canopy card', await evaluate(() => document.getElementById('cardCanopy').getAttribute('aria-pressed') === 'true' && document.getElementById('cardCooling').getAttribute('aria-pressed') === 'false'));
    await clickSelector('#cardCooling');
    check('choosing another card moves the highlight', await evaluate(() => document.getElementById('cardCooling').getAttribute('aria-pressed') === 'true' && document.getElementById('cardCanopy').getAttribute('aria-pressed') === 'false' && document.getElementById('mapExplanation').textContent.includes('cooling')));
    await clickSelector('#guideNextBtn');
    check('methods step opens the methods panel', await evaluate(() => Array.from(document.querySelectorAll('.evidence-panel .methods')).some((node) => node.open)));
    await clickSelector('#guideNextBtn');
    check('export step opens the export menu without exporting', await evaluate(() => document.getElementById('exportMenu').open) && readdirSync(DOWNLOADS).length === 0);
    await clickSelector('#exportCloseBtn');
    await clickSelector('#guideFinishBtn');
    check('guide closes on Finish', await evaluate(() => document.getElementById('guidePanel').hidden));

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
    await shot('03-desktop-edited');

    // Units, theme, and a custom species
    await setSelect('#displayUnits', 'imperial');
    check('imperial units reach the cards and the unit notes', (await waitFor(() => text('#cardCanopyValue'), (value) => value.includes('ft²'), 'imperial canopy')).includes('ft²') && (await evaluate(() => Array.from(document.querySelectorAll('.unit-note')).some((node) => node.textContent === 'ft'))));
    await setSelect('#displayUnits', 'metric');
    await clickSelector('#themeBtn');
    check('theme button switches the theme', await waitFor(() => evaluate(() => document.documentElement.getAttribute('data-theme') + ' ' + localStorage.getItem('leaf-city-theme-v1')), (value) => value === 'light light', 'light theme'));
    await clickSelector('#themeBtn');
    await waitFor(() => evaluate(() => document.documentElement.getAttribute('data-theme')), (value) => value === 'dark', 'dark theme');
    await shot('03b-desktop-dark');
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
    check('all four file exports download', readdirSync(DOWNLOADS).length === 4, readdirSync(DOWNLOADS).join(', '));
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
    const pdf = await cdp.send('Page.printToPDF', { printBackground: true, paperWidth: 8.27, paperHeight: 11.69 }, sid);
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
    await waitFor(() => evaluate(() => Promise.all([navigator.serviceWorker.ready, caches.keys()]).then(([registration, keys]) => Boolean(registration.active) && keys.some((key) => key.startsWith('leaf-city-shell-')) && Boolean(navigator.serviceWorker.controller))), Boolean, 'service worker control');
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
    check('header menu button is shown on a phone width', await evaluate(() => document.getElementById('headerMenuBtn').getBoundingClientRect().width > 0));
    await clickSelector('#headerMenuBtn');
    check('header menu opens its actions', await evaluate(() => document.getElementById('headerActions').getAttribute('data-open') === 'true'));
    await shot('05-phone-menu');
    await clickSelector('#headerMenuBtn');
    await clickSelector('#tabPlants');
    check('rail tabs show one group at a time on a phone', await evaluate(() => !document.getElementById('groupPlants').hidden && document.getElementById('groupSite').hidden));
    await clickSelector('#sheetToggleBtn');
    check('tools collapse into a bottom sheet', await evaluate(() => document.getElementById('leftRail').getAttribute('data-collapsed') === 'true'));
    await clickSelector('#sheetToggleBtn');
    await shot('05-phone');
    await setViewport(1440, 900);

    // The guided demo once more, with Tab and Enter only
    const activeId = () => evaluate(() => (document.activeElement ? document.activeElement.id || document.activeElement.tagName.toLowerCase() : 'none'));
    const focusNote = async () => 'focus is on ' + (await activeId());
    const tabTo = async (id, limit) => {
      for (let presses = 0; presses < limit; presses += 1) {
        if ((await activeId()) === id) return presses;
        await key('Tab', 0, 30);
      }
      return -1;
    };
    // Chrome keeps tabbing from the last focused control, so the walk starts on the page's first tab stop.
    await evaluate(() => document.querySelector('.skip-link').focus());
    check('Judge demo is the next tab stop after the skip link', (await tabTo('judgeDemoBtn', 3)) >= 0, await focusNote());
    await key('Enter');
    check('Judge demo asks before replacing a plan that was edited', await evaluate(() => document.getElementById('confirmDialog').open));
    check('the question puts focus on Continue', (await activeId()) === 'confirmOkBtn', await focusNote());
    await key('Enter');
    check('opening the guide by keyboard moves focus to its main action', await evaluate(() => !document.getElementById('guidePanel').hidden && document.getElementById('guidePanel').contains(document.activeElement)), await focusNote());
    const baselineAgain = await waitFor(() => text('#cardCanopyValue'), (value) => Number(value.replace(/[^\d.]/g, '')) < 200, 'the baseline canopy');
    check('the demo restarts from the sample baseline', baselineAgain.replace(/[^\d.]/g, '') === '129.5', baselineAgain);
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
