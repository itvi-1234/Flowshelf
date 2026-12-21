// The x on a block removes it and joins the blocks around it.
import { builderTest, sleep } from './lib.mjs';

await builderTest('remove', async (p, ok) => {
  const x = (id) => p.eval(`(() => { const s = getComputedStyle(document.querySelector('.bnode[data-id="${id}"] .bnode__x')); return s.opacity === '1' && s.pointerEvents === 'auto'; })()`);
  const places = (g) => g.nodes.filter((n) => n.id !== 'n4').map((n) => n.id + ':' + n.x + ',' + n.y).join(' ');

  ok(!(await x('n4')), 'the x is hidden on a block that is not selected');
  await p.pick('n4');
  ok(await x('n4'), 'the x shows on the selected block');
  await p.shot('remove');
  const before = await p.saved(), count = await p.count('.bnode');
  const r = await p.r('.bnode[data-id="n4"] .bnode__x');
  await p.click(r.cx, r.cy); await sleep(300);
  ok(await p.count('.bnode') === count - 1 && await p.count('.bnode[data-id="n4"]') === 0, 'the block is gone');
  const g = await p.saved();
  ok(!g.nodes.some((n) => n.id === 'n4') && !g.edges.some((e) => e.from === 'n4' || e.to === 'n4'), 'the saved graph has no n4 and no lines to it');
  ok(g.edges.some((e) => e.from === 'n3' && e.to === 'n5'), 'the blocks around it are joined');
  ok(!before || places(before) === places(g), 'no other block moved');

  // A press on the x that ends somewhere else does nothing.
  await p.pick('n2');
  const at = (graph) => { const n = graph.nodes.find((o) => o.id === 'n2'); return n && n.x + ',' + n.y; };
  const old = at(await p.saved()), x2 = await p.r('.bnode[data-id="n2"] .bnode__x');
  await p.drag(x2.cx, x2.cy, x2.cx - 150, x2.cy + 60);
  ok(at(await p.saved()) === old, 'dragging from the x does not move or remove the block');
});
