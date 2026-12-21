// The preview run: the log, the lines of the file, pause and step, the choice of what happens,
// and "Make tests fail". Then the same on a phone, and with less motion.
import { builderTest, sleep } from './lib.mjs';

const pick = (p, id) => p.eval(`(()=>{const s=document.querySelector('[data-play-event]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(id)}); s.dispatchEvent(new Event('change',{bubbles:true})); return s.value})()`);
const now = (p) => p.text('.plog__now b');
const ended = `document.querySelector('.plog.is-ok, .plog.is-fail, .plog.is-skip')`;
// Is the first element that matches inside the other one? Lines of the file can be wider than it.
const inside = (p, sel, box) => p.eval(`(()=>{const a=document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(), b=document.querySelector(${JSON.stringify(box)}).getBoundingClientRect(); return !!a && a.top>=b.top-1 && a.bottom<=b.bottom+1 && a.left>=b.left-1 && a.left<=b.right})()`);
const toEnd = async (p) => { for (let i = 0; i < 40 && !await p.eval(`!!(${ended})`); i++) await p.press('One step forward'); };

await builderTest('play', async (p, ok) => {
  ok(await p.eval(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('.btop').scrollWidth <= innerWidth`), 'the top bar fits');
  await p.press('Play');
  await p.until(`document.querySelector('.bnode.is-play-run')`, 'a block that runs');
  ok(await p.count('.plog') === 1 && await p.count('.plog__line') === 0, 'only the slim bar shows: the log stays closed');
  ok((await p.r('.plog')).h <= 42, 'the bar is slim');
  ok(await p.count('.y-line.is-running') > 1, 'the lines of the on: block are marked');
  await p.until(`/Check out code/.test(document.querySelector('.plog__now b').textContent)`, 'it plays by itself', 8000);
  await p.press('Pause');
  const held = await now(p);
  await sleep(3500);
  ok(await now(p) === held, 'Pause holds it');
  await p.shot('play-paused');

  await p.press('One step forward');
  await sleep(400);
  ok(/Set up Node/.test(await now(p)), 'one step forward');
  ok(await inside(p, '.y-line.is-running', '#yaml-code'), 'the running lines are in view');
  ok(/node/i.test(await p.eval(`[...document.querySelectorAll('.y-line.is-running')].map(e=>e.textContent).join('')`)), 'the marked lines are the ones of the block');
  ok(await inside(p, '.bnode.is-play-run', '[data-canvas]'), 'the running block is in view');
  ok(/GitHub will run actions\/setup-node/.test(await p.text('[data-status]')), 'a step is read out');
  await p.press('One step back');
  ok(await now(p) === held, 'one step back');
  await p.clickSel('.plog__now');
  ok(await p.count('.plog__line') > 2, 'a click on the bar opens the log with all lines so far');
  ok(await p.eval(`document.querySelector('.plog').offsetHeight <= document.querySelector('.bld__part--canvas').offsetHeight / 3 + 2`), 'the open log takes at most a third');
  await p.key('Escape', 'Escape', 27);
  ok(await p.count('.plog__line') === 0 && await p.count('.plog') === 1, 'Esc closes the log, the run stays');

  // The user scrolls the file: it stays there until the next Play.
  await p.eval(`document.querySelector('#yaml-code').dispatchEvent(new WheelEvent('wheel',{bubbles:true})); document.querySelector('#yaml-code').scrollTop=0; 1`);
  for (let i = 0; i < 4; i++) await p.press('One step forward');
  ok(/Publish to npm/.test(await now(p)), 'the npm block runs');
  ok(await p.eval(`document.querySelector('#yaml-code').scrollTop`) === 0, 'the file stays where the user scrolled');
  await toEnd(p);
  ok(await p.count('.bnode.is-play-ok') === 6, 'every block passed');
  ok(await p.count('.y-line.is-running') === 0, 'the file goes back to normal');
  await p.shot('play-ok');

  // The log was closed all the time and still holds every line. A click on a line goes to its block.
  await p.clickSel('.plog__now');
  await p.shot('play-log-open');
  await p.eval(`[...document.querySelectorAll('button.plog__item')].find(b=>/npm ci/.test(b.textContent)).click(); 1`);
  await sleep(300);
  ok(await p.eval(`document.querySelector('.bnode.is-selected')?.textContent.includes('Install npm packages')`), 'a click on a line selects its block');

  await p.press('Make tests fail');
  ok(await p.count('.plog') === 0, 'another choice clears the preview');
  await p.press('Play');
  await toEnd(p);
  ok(await p.count('.bnode.is-play-fail') === 1 && await p.count('.bnode.is-play-skip') === 1, 'tests failed, the npm block was skipped');
  ok(/nothing is published/.test(await now(p)), 'the end says why');
  await p.shot('play-fail');
  await p.press('Make tests fail');

  await pick(p, 'handDry');
  await p.press('Play');
  await toEnd(p);
  ok(await p.count('.bnode.is-play-part') === 1 && /dry run is on/.test(await now(p)), 'a dry run builds and does not publish');
  await p.shot('play-dry');

  await pick(p, 'tag');
  await p.press('Play');
  ok(await p.count('.bnode.is-play-skip') === 6 && /does not start on a pushed tag/.test(await now(p)), 'an event that starts nothing says so');
  await p.shot('play-none');

  await pick(p, 'pr');
  await p.press('Play');
  await toEnd(p);
  ok(/default branch, main/.test(await now(p)), 'a pull request tests and does not publish');

  // Any change of the blocks ends the preview.
  await p.pick('n3');
  await p.key('Delete', 'Delete', 46);
  ok(await p.count('[class*="is-play-"]') === 0 && await p.count('.plog') === 0, 'a change of the blocks clears the preview');
}, { width: 1366, height: 768 });

await builderTest('play-phone', async (p, ok) => {
  ok(await p.eval(`document.documentElement.scrollWidth <= innerWidth`), 'the page fits');
  await p.press('YAML');
  await p.press('Play');
  await p.press('Pause');
  ok(await p.shown('[data-canvas]'), 'Play opens the canvas');
  for (let i = 0; i < 4; i++) await p.press('One step forward');
  await sleep(400);
  ok(await inside(p, '.bnode.is-play-run', '[data-canvas]'), 'the log does not cover the running block');
  ok(await p.shown('.p-bar'), 'the problems are still there');
  ok(await p.eval(`document.querySelector('.plog__now b').scrollWidth <= document.querySelector('.plog__now b').clientWidth`), 'the current line fits in the bar');
  await p.clickSel('.plog__now');
  await sleep(300);
  ok(await inside(p, '.bnode.is-play-run', '[data-canvas]'), 'the open log does not cover it either');
  await p.clickSel('.plog__now');
  await p.shot('play-phone');
}, { width: 390, height: 844 });

await builderTest('play-still', async (p, ok) => {
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
  await p.eval(`document.documentElement.dataset.theme='light'; 1`);
  await p.press('Play');
  const first = await now(p);
  await sleep(3000);
  ok(await now(p) === first && !await p.eval(`!!document.querySelector('.plog [aria-label="Pause"], .plog [aria-label="Go on"]')`), 'with less motion it waits for the first step');
  await p.eval(`document.querySelector('.plog [aria-label^="One step forward"]').focus(); 1`);
  await p.key('ArrowRight', 'ArrowRight', 39);
  await p.key('ArrowRight', 'ArrowRight', 39);
  ok(/Set up Node/.test(await now(p)), 'the arrow keys step');
  await p.shot('play-light');
}, { width: 1366, height: 768 });
