// How the page fits: other window sizes, phone menus, Play on a phone, moves by keyboard, Download, and a drag from the list.
import { builderTest, sleep, K, DIR } from './lib.mjs';
import { existsSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
await builderTest('layout', async (p, ok) => {
  const size = async (width, height) => { await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }); await sleep(350); };
  const allIn = () => p.eval(`(()=>{const c=document.querySelector('[data-canvas]').getBoundingClientRect();return [...document.querySelectorAll('.bnode')].every(n=>{const r=n.getBoundingClientRect();return r.left>=c.left&&r.right<=c.right&&r.top>=c.top&&r.bottom<=c.bottom})})()`);
  const cut = await p.eval(`[...document.querySelectorAll('.bnode__title,.bpal__name')].filter(e=>e.scrollWidth>e.clientWidth).map(e=>e.textContent)`);
  ok(!cut.length, 'no block title is cut off ' + cut);
  await size(390, 844); ok(await allIn(), 'shrinking the window to a phone shows all blocks again');
  await size(1400, 900); ok(await allIn(), 'and back');
  for (const w of [1366, 1280, 1279, 1100, 1000, 900, 899, 700, 560, 559, 390, 360]) {
    await size(w, 800);
    const bad = await p.eval(`(()=>{const all=[...document.querySelectorAll('.btop a, .btop button, .btop select')].filter(e=>e.getClientRects().length).map(e=>[e,e.getBoundingClientRect()]);
      return all.filter(([,r],i)=>r.left<0||r.right>innerWidth+.5||all.some(([,q],k)=>k>i&&r.left<q.right-1&&q.left<r.right-1&&r.top<q.bottom-1&&q.top<r.bottom-1)).map(([e])=>e.textContent||e.ariaLabel).join(', ')})()`);
    const h = (await p.r('.btop')).h;
    ok(!bad && h <= (w >= 900 ? 50 : 96) && await p.shown('[data-popup="share"]'), w + ': the top bar fits, ' + Math.round(h) + 'px high ' + bad);
    ok(await p.shown('.btop__repo') === w >= 560, w + ': From a repo is ' + (w >= 560 ? 'a button' : 'in the Templates menu'));
  }
  for (const w of [1100, 1000, 900]) {
    await size(w, 700); await p.press('Play'); await sleep(200);
    ok(await p.eval(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect();const a=r('.play-switch'),b=r('.btop__end');return a.right<=b.left&&a.top>=0&&a.bottom<=document.querySelector('.btop').getBoundingClientRect().bottom})()`), w + ': the play controls fit in the bar');
    ok((await p.r('[data-canvas]')).w >= 390, w + ': the canvas keeps some room');
    ok(await p.eval(`document.scrollingElement.scrollWidth<=innerWidth`), w + ': no page scroll');
    await p.press('Stop');
  }
  await size(390, 844);
  ok(await p.shown('.btabs [data-undo]') && await p.count('[data-undo]') === 1 && await p.eval(`document.scrollingElement.scrollWidth<=innerWidth`), 'phone: Undo is beside the tabs');
  await p.pick('n5'); await p.press('YAML'); await p.press('Play'); await sleep(400);
  ok(await p.shown('[data-canvas]') && !(await p.shown('[data-settings]')) && await allIn(), 'phone: Play opens the canvas with all blocks and closes the settings');
  ok(await p.eval(`document.querySelector('.plog').getBoundingClientRect().top>=document.querySelector('[data-canvas]').getBoundingClientRect().bottom`), 'phone: the run text does not cover the blocks');
  await p.press('Stop');
  for (const b of ['templates', 'share', 'help']) {
    await p.clickSel(`[data-popup="${b}"]`); await sleep(150);
    ok(await p.eval(`(()=>{const e=document.querySelector('.bpop__box'),r=e.getBoundingClientRect();const t=document.elementFromPoint(r.x+30,r.y+80);return r.left>=0&&r.right<=innerWidth&&e.scrollWidth<=e.clientWidth&&e.contains(t)})()`), 'phone: the ' + b + ' menu fits and is on top');
    await p.key(...K.Escape);
  }
  await size(1400, 900);
  await p.pick('n6'); for (let i = 0; i < 12; i++) await p.key(...K.ArrowDown, 8);
  ok(await p.eval(`(()=>{const c=document.querySelector('[data-canvas]').getBoundingClientRect(),r=document.querySelector('.bnode[data-id="n6"]').getBoundingClientRect();return r.bottom<=c.bottom&&document.activeElement.dataset.id==='n6'})()`), 'the view follows a block moved with the arrow keys');
  // The blocks list on a low window, and the templates.
  await size(1366, 768);
  ok(await p.eval(`(()=>{const e=document.querySelector('.bpal__scroll'),l=[...e.querySelectorAll('.bpal__item')].at(-1).getBoundingClientRect();return e.scrollHeight<=e.clientHeight&&l.bottom<=innerHeight})()`), '768 high: the whole blocks list is in view');
  for (const id of ['n1', 'n2', 'n5', 'n6']) {
    await p.pick(id);
    ok(await p.eval(`(()=>{const e=document.querySelector('.bpal__scroll'),w=[...e.querySelectorAll('.bpal__item.is-blocked')].filter((b)=>!/Not possible: Use one /.test(b.getAttribute('aria-label'))).map((b)=>b.querySelector('.bpal__why'));return e.scrollHeight<=e.clientHeight&&e.scrollWidth<=e.clientWidth&&w.length>0&&w.every((x)=>x&&x.textContent&&x.scrollWidth<=x.clientWidth)})()`), '768 high: with ' + id + ' selected each blocked block says why, and the list still fits');
  }
  ok(await p.eval(`(()=>{const w=[...document.querySelectorAll('.bpal__item[data-type$="Publish"]')];return w.length>1&&w.every((b)=>b.matches('.is-blocked')&&!b.querySelector('.bpal__why')&&/Not possible: Use one /.test(b.getAttribute('aria-label')))})()`), 'with a publish block on the canvas the others are dim, without the same line under each');
  await p.press('Templates');
  ok(await p.eval(`(()=>{const e=document.querySelector('.bpop__box');return e.scrollHeight<=e.clientHeight&&e.getBoundingClientRect().bottom<=innerHeight})()`), '768 high: the Templates menu needs no scroll');
  ok(await p.count('.bpop__group') === 3 && await p.count('[data-template]') === 8 && !(await p.shown('[data-open-repo="menu"]')), 'the templates are in groups');
  await p.key(...K.Escape);
  await size(1400, 900);
  // download
  const d = DIR + '/dl-' + process.pid; mkdirSync(d, { recursive: true });
  process.on('exit', () => rmSync(d, { recursive: true, force: true }));
  await p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: d });
  await p.press('Download');
  // Chrome sometimes puts files of its own here, so look only for ours.
  const file = d + '/' + await p.text('.y-tabs [aria-selected="true"]');
  for (let i = 0; i < 40 && !existsSync(file); i++) await sleep(50);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  ok(text !== '' && text.trim() === (await p.text('.y-code')).trim(), 'the Download button gives the file shown');
  // real mouse drag from the list
  if (await p.shown('[data-settings]')) await p.press('Close settings'); await p.press('Show all'); const n = await p.count('.bnode');
  // Chrome hands the drag over here, with the data the page put in it.
  let data; await p.send('Input.setInterceptDrags', { enabled: true });
  const from = await p.eval(`(()=>{const e=[...document.querySelectorAll('.bpal__item')].find(e=>e.textContent.includes('Run a command')).getBoundingClientRect();return{x:e.x+60,y:e.y+e.height/2}})()`);
  await p.eval(`window.__d=null;document.addEventListener('dragstart',e=>{window.__d=[...e.dataTransfer.types].map(t=>[t,e.dataTransfer.getData(t)])});1`);
  await p.move(from.x, from.y); await p.mouse('mousePressed', from.x, from.y);
  for (let i = 1; i <= 6; i++) { await p.move(from.x + i * 8, from.y, 1); await sleep(30); }
  data = { items: (await p.eval('window.__d') || []).map(([mimeType, data]) => ({ mimeType, data })), dragOperationsMask: 1 };
  ok(data.items.length > 0, 'a mouse drag on a list item starts a drag ' + JSON.stringify(data.items));
  for (const type of ['dragEnter', 'dragOver', 'drop']) { await p.send('Input.dispatchDragEvent', { type, x: 300, y: 300, data }); await sleep(50); }
  await p.mouse('mouseReleased', 300, 300); await sleep(400);
  ok(await p.count('.bnode') === n + 1, 'a real mouse drag from the list adds a block');
});
