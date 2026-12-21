// The new blocks on the page: the groups of the list, the versions looked up on GitHub (made-up
// answers), the settings of a job, and Play.
import { builderTest, sleep } from './lib.mjs';

const fake = `(() => {
  const real = window.fetch, sha = 'a'.repeat(40);
  window.lookups = 0; window.netFails = false;
  window.fetch = async (input, init) => {
    const u = String(input);
    if (!/jsdelivr|github/.test(u)) return real(input, init);
    window.lookups++;
    if (window.netFails) return new Response('', { status: 500 });
    if (u.includes('data.jsdelivr.com')) return new Response(JSON.stringify({ versions: [{ version: '4.1.0' }] }));
    if (u.includes('api.github.com')) return new Response(sha);
    const names = 'registry username password cache-binary context file push tags labels fail-on-severity'.split(' ');
    return new Response('name: X\\ndescription: x\\ninputs:\\n' + names.map((n) => '  ' + n + ':\\n    description: d\\n').join('') + 'runs:\\n  using: node24\\n  main: x.js\\n');
  };
})()`;

await builderTest('more-blocks', async (p, ok) => {
  const code = () => p.eval(`[...document.querySelectorAll('#bpart-yaml pre')].map((e) => e.textContent).join('\\n')`);
  const add = async (type) => { await p.eval(`(()=>{const s=document.querySelector('.bpal__scroll'); const g=document.querySelector('[data-type="${type}"]').closest('.bpal__group').querySelector('.bpal__fold'); if(g.getAttribute('aria-expanded')==='false') g.click(); return 1})()`); await sleep(80); await p.clickSel(`[data-type="${type}"]`); await p.move(700, 5); await sleep(250); };
  const last = () => p.eval(`document.querySelector('.bnode.is-selected')?.dataset.id ?? ''`);

  const fits = await p.eval(`(()=>{const s=document.querySelector('.bpal__scroll'); return s.scrollHeight - s.clientHeight})()`);
  ok(fits <= 0, 'with the new groups closed the whole list fits: ' + fits + 'px too long');
  ok(await p.count('.bpal__fold[aria-expanded="false"]') === 5, 'five closed groups');
  await p.shot('more-list-closed');
  while (await p.count('.bpal__fold[aria-expanded="false"]')) { await p.eval(`document.querySelector('.bpal__fold[aria-expanded="false"]').click(); 1`); await sleep(60); }
  const icons = await p.eval(`[...document.querySelectorAll('.bpal__item[data-type] path')].map((e) => e.getAttribute('d'))`);
  ok(new Set(icons).size === icons.length, 'the icons differ: ' + new Set(icons).size + ' of ' + icons.length);
  ok(await p.eval(`[...document.querySelectorAll('.bpal__name')].every((e) => e.scrollWidth <= e.clientWidth + 1)`), 'every name fits');
  await p.shot('more-list-open');
  await p.goto(p.url); await sleep(300);
  ok(await p.count('.bpal__fold[aria-expanded="false"]') === 0, 'open groups stay open after a reload');

  await p.clickSel('.bpal input[type="search"]'); await p.type('upload artifact'); await sleep(150);
  ok(await p.eval(`[...document.querySelectorAll('.bpal__item[data-type]')].map((e) => e.dataset.type).join()`) === 'saveFiles', 'the search knows other words for a block');
  await p.eval(`document.querySelector('.bpal input[type="search"]').select(); 1`); await p.type('cron'); await sleep(150);
  ok(/settings of Start/.test(await p.text('[data-setting]')), 'and says where a setting is');
  await p.key('Escape', 'Escape', 27);

  await p.press('Templates'); await p.clickSel('[data-template="test"]'); await sleep(150); await p.press('Load'); await sleep(300);
  const number = await p.eval(`(()=>{const l=[...document.querySelectorAll('.y-line')].map((e)=>[e.textContent.length, e.getBoundingClientRect().height]).filter(([n])=>n<20).map(([,h])=>h); return Math.max(...l)})()`);
  console.log('height of a short line in the file of the template: ' + number);
  const test = await p.eval(`[...document.querySelectorAll('.bnode')].at(-1).dataset.id`);
  await p.pick(test);
  await add('buildImage');
  await p.until(`document.querySelectorAll('.s-pins li').length === 3 && !document.querySelector('.s-pins__no')`, 'the versions');
  ok(/v4\.1\.0 · aaaaaaa/.test(await p.text('.s-pins')), 'the settings show the versions');
  ok(/build-push-action@a{40} # v4\.1\.0/.test(await code()), 'the file uses the commits');
  ok(await p.count('.bnode.has-problem') === 0, 'no problems');
  ok(/packages: write/.test(await p.text('[data-job-adds]')), 'it says which permissions the block adds');
  await p.shot('more-image');

  await p.eval(`document.querySelector('[data-job-settings] summary').click(); 1`); await sleep(100);
  await p.press('Add a variable');
  await p.clickSel('.s-env input'); await p.type('MODE'); await p.clickSel('.s-env input:nth-of-type(2)'); await p.type('a: b');
  ok(/MODE: 'a: b'/.test(await code()), 'a variable is in the file');
  await p.press('Add a variable'); await p.eval(`document.querySelectorAll('.s-env input')[3].focus(); 1`); await p.type('x');
  ok(/without a name/.test(await p.text('[data-job-env] .s-note')), 'a value without a name is said');
  await p.eval(`document.querySelectorAll('.s-env input')[2].focus(); 1`); await p.type('MODE');
  ok(/Two variables have the name MODE/.test(await p.text('[data-job-env] .s-note')), 'and so is a name that is there twice');
  await p.press('Remove MODE');
  await p.eval(`document.querySelector('[data-job-settings]').scrollIntoView({block:'center'}); 1`);
  await p.shot('more-job-settings');
  await p.press('Remove MODE');
  ok(!/MODE/.test(await code()), 'and is gone when it is removed');

  await p.eval(`window.netFails = true; 1`);
  await add('depReview');
  await p.until(`/No version yet/.test(document.querySelector('.s-pins')?.textContent)`, 'the error');
  ok(await p.eval(`document.querySelector('.bnode.is-selected').classList.contains('has-problem')`), 'without a version the block has a problem');
  await p.shot('more-no-version');
  await p.eval(`window.netFails = false; 1`);
  await p.press('Look up');
  await p.until(`!document.querySelector('.s-pins__no')`, 'the version after Look up');
  ok(!await p.eval(`document.querySelector('.bnode.is-selected').classList.contains('has-problem')`), 'Look up gets it');

  await add('dependabot');
  const file = await last();
  ok(await p.eval(`!document.querySelector('.bnode[data-id="${file}"] .bport') && !document.querySelector('.bnode[data-id="${file}"]').classList.contains('is-loose')`), 'the Dependabot file has no dots and is not loose');
  ok(await p.eval(`[...document.querySelectorAll('.y-tabs button')].some((b) => /dependabot\\.yml/.test(b.textContent))`), 'its file has a tab');
  await p.shot('more-dependabot');
  const cut = await p.eval(`[...document.querySelectorAll('.bnode__title')].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent)`);
  ok(!cut.length, 'whole names on the canvas ' + cut);
  await p.press('Play'); await sleep(200);
  for (let i = 0; i < 40 && !await p.eval(`!!document.querySelector('.plog.is-ok, .plog.is-fail, .plog.is-skip')`); i++) await p.press('One step forward');
  ok(/Done/.test(await p.text('.plog__now b')), 'Play goes to the end: ' + await p.text('.plog__now b'));
  await p.shot('more-play');
  await p.theme('light'); await sleep(200); await p.shot('more-light');
  await p.size(390, 844); await p.press('Blocks'); await p.shot('more-narrow'); ok(await p.wide() <= 0, 'no sideways scroll on a phone');
}, { width: 1366, height: 768, fake });
