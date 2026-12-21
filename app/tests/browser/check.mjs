// The page that checks a workflow, up to the blocks in the builder. GitHub is a stand-in.
import { readFileSync } from 'node:fs';
import { pageTest, sleep } from './lib.mjs';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const fake = `(()=>{ const real=window.fetch; window.asked=[]; window.fetch=async(u,i)=>{u=String(u);
  if(new URL(u,location.href).host===location.host) return real(u,i);
  asked.push(u);
  if(u.startsWith('https://api.github.com/')) return new Response('${SHA}');
  if(u.startsWith('https://raw.githubusercontent.com/')) return new Response('name: Got\\non: push\\njobs:\\n  a:\\n    runs-on: ubuntu-latest\\n    steps:\\n      - uses: actions/checkout@v5\\n      - run: make\\n');
  throw new TypeError('no net')}})()`;

await pageTest('check', 'check.html', async (p, ok) => {
  const shot = (name) => p.shot('check-' + name);
  const val = () => p.eval(`document.querySelector('#ck-text').value`), body = () => p.eval(`document.querySelector('.ck__right').innerText`);
  const press = async (label) => {
    const at = await p.eval(`(()=>{const b=[...document.querySelectorAll('.ck button, .ck a')].find(b=>!b.disabled&&b.textContent.trim().startsWith(${JSON.stringify(label)})); if(!b) return null; b.scrollIntoView({block:'center',behavior:'instant'}); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    if (!at) throw new Error('no button ' + label);
    await p.click(at.x, at.y); await sleep(400);
  };
  const clear = async () => { await p.eval(`(()=>{const t=document.querySelector('#ck-text'); t.focus(); t.select()})()`); await p.key('Delete', 'Delete', 46); await sleep(100); };
  await sleep(300);
  await shot('empty');
  ok((await body()).includes('not a full audit'), 'empty page says what is looked at');
  await press('Show an example');
  await p.until(`document.querySelector('.ck__right h2')`, 'the result', 15000);
  await sleep(300);
  await shot('found');
  const before = await val();
  ok(/problems found/.test(await body()), (await p.eval(`document.querySelector('.ck__right h2').textContent`)));
  const order = await p.eval(`[...document.querySelectorAll('.ck-tag')].map(x=>x.textContent).join(' ')`);
  ok(/^(High ?)+(Medium ?)*(Low ?)*$/.test(order), 'sorted: ' + order);
  ok((await p.eval('asked.length')) === 0, 'nothing sent before Fix');
  await press('Line');
  ok(await p.eval(`(()=>{const t=document.querySelector('#ck-text'); return document.activeElement===t && t.selectionEnd>t.selectionStart})()`), 'Line selects the place');
  await press('Fix: pin it');
  ok((await val()).includes('actions/checkout@' + SHA + ' # main'), 'Pin it writes the commit');
  ok((await p.eval(`document.activeElement.tagName`)) !== 'BODY', 'focus is kept');
  await press('Undo');
  ok((await val()) === before, 'Undo');
  await press('Fix all safe ones');
  await sleep(300);
  await shot('fixed');
  const after = await val();
  ok(!/@main\n/.test(after) && after.includes('${TITLE}') || after.includes('ISSUE_TITLE'), 'Fix all: pins and env');
  ok(/needs: test/.test(after), 'Fix all: publish waits');
  ok((await p.eval('asked.every(u=>u.startsWith("https://api.github.com/repos/actions/checkout/"))')), 'only the action name was sent');
  await press('Open as blocks');
  await p.until(`document.querySelector('.ck__open')`, 'the blocks panel', 10000);
  await p.eval(`document.querySelector('.ck__open').scrollIntoView({block:'center',behavior:'instant'})`);
  await shot('blocks');
  const href = await p.eval(`document.querySelector('.ck__open a')?.href ?? ''`);
  ok(href.includes('/builder.html#flow='), 'a link to the builder');
  // One of our own files becomes its publish block.
  await clear();
  await p.type(readFileSync(new URL('../../../guides/crates/crates-publish.yml', import.meta.url), 'utf8'));
  await p.until(`document.querySelector('.ck__right h2') && !document.querySelector('.ck__open')`, 'the result of our file');
  await press('Open as blocks');
  await p.until(`document.querySelector('.ck__open a')`, 'the blocks of our file', 10000);
  ok(/The whole file fits in blocks/.test(await p.text('.ck__open')), 'our own publish file fits: ' + (await p.text('.ck__open')).slice(0, 200));
  await p.eval(`document.querySelector('.ck__open').scrollIntoView({block:'center',behavior:'instant'})`);
  await shot('our-file');
  const ours = await p.eval(`document.querySelector('.ck__open a').href`);
  // A link in the place of the text.
  await clear();
  await p.eval(`(()=>{const t=document.querySelector('#ck-text'); const d=new DataTransfer(); d.setData('text/plain','https://github.com/o/r/blob/main/.github/workflows/a.yml'); t.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))})()`);
  await p.until(`document.querySelector('#ck-text').value.startsWith('name: Got')`, 'the file of the link');
  ok(true, 'a pasted link gets the file');
  await clear();
  await p.type('on: push\njobs:\n  a: b: c\n');
  await p.until(`document.querySelector('.ck__right h2')`, 'broken');
  ok(/cannot be read[\s\S]*Line 3/.test(await body()), 'broken YAML shows the line');
  await clear();
  await p.type('name: <img src=x onerror=alert(1)>\non: push\npermissions: {}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: echo hi\n');
  await p.until(`/No problem found by these/.test(document.querySelector('.ck__right h2')?.textContent)`, 'the clean result');
  ok(!(await p.eval(`document.querySelectorAll('.ck img').length`)), 'no problem found, and text stays text');
  ok(/does not mean the file is safe/.test(await body()), 'the clean result does not promise more');
  await shot('clean');
  // A place that cannot be read is named, and the title does not say that all is fine.
  await clear();
  const one = (id) => '  ' + id + ':\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - uses: ./tools/x\n';
  await p.type('on: push\npermissions:\n  packages: write\njobs:\n' + one('a') + one('b'));
  await p.until(`document.querySelector('.ck__unsure')`, 'the unsure list');
  ok(/not everything could be checked/.test(await p.text('.ck__right h2')) && /cannot tell/.test(await p.text('.ck__unsure')), 'unsure: ' + (await p.text('.ck__unsure')));
  await shot('unsure');
  // The leak stays in the list after Fix.
  await clear();
  await p.type('on: push\npermissions: {}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: echo "${{ secrets.DEPLOY_TOKEN }}" | base64\n');
  await p.until(`/2 problems/.test(document.querySelector('.ck__right h2')?.textContent)`, 'the leak');
  await press('Fix all safe ones');
  await sleep(500);
  ok(/1 problem found/.test(await body()) && /A changed secret is printed/.test(await body()), 'an encoded secret is still reported after Fix');
  await shot('leak-after-fix');
  // A big file: typing must not hang for long.
  const ms = await p.eval(`(async()=>{const t=document.querySelector('#ck-text'); const big='name: Big\\non: push\\njobs:\\n  a:\\n    runs-on: ubuntu-latest\\n    steps:\\n'+'      - uses: acme/x@v1\\n      - run: echo hi && npm run build --if-present --workspaces\\n'.repeat(2400); const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set; let worst=0,last=performance.now(),on=true; const tick=()=>{const n=performance.now(); worst=Math.max(worst,n-last); last=n; if(on) setTimeout(tick,0)}; tick(); set.call(t,big); t.dispatchEvent(new Event('input',{bubbles:true})); while(!/2\\d\\d\\d problems/.test(document.querySelector('.ck__right h2')?.textContent??'')) await new Promise(r=>setTimeout(r,50)); on=false; return Math.round(worst)+' '+big.length})()`);
  ok(parseInt(ms) < 2500, 'big file, longest stop in ms and size: ' + ms);
  await press('Undo');
  // Both themes and a phone.
  await press('Undo'); await press('Undo');
  await clear();
  await press('Show an example');
  await p.until(`document.querySelector('.ck__list')`, 'the list');
  for (const [w, h] of [[1366, 768], [390, 844]]) for (const theme of ['dark', 'light']) {
    await p.size(w, h);
    await p.theme(theme);
    await p.eval(`scrollTo({top:0,behavior:'instant'})`);
    await sleep(200);
    ok((await p.wide()) <= 0, 'no sideways scroll at ' + w);
    await shot(`example-${w}-${theme}`);
    if (w > 390) continue;
    await p.eval(`document.querySelector('.ck__list').scrollIntoView({behavior:'instant'})`);
    await sleep(100);
    await shot(`list-${w}-${theme}`);
  }
  await p.goto(ours);
  await p.until(`document.querySelector('[data-shared]')`, 'the question for our file');
  await p.clickSel('[data-shared-open]');
  await sleep(400);
  ok(await p.eval(`[...document.querySelectorAll('.bnode__title')].map((e)=>e.textContent).join()`) === 'Start,Publish to crates.io', 'our file is a publish block on the canvas');
  await p.goto('about:blank');
  // From the file to the canvas.
  await p.goto(href);
  await p.until(`document.querySelector('[data-shared]')`, 'the question of the builder');
  await shot('builder-ask');
  await p.clickSel('[data-shared-open]');
  await sleep(400);
  const file = await p.text('.y-code');
  ok(/npm test/.test(file) && /needs:/.test(file), 'Open as blocks: the jobs are on the canvas');
  await shot('builder');
}, { width: 1366, height: 768, fake });
