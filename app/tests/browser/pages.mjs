// The home page's tools, the links at the top, and what each page loads.
import { SITE, pageTest, sleep } from './lib.mjs';

await pageTest('pages', '', async (p, ok) => {
  const all = ['', 'check.html', 'errors.html', 'guides/npm.html', 'guides/go.html'];
  for (const [width, height, theme] of [[1366, 768, 'dark'], [390, 844, 'light'], [360, 740, 'dark'], [320, 640, 'light']]) {
    await p.size(width, height);
    for (const page of all) {
      await p.goto(SITE + '/' + page);
      await p.theme(theme);
      const bad = await p.eval(`(()=>{const nav=[...document.querySelectorAll('.topbar a, .topbar button')].filter((e)=>e.getClientRects().length).map((e)=>e.getBoundingClientRect());
        return [document.documentElement.scrollWidth>innerWidth&&'sideways scroll', nav.some((r)=>r.right>innerWidth||r.left<0)&&'cut off', nav.some((r,i)=>i&&r.left<nav[i-1].right-1)&&'on top of each other', document.querySelectorAll('.nav a').length!==4&&'links'].filter(Boolean).join(', ')})()`);
      ok(!bad, width + ' ' + (page || 'home') + ': the top bar fits ' + bad);
    }
  }
  await p.goto(SITE + '/');
  for (const [width, height] of [[1366, 768], [390, 844]]) for (const theme of ['dark', 'light']) {
    await p.size(width, height);
    await p.theme(theme);
    await p.eval(`document.querySelector('#tools').scrollIntoView({block:'center',behavior:'instant'}); 1`);
    await sleep(600);
    await p.shot(`home-tools-${width}-${theme}`);
  }
  // Pages without the builder do not load it, and the YAML reader comes only with a text to check.
  const files = () => p.eval(`performance.getEntriesByType('resource').map((r)=>r.name).filter((n)=>/\\.js$/.test(n)).map((n)=>n.split('/').pop())`);
  const heavy = async () => { const got = await files(); const out = []; for (const f of got) if (/BuilderApp|action-list/.test(f)) out.push(f); return out; };
  const hasYaml = () => p.eval(`(async()=>{for(const r of performance.getEntriesByType('resource')) if(/\\.js$/.test(r.name)&&(await (await fetch(r.name)).text()).includes('YAMLParseError')) return true; return false})()`);
  await p.size(1366, 768);
  for (const page of all) {
    await p.goto(SITE + '/' + page);
    await sleep(300);
    const got = await heavy();
    ok(!got.length && !await hasYaml(), (page || 'home') + ' loads no builder and no YAML reader ' + got);
  }
  await p.goto(SITE + '/builder.html');
  await p.until(`document.querySelector('.bnode')`, 'the builder');
  ok(!await hasYaml(), 'the builder loads no YAML reader');
  await p.goto(SITE + '/');
  await p.eval(`document.querySelector('a[href$="builder.html#start=repo"]').click(); 1`);
  await p.until(`document.querySelector('[data-repo-start]')`, 'the repo dialog');
  ok(true, 'the home page link opens the repo dialog');
}, { width: 1366, height: 768 });
