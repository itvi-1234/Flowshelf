// Moving blocks by mouse and keyboard.
import { K, builderTest, sleep } from './lib.mjs';

await builderTest('drag', async (p, ok) => {
  const rects = () => p.eval(`[...document.querySelectorAll('.bnode')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.id, x: Math.round(r.x), y: Math.round(r.y) }; })`);
  const zoom = await p.eval(`(() => { const e = document.querySelector('.bnode'); return e.getBoundingClientRect().width / e.offsetWidth; })()`);
  const before = await rects();
  const tgt = before.find((r) => r.id === 'n3');
  const tr = await p.r(`.bnode[data-id="n3"] .bnode__title`);
  await p.drag(tr.cx, tr.cy, tr.cx - 160, tr.cy, 20); await sleep(300);
  const after = await rects();
  const moved = after.find((r) => r.id === 'n3');
  ok(Math.abs(tgt.x - moved.x - 160) <= 12, `the block moved left on screen by ${tgt.x - moved.x}px (want about 160)`);
  ok(after.every((o) => { const b = before.find((x) => x.id === o.id); return o.id === 'n3' || (Math.abs(b.x - o.x) <= 1 && Math.abs(b.y - o.y) <= 1); }), 'other blocks did not move on screen');
  let g = await p.saved();
  ok(g.nodes.every((n) => n.x >= 0 && n.y >= 0), 'saved x and y are 0 or more');
  await p.shot('drag-after');

  await p.goto(p.url);
  await p.until(`document.querySelectorAll('.bnode').length === 6`, 'the blocks after a reload');
  const again = await p.saved();
  ok(JSON.stringify(again.nodes) === JSON.stringify(g.nodes), 'a reload keeps the blocks in place');

  // Keyboard: the leftmost block, five times to the left.
  await p.eval(`document.querySelector('.bnode[data-id="n3"]').focus(); 1`);
  const k0 = (await rects()).find((r) => r.id === 'n3');
  for (let i = 0; i < 5; i++) await p.key(...K.ArrowLeft);
  const k1 = (await rects()).find((r) => r.id === 'n3');
  ok(k0.x - k1.x >= 5 * 8 * zoom - 3, `arrow keys moved it left by ${k0.x - k1.x}px`);
  ok(await p.eval(`document.activeElement?.dataset?.id`) === 'n3', 'focus stays on the block');
  g = await p.saved();
  ok(g.nodes.every((n) => n.x >= 0), 'saved x is still 0 or more');

  // Every block can be set by keyboard: Tab only moves, Enter opens the settings, Esc goes back.
  const focused = () => p.eval(`document.activeElement?.dataset?.id ?? null`), title = () => p.text('[data-settings] h2');
  await p.eval(`document.querySelector('.bnode[data-id="n2"]').focus(); 1`);
  ok(await p.count('[data-settings]') === 0 && await p.count('.bnode.is-selected') === 0, 'focus alone opens nothing');
  await p.key(...K.Enter); await sleep(150);
  ok(await title() === 'Check out code' && await p.eval(`document.activeElement?.matches('[data-settings]')`), 'Enter opens the settings and moves into them');
  await p.key(...K.Tab); await p.key(...K.Tab);
  ok(await p.eval(`!!document.activeElement?.closest('[data-settings]') && document.activeElement.tagName`) === 'INPUT' && await title() === 'Check out code', 'Tab goes to the fields of the same block');
  await p.shot('drag-keyboard');
  await p.key(...K.Escape); await sleep(100);
  ok(await focused() === 'n2' && await title() === 'Check out code', 'Esc goes back to the block, which stays selected');
  await p.key(...K.Tab); await sleep(100);
  ok(await focused() === 'n3' && await title() === 'Check out code', 'Tab to the next block does not select it');
  await p.key(...K.Tab, 8); await p.key(...K.Tab, 8); await p.key(...K.Tab, 8); await sleep(100);
  ok(await title() === 'Check out code', 'going back over the lines selects none');
  await p.eval(`document.querySelector('.bpal__item[data-type="runCommand"]').click(); 1`); await sleep(250);
  const now = await p.saved(), added = now.nodes.find((n) => n.type === 'runCommand');
  ok(now.edges.some((e) => e.from === 'n2' && e.to === added?.id), 'a new block goes after the selected one');
  await p.key(...K.Escape); await sleep(100);
  ok(await p.count('[data-settings]') === 0, 'Esc on a block closes the settings');
});
