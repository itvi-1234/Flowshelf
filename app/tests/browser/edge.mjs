// The line menu: right-click a line to remove it.
import { K, builderTest, sleep } from './lib.mjs';

await builderTest('edge', async (p, ok) => {
  const lines = () => p.count('.bedge');
  const mid = (i) => p.eval(`(() => { const h = document.querySelectorAll('.bedge__hit')[${i}]; const pt = h.getPointAtLength(h.getTotalLength() / 2); const m = h.getScreenCTM(); return { x: pt.x * m.a + m.e, y: pt.y * m.d + m.f }; })()`);
  const rightClick = async (pt) => {
    await p.move(pt.x, pt.y);
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 });
    await sleep(250);
  };
  const canvas = await p.r('[data-canvas]');
  const empty = { x: canvas.x + 30, y: canvas.y + canvas.h / 2 };

  ok(await p.text('.bedge__hit title') === 'Right-click to remove this line', 'a line has a hover tip');
  const n = await lines();
  let m = await mid(1);
  await rightClick(m);
  const menu = await p.r('.bmenu');
  ok(await p.shown('.bmenu') && Math.abs(menu.x - m.x) < 4 && Math.abs(menu.y - m.y) < 4, 'right-click opens the menu at the mouse');
  ok(await p.eval(`document.activeElement?.classList.contains('bmenu__item')`), 'the menu item has focus');
  ok(await p.count('.bedge.is-selected') === 1, 'the line is selected');
  await p.shot('edge-menu');
  await p.key(...K.Escape);
  ok(!(await p.shown('.bmenu')) && await lines() === n, 'Esc closes the menu, the line stays');
  await rightClick(m);
  await p.click(empty.x, empty.y); await sleep(100);
  ok(!(await p.shown('.bmenu')) && await lines() === n, 'a click outside closes the menu, the line stays');

  await rightClick(m);
  const item = await p.r('.bmenu__item');
  await p.click(item.cx, item.cy); await sleep(250);
  ok(!(await p.shown('.bmenu')) && await lines() === n - 1, 'Remove line removes it and closes the menu');
  ok((await p.saved()).edges.length === n - 1, 'the saved graph has one line less');

  m = await mid(0);
  await rightClick(m);
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...enter });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter }); await sleep(250);
  ok(await lines() === n - 2, 'Enter on the menu item removes the line');
  await rightClick(empty);
  ok(!(await p.shown('.bmenu')), 'right-click on the empty canvas opens no menu');

  // By keyboard: the focus alone does not select a line, and Delete removes only that line.
  await p.pick('n6'); const left = await lines();
  await p.eval(`document.querySelector('.bedge__hit').focus(); 1`);
  ok(await p.count('.bedge.is-selected') === 0 && await p.count('.bnode[data-id="n6"].is-selected') === 1, 'focus on a line leaves the selection');
  await p.key(...K.Delete); await sleep(200);
  ok(await lines() === left - 1 && await p.count('.bnode') === 6, 'Delete removes the line that has the focus');
});
