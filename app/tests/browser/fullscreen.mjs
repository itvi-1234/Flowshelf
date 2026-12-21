// The builder fills the screen: the page does not scroll, and the YAML is right of the canvas.
import { builderTest, sleep } from './lib.mjs';

const noScroll = (p) => p.eval(`(() => { window.scrollTo(0, 500); const d = document.scrollingElement; return window.scrollY === 0 && d.scrollHeight <= innerHeight && d.scrollWidth <= innerWidth; })()`);

await builderTest('fullscreen', async (p, ok) => {
  for (const [width, height] of [[1400, 900], [1024, 640]]) {
    await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    const size = width + 'x' + height + ': ';
    ok(await noScroll(p), size + 'the page does not scroll');
    const canvas = await p.r('[data-canvas]'), yaml = await p.r('[data-yaml]');
    ok(yaml.x >= canvas.x + canvas.w - 1, size + `the YAML is right of the canvas (${Math.round(canvas.x + canvas.w)} <= ${Math.round(yaml.x)})`);
    ok(yaml.x + yaml.w <= width + 1 && yaml.y + yaml.h <= height + 1, size + 'the YAML is inside the screen');
    ok(canvas.h > height * 0.7, size + `the canvas uses the height (${Math.round(canvas.h)} of ${height})`);
  }
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(300);

  // A block's settings open over the canvas, and its lines are marked and in view.
  await p.pick('n5');
  const canvas = await p.r('[data-canvas]'), card = await p.r('[data-settings]');
  ok(card && card.x >= canvas.x && card.x + card.w <= canvas.x + canvas.w + 1, 'the settings card is over the canvas');
  const block = await p.r('.bnode[data-id="n5"]');
  ok(block.x >= canvas.x && block.x + block.w <= card.x, 'the card does not cover the chosen block');
  ok(await noScroll(p), 'the page still does not scroll');
  await sleep(500);
  const mark = await p.eval(`(() => {
    const box = document.querySelector('.y-code').getBoundingClientRect();
    const lines = [...document.querySelectorAll('.y-code .is-marked')];
    const r = lines[0]?.getBoundingClientRect();
    return { n: lines.length, seen: !!r && r.top >= box.top - 1 && r.top < box.bottom, text: lines.map((l) => l.textContent).join('\\n') };
  })()`);
  ok(mark.n > 0 && mark.seen, `the block's lines are marked and in view (${mark.n} lines)`);
  ok(/test/i.test(mark.text), 'they are the lines of the Run tests block');
  await p.shot('fullscreen');

  // On a phone: three tabs, one part at a time.
  await p.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  ok(await noScroll(p), 'phone: the page does not scroll');
  await p.press('YAML');
  ok(await p.shown('[data-yaml]') && !(await p.shown('[data-canvas]')), 'phone: the YAML tab shows only the YAML');
  await p.press('Canvas');
  ok(await p.shown('[data-canvas]') && !(await p.shown('[data-yaml]')), 'phone: the Canvas tab shows only the canvas');
  await p.press('Blocks');
  ok(await p.shown('.bpal__item') && !(await p.shown('[data-canvas]')), 'phone: the Blocks tab shows only the blocks');
  await p.shot('fullscreen-phone');
});
