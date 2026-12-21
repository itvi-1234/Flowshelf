// The publish blocks: each template, its settings and files, the text for pom.xml, and a dry run.
import { SITE, builderTest, sleep } from './lib.mjs';

const ALL = [['testNpm', 'Publish to npm', 'npm.html#token'], ['testPypi', 'Publish to PyPI', 'pypi.html#setup'], ['testMaven', 'Publish to Maven Central', 'maven.html#setup'],
  ['testCrates', 'Publish to crates.io', 'crates.html#token'], ['testGo', 'Publish Go modules', 'go.html#version']];

await builderTest('registries', async (p, ok) => {
  const icons = await p.eval(`[...document.querySelectorAll('.bpal__item[data-type$="Publish"] path')].map((e) => e.getAttribute('d'))`);
  ok(icons.length === 5 && new Set(icons).size === 5, 'each publish block has its own icon');
  for (const [key, title, setup] of ALL) {
    await p.press('Templates');
    await p.clickSel(`[data-template="${key}"]`); await sleep(150);
    await p.press('Load'); await sleep(300);
    const id = await p.eval(`[...document.querySelectorAll('.bnode')].at(-1).dataset.id`);
    ok(await p.text(`.bnode[data-id="${id}"] .bnode__title`) === title && await p.eval(`(()=>{const e=document.querySelector('.bnode[data-id="${id}"] .bnode__title');return e.scrollWidth<=e.clientWidth})()`), title + ': the block shows its whole name');
    ok(await p.count('.bnode.has-problem') === 0, title + ': no problems');
    await p.pick(id);
    const card = await p.text('[data-settings]'), link = await p.eval(`document.querySelector('[data-settings] .s-about a').href`);
    ok(link === SITE + '/guides/' + setup, title + ': the setup link is ' + link);
    ok(key === 'testNpm' || !/npm/i.test(card.replace(/Runs after.*/s, '')), title + ': nothing about npm in its settings');
    ok(await p.text('[data-yaml] [data-setup]') === '4 files + setup' && await p.shown('[data-settings] [data-setup]'), title + ': the files and the setup are beside Copy and in the block');
    ok(await p.text(`.bnode[data-id="${id}"] .bnode__io`).then((t) => /^tested/.test(t)), title + ': the block says it waits for the tests');
    const files = await p.count('.y-tabs button'), into = await p.count('.y-into');
    ok(files === (key === 'testMaven' ? 5 : 4) && into === (key === 'testMaven' ? 1 : 0), title + ': ' + files + ' tabs');
    await p.eval(`(()=>{const s=document.querySelector('[data-play-event]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'handDry');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`);
    await p.press('Play');
    for (let i = 0; i < 40 && !await p.eval(`!!document.querySelector('.plog.is-ok, .plog.is-fail, .plog.is-skip')`); i++) await p.press('One step forward');
    const end = await p.text('.plog__now b');
    ok(/are built, but nothing is (published|uploaded), because dry run is on/.test(end) && (key !== 'testMaven' || /uploaded/.test(end)), title + ': ' + end);
    ok(await p.count('.plog__line') === 0, title + ': the log stays closed');
    ok(await p.eval(`(()=>{const e=document.querySelector('.plog__now b');return e.scrollWidth<=e.clientWidth})()`), title + ': the whole result shows');
    ok(await p.eval(`getComputedStyle(document.querySelector('.bnode[data-id="${id}"]'),'::after').content`) === '"Built, not ' + (key === 'testMaven' ? 'uploaded' : 'published') + '"', title + ': the word on the block');
    await p.press('Clear the preview');
    if (key !== 'testMaven') continue;
    await p.press('maven-release-profile.xml'); await sleep(150);
    ok(/inside your pom\.xml/.test(await p.text('.y-note')) && /pom\.xml/.test(await p.text('.y-path')), 'the profile says it goes inside pom.xml');
    ok(await p.eval(`[...document.querySelectorAll('.y-bar .s-btn')].map((b)=>b.ariaLabel??'').join()`) === ',Copy the text for your pom.xml,Download the text for your pom.xml', 'Copy and Download say it too');
    await p.shot('registries-maven');
    await p.press('maven-publish.yml'); await sleep(150);
    ok(await p.count('.y-note') === 0, 'a normal file has no such note');
  }
  const n = await p.count('.bnode');
  await p.eval(`document.querySelector('[data-type="pypiPublish"]').click(); 1`); await sleep(200);
  ok(await p.count('.bnode') === n && /one publish block/i.test(await p.text('[data-toast]')), 'a second publish block is refused');
  // Only Start is left: one click puts a block after it.
  await p.press('Start again'); await p.clickSel('[data-ask-ok]'); await sleep(200);
  await p.eval(`document.querySelector('[data-type="pypiPublish"]').click(); 1`); await sleep(200);
  ok(await p.count('.bnode') === 2 && await p.count('.bnode.has-problem, .bnode.is-loose') === 0 && /pypi-build:/.test(await p.text('.y-code')), 'a publish block goes right after Start');
}, { width: 1366, height: 768 });
