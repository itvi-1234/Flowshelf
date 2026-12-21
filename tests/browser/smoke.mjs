import { launch, sleep, DIR } from './lib.mjs';
const BASE = process.env.SITE_URL || 'http://127.0.0.1:8790';
import { rmSync } from 'node:fs';
const prof = 'prof-smoke-' + process.pid; let p;
try {
  p = await launch({ width: 1400, height: 1000, profile: prof });
  await p.goto(BASE + '/builder.html'); await p.eval(`localStorage.clear(); 1`); await p.goto(BASE + '/builder.html');
  const n = await p.eval(`document.querySelectorAll('.bnode').length`);
  const pal = await p.eval(`[...document.querySelectorAll('.bpal__name')].map(e=>e.textContent).includes('Use an action')`);
  await p.eval(`[...document.querySelectorAll('.bpal__item')].find(b=>b.textContent.includes('Use an action')).click(); 1`); await sleep(300);
  const panel = await p.eval(`!!document.querySelector('.bpanel') && document.body.innerText.includes('Load')`);
  const errs = p.logs.filter(l => /EXCEPTION|error/i.test(l));
  const ok = n > 0 && pal && panel && !errs.length;
  console.log({ blocks: n, paletteHasUseAction: pal, panelHasLoad: panel, consoleErrors: errs });
  console.log(ok ? 'ALL PASS' : 'FAIL');
  process.exitCode = ok ? 0 : 1;
} finally { if (p) await p.close(); rmSync(DIR + '/' + prof, { recursive: true, force: true }); }
