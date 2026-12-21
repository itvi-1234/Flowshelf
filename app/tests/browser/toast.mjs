// The short message on the canvas: how long it stays, and how it closes.
import { builderTest, sleep } from './lib.mjs';

await builderTest('toast', async (p, ok) => {
  const TOAST = '[data-toast]';
  const refuse = async () => {
    await p.pick('n2');
    await p.eval(`document.querySelector('.bpal__item[data-type="checkout"]').click(); 1`);
    await sleep(150);
  };
  const canvas = await p.r('[data-canvas]');
  const away = () => p.move(canvas.x + 20, canvas.y + canvas.h / 2);

  await refuse();
  ok(await p.shown(TOAST), 'a refused block shows a message: ' + await p.text(TOAST));
  await sleep(3500);
  ok(await p.shown(TOAST), 'a long message is still there after 3.5s');
  const t = await p.r(TOAST);
  await p.move(t.cx, t.cy); await sleep(9500);
  ok(await p.shown(TOAST), 'it stays while the mouse is on it');
  await away(); await sleep(2200);
  ok(!(await p.shown(TOAST)), 'it goes away soon after the mouse leaves');

  await refuse();
  const t2 = await p.r(TOAST);
  await p.click(t2.cx, t2.cy); await sleep(150);
  ok(!(await p.shown(TOAST)), 'a click closes it');
  ok(await p.eval(`document.querySelector('.bnode.is-selected')?.dataset.id`) === 'n2', 'the block stays selected');

  await refuse(); await away(); await sleep(9500);
  ok(!(await p.shown(TOAST)), 'it goes away by itself');
});
