import { launch, sleep, K, DIR } from './lib.mjs';
const BASE = process.env.SITE_URL || 'http://127.0.0.1:8790';
import { rmSync } from 'node:fs';
const prof = 'prof-edge-' + process.pid;
const p = await launch({ width: 1400, height: 1000, profile: prof });
const URL = BASE + '/builder.html';
await p.goto(URL); await p.eval(`localStorage.clear(); 1`); await p.goto(URL);
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
await p.eval(`document.querySelector('.bnode').scrollIntoView({block:'center'}); 1`); await sleep(200);
const edges = () => p.eval(`JSON.parse(localStorage.getItem('flowshelf-builder-v1')||'null')?.edges.map(e=>e.from+'>'+e.to).join(' ')`);
// default graph may not be saved yet; force a save by reading compile graph count of paths
const nEdges = () => p.eval(`document.querySelectorAll('.bedge').length`);
const mid = (i) => p.eval(`(()=>{const h=document.querySelectorAll('.bedge__hit')[${i}]; const L=h.getTotalLength(); const pt=h.getPointAtLength(L/2); const m=h.getScreenCTM(); return {x: pt.x*m.a+m.e, y: pt.y*m.d+m.f}})()`);
const menu = () => p.eval(`(()=>{const m=document.querySelector('.bmenu'); const r=m.getBoundingClientRect(); const s=getComputedStyle(m); return {hidden:m.hidden, x:r.x, y:r.y, w:r.width, bg:s.backgroundColor, focus: document.activeElement===m.querySelector('.bmenu__item')}})()`);
const tipText = await p.eval(`document.querySelector('.bedge__hit title')?.textContent`);
ok(tipText === 'Right-click to remove this line', 'line has a hover tip: ' + tipText);
const e0 = await nEdges();
let m = await mid(1);
const rc = async (pt) => { await p.move(pt.x, pt.y); await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'right', buttons: 2, clickCount: 1 }); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'right', buttons: 0, clickCount: 1 }); await sleep(250); };
await rc(m);
let mm = await menu();
ok(!mm.hidden && Math.abs(mm.x - m.x) < 4 && Math.abs(mm.y - m.y) < 4, 'right-click opens the menu at the cursor ' + JSON.stringify(mm));
ok(mm.focus, 'menu item has focus');
ok(mm.bg !== 'rgba(0, 0, 0, 0)', 'menu has a background ' + mm.bg);
ok(await p.eval(`document.querySelectorAll('.bedge.is-selected').length`) === 1, 'the line is selected');
await p.shot('edge-menu');
// Esc closes, nothing removed
await p.key(...K.Escape); await sleep(100);
ok((await menu()).hidden && await nEdges() === e0, 'Esc closes the menu, line stays');
// outside click closes
await rc(m); await p.click(20, 500); await sleep(100);
ok((await menu()).hidden && await nEdges() === e0, 'click outside closes the menu, line stays');
// remove via menu
await rc(m);
const item = await p.r('.bmenu__item'); await p.click(item.cx, item.cy); await sleep(250);
ok((await menu()).hidden, 'menu closes after Remove line');
ok(await nEdges() === e0 - 1, `line removed (${e0} -> ${await nEdges()})`);
const saved = await edges();
ok(saved && saved.split(' ').length === e0 - 1, 'saved graph has one line less: ' + saved);
// keyboard: open menu, Enter removes
m = await mid(0); await rc(m);
await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await sleep(250);
ok(await nEdges() === e0 - 2, 'Enter on the menu item removes the line');
// right-click on empty canvas: no custom menu
await rc({ x: 400, y: 700 }); ok((await menu()).hidden, 'right-click on empty canvas does not open the line menu');
// how it works step
await p.click(400, 700); await sleep(150);
ok(await p.eval(`document.body.innerText.includes('To remove a line, right-click it')`), 'How it works mentions removing lines');
await p.eval(`document.documentElement.dataset.theme='dark'; 1`);
m = await mid(0); await rc(m);
await p.shot('edge-menu-dark');
const errs = p.logs.filter(l => /EXCEPTION|error/i.test(l));
ok(!errs.length, 'no console errors ' + errs.join(' | '));
await p.close(); rmSync(DIR + '/' + prof, { recursive: true, force: true });
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exitCode = fails ? 1 : 0;
