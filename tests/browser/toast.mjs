import { launch, sleep, DIR } from './lib.mjs';
const BASE = process.env.SITE_URL || 'http://127.0.0.1:8790';
import { rmSync } from 'node:fs';
const prof = 'prof-toast-' + process.pid;
const p = await launch({ width: 1400, height: 1000, profile: prof });
const URL = BASE + '/builder.html';
await p.goto(URL); await p.eval(`localStorage.clear(); 1`); await p.goto(URL);
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const shown = () => p.eval(`!document.querySelector('[data-toast]').hidden`);
// select Check out code, then click crossed-out Check out code in the palette -> refusal toast
await p.eval(`document.querySelector('.bnode').scrollIntoView({block:'center'}); 1`); await sleep(150);
const pick = async () => {
  const r = await p.r('.bnode[data-id="n2"] .bnode__title'); await p.click(r.cx, r.cy); await sleep(150);
  await p.eval(`[...document.querySelectorAll('.bpal__item')].find(b=>b.querySelector('.bpal__name').textContent==='Check out code').click(); 1`); await sleep(150);
};
await pick();
const len = await p.eval(`document.querySelector('[data-toast]').textContent.length`);
ok(await shown(), 'toast shown, ' + len + ' chars');
await sleep(3500); ok(await shown(), 'long message still shown after 3.5s');
// hover keeps it
const t = await p.r('[data-toast]'); await p.move(t.cx, t.cy); await sleep(10000);
ok(await shown(), 'still shown after 10s of hover');
await p.move(20, 950); await sleep(2200);
ok(!(await shown()), 'hidden about 1.5s after the mouse leaves');
// click closes, and selection stays
await pick(); const t2 = await p.r('[data-toast]'); await p.click(t2.cx, t2.cy); await sleep(150);
ok(!(await shown()), 'click on the toast closes it');
ok(await p.eval(`document.querySelector('.bnode.is-selected')?.dataset.id`) === 'n2', 'selection stays after clicking the toast');
// without hover it goes away by itself (max 9s)
await pick(); await p.move(20, 950); await sleep(9500);
ok(!(await shown()), 'goes away by itself within 9s');
const errs = p.logs.filter(l => /EXCEPTION|error/i.test(l));
ok(!errs.length, 'no console errors ' + errs.join(' | '));
await p.close(); rmSync(DIR + '/' + prof, { recursive: true, force: true });
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exitCode = fails ? 1 : 0;
