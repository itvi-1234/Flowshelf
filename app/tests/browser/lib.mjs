import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import net from 'node:net';

export const DIR = new URL('./out', import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
}

export async function launch({ width = 1400, height = 1000, profile = 'prof-' + process.pid } = {}) {
  const port = await freePort();
  const ud = DIR + '/' + profile;
  mkdirSync(ud, { recursive: true });
  const proc = spawn('google-chrome', ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + ud,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=' + width + ',' + height, 'about:blank'], { stdio: 'ignore' });
  let list;
  for (let i = 0; i < 50; i++) {
    try { list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json(); if (list.find((t) => t.type === 'page')) break; } catch (e) {}
    await sleep(100);
  }
  const page = list.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pending = new Map(); const handlers = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    else if (m.method) handlers.forEach((h) => h(m));
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const logs = [];
  let dialogAccept = true; const dialogs = [];
  handlers.push((m) => {
    if (m.method === 'Runtime.consoleAPICalled') logs.push('console.' + m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Log.entryAdded') logs.push('log.' + m.params.entry.level + ': ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: dialogAccept }); }
  });
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable'); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const api = {
    send, logs, dialogs, setDialog(v) { dialogAccept = v; },
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + '\n' + expr);
      return r.result.value;
    },
    async goto(url) {
      const loaded = new Promise((r) => { const h = (m) => { if (m.method === 'Page.loadEventFired') { handlers.splice(handlers.indexOf(h), 1); r(); } }; handlers.push(h); });
      await send('Page.navigate', { url }); await loaded; await sleep(300);
    },
    async rect(sel) {
      return api.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; e.scrollIntoView({block:'center',behavior:'instant'}); const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2};})()`);
    },
    async r(sel) { return api.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2};})()`); },
    async mouse(type, x, y, extra = {}) { await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra }); },
    async move(x, y, buttons = 0) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons }); },
    async click(x, y) { await api.move(x, y); await api.mouse('mousePressed', x, y); await api.mouse('mouseReleased', x, y); await sleep(80); },
    async drag(x1, y1, x2, y2, steps = 10) {
      await api.move(x1, y1); await api.mouse('mousePressed', x1, y1);
      for (let i = 1; i <= steps; i++) { await api.move(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, 1); await sleep(10); }
      await api.mouse('mouseReleased', x2, y2); await sleep(100);
    },
    async clickSel(sel) { const r = await api.rect(sel); if (!r) throw new Error('no ' + sel); await api.click(r.cx, r.cy); return r; },
    async key(key, code, keyCode, mods = 0) {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers: mods });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers: mods });
      await sleep(60);
    },
    async type(text) { await send('Input.insertText', { text }); await sleep(60); },
    // Waits until the expression is true in the page.
    async until(expr, what, ms = 5000) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await api.eval(`!!(${expr})`)) return;
      throw new Error('waited too long for ' + what);
    },
    async shot(name) { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(DIR + '/' + name + '.png', Buffer.from(r.data, 'base64')); },
    async close() { try { ws.close(); } catch (e) {} proc.kill('SIGKILL'); }
  };
  return api;
}

export const K = {
  Delete: ['Delete', 'Delete', 46], Backspace: ['Backspace', 'Backspace', 8], Tab: ['Tab', 'Tab', 9], Escape: ['Escape', 'Escape', 27],
  ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowRight: ['ArrowRight', 'ArrowRight', 39], ArrowDown: ['ArrowDown', 'ArrowDown', 40], Enter: ['Enter', 'Enter', 13], Space: [' ', 'Space', 32]
};

// ---------- helpers for the tests ----------
// The address of the site, with its base path and without the last slash.
export const SITE = (process.env.SITE_URL || 'http://127.0.0.1:8791').replace(/\/+$/, '');
// The two screens of the page tests. SWAP_THEMES=1 turns the themes around, for pictures of all four.
export const LOOKS = process.env.SWAP_THEMES ? [[1366, 768, 'light'], [390, 844, 'dark']] : [[1366, 768, 'dark'], [390, 844, 'light']];
const STORE = 'flowshelf-builder-v1';

// Runs one test: opens the page (the builder: with nothing saved), gives (p, ok) to fn, checks
// that the console has no errors, then cleans up and sets the exit code.
// size: width and height. fake: a script that runs in every page before its own, for made-up
// answers from the network. quiet: console lines that are fine.
export const builderTest = (name, fn, size = {}) => pageTest(name, 'builder.html', fn, size);
export async function pageTest(name, path, fn, { fake, quiet, ...size } = {}) {
  const profile = 'prof-' + name + '-' + process.pid;
  let fails = 0, p;
  const ok = (pass, text) => { console.log((pass ? 'PASS ' : 'FAIL ') + text); if (!pass) fails++; };
  try {
    p = await launch({ width: 1400, height: 900, ...size, profile });
    Object.assign(p, {
      url: SITE + '/' + path,
      count: (sel) => p.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`),
      text: (sel) => p.eval(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`),
      // In the page, not hidden, and with a size.
      shown: (sel) => p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; const r=e.getBoundingClientRect(); return r.width>0 && r.height>0 && getComputedStyle(e).visibility!=='hidden'})()`),
      wide: () => p.eval(`document.documentElement.scrollWidth - innerWidth`),
      theme: (t) => p.eval(`document.documentElement.dataset.theme='${t}'; 1`),
      size: async (width, height) => { await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(300); },
      saved: () => p.eval(`JSON.parse(localStorage.getItem('${STORE}')||'null')`),
      // Clicks a block's title.
      async pick(id) { const r = await p.r(`.bnode[data-id="${id}"] .bnode__title`); if (!r) throw new Error('no block ' + id); await p.click(r.cx, r.cy); await sleep(200); },
      // Clicks the first button whose text or label starts with this.
      async press(label) {
        const at = await p.eval(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getClientRects().length && ((b.textContent||'').trim().startsWith(${JSON.stringify(label)})||(b.getAttribute('aria-label')||'').startsWith(${JSON.stringify(label)}))); if(!b) return null; b.scrollIntoView({block:'nearest',behavior:'instant'}); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        if (!at) throw new Error('no button "' + label + '"');
        await p.click(at.x, at.y); await sleep(200);
      },
    });
    if (fake) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: fake });
    await p.goto(p.url);
    await p.eval(`localStorage.clear(); 1`);
    await p.goto(p.url);
    if (path === 'builder.html') await p.until(`document.querySelectorAll('.bnode').length > 0`, 'blocks on the canvas');
    await fn(p, ok);
    const errs = p.logs.filter((l) => /EXCEPTION|error|warning/i.test(l) && !quiet?.test(l));
    ok(!errs.length, 'no console errors ' + errs.join(' | '));
  } catch (e) {
    ok(false, 'stopped: ' + (e?.stack || e));
    if (p) await p.shot(name + '-stopped').catch(() => {});
  } finally {
    if (p) await p.close();
    await sleep(100);
    rmSync(DIR + '/' + profile, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(fails ? fails + ' FAIL' : 'ALL PASS');
  if (fails) process.exitCode = 1;
}
