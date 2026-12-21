// Every page opens; the builder shows blocks, and a new block opens its settings. A file with a
// problem is not copied without a question. Undo.
import { K, SITE, builderTest, sleep } from './lib.mjs';

await builderTest('smoke', async (p, ok) => {
  ok(await p.count('.bnode') === 6, 'the first flow has 6 blocks');
  ok(await p.count('h1') === 1, 'one h1');
  await p.eval(`[...document.querySelectorAll('.bpal__item')].find((b) => b.textContent.includes('Use an action')).click(); 1`);
  await sleep(300);
  ok(await p.count('.bnode') === 7, 'a click in the list adds a block');
  ok(await p.shown('[data-settings]') && /Load/.test(await p.text('[data-settings]')), 'its settings card is open');
  await p.shot('smoke');

  // Start again: Enter twice does nothing bad, and undo brings the blocks back.
  const typeKey = async (key) => { await p.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', key, code: key, windowsVirtualKeyCode: 13 }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: 13 }); await sleep(150); };
  await p.eval(`document.querySelector('[data-clear]').focus(); 1`);
  await typeKey('Enter'); await typeKey('Enter');
  ok(await p.count('.bnode') === 7 && await p.count('[data-ask]') === 0, 'Enter twice on Start again keeps the blocks');
  await p.press('Start again'); await p.clickSel('[data-ask-ok]'); await sleep(200);
  ok(await p.count('.bnode') === 1, 'only Start is left');

  // The file has no job yet.
  await p.press('Copy'); await sleep(150);
  ok(await p.shown('[data-before-copy]') && /1 thing to fix first/.test(await p.text('[data-before-copy]')) && /Start: Add a block/.test(await p.text('[data-before-copy]')), 'Copy asks first and names the problem: ' + await p.text('.bcopy__list'));
  ok(await p.count('.y-bar .is-done') === 0, 'nothing is copied yet');
  await p.shot('smoke-before-copy');
  await p.key(...K.Escape); await sleep(100);
  ok(await p.count('[data-before-copy]') === 0 && !/Copied/.test(await p.text('.y-bar')), 'Esc closes the question, nothing is copied');
  await p.press('Download'); await sleep(150);
  ok(/Download anyway/.test(await p.text('[data-before-copy]')), 'Download asks too');
  await p.key(...K.Escape); await p.press('Copy'); await p.clickSel('[data-copy-anyway]'); await sleep(200);
  ok(/Copied/.test(await p.text('.y-bar')) && await p.count('.y-bar .is-done') === 0, 'Copy anyway copies, and is not green');
  await p.press('Copy'); await p.clickSel('[data-copy-fix]'); await sleep(250);
  ok(await p.eval(`document.activeElement?.dataset.id === document.querySelector('.bnode').dataset.id`), 'Show me goes to the block');

  await p.key('z', 'KeyZ', 90, 2); await sleep(200);
  ok(await p.count('.bnode') === 7, 'Ctrl+Z brings the blocks back');
  await p.key('Z', 'KeyZ', 90, 10); await sleep(200);
  ok(await p.count('.bnode') === 1, 'Ctrl+Shift+Z takes them away again');
  await p.clickSel('[data-undo]'); await sleep(200);
  ok(await p.count('.bnode') === 7 && await p.eval(`document.querySelector('[data-undo]').getAttribute('aria-disabled')`) === 'false', 'so does the Undo button');
  // In a field the keys are for the text.
  await p.pick('n1');
  await p.eval(`document.querySelector('[data-settings] input[type=text]').focus(); 1`);
  await p.key('z', 'KeyZ', 90, 2);
  ok(await p.count('.bnode') === 7, 'Ctrl+Z in a field changes no block');

  // A token in a command.
  await p.pick('n5');
  await p.eval(`(()=>{const e=document.querySelector('[data-settings] input[type=text]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'NODE_AUTH_TOKEN=npm_'+'EXAMPLE0'.repeat(5)+' npm test'); e.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
  await sleep(200);
  ok(await p.shown('[data-node-problems] .is-error') && !/ready to copy/.test(await p.text('[data-problems]')), 'a token is an error in the settings: ' + await p.text('[data-node-problems]'));
  ok(await p.count('.bnode.has-error') === 1, 'its block is marked as an error');
  await p.press('Copy the file'); await sleep(150);
  ok(/may hold a secret/.test(await p.text('[data-before-copy]')) && !/EXAMPLE0/.test(await p.text('[data-before-copy]')), 'Copy asks about it and does not show it');
  await p.shot('smoke-secret');
  await p.key(...K.Escape);
  for (const page of ['', 'check.html', 'errors.html', 'guides/npm.html', 'guides/pypi.html', 'guides/maven.html', 'guides/crates.html', 'guides/go.html']) {
    await p.goto(SITE + '/' + page);
    const dead = await p.eval(`(async () => {
      const own = [...document.querySelectorAll('a[href]')].map((a) => a.href).filter((h) => h.startsWith(location.origin));
      const bad = [];
      for (const h of new Set(own)) {
        const [at, id] = h.split('#'), r = await fetch(at);
        // #start and #flow are for the builder's script.
        if (!r.ok || (id && !/builder\\.html$/.test(at) && !new DOMParser().parseFromString(await r.text(), 'text/html').getElementById(id))) bad.push(h);
      }
      return bad;
    })()`);
    ok(await p.count('h1') === 1 && !dead.length, (page || 'home') + ' opens, and its links work ' + dead.join(' '));
  }
});
