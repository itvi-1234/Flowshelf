// The Share menu: copy a link and open it, open the files in GitHub, and the setup checklist.
// The clipboard, new tabs and GitHub are stand-ins.
import { LOOKS, K, builderTest, sleep } from './lib.mjs';

const fake = `
  window.__open=[]; window.open=(u)=>{window.__open.push(u);return null};
  window.__clip=''; Object.defineProperty(navigator,'clipboard',{value:{writeText:async(t)=>{window.__clip=t}}});
  const f=window.fetch; window.__calls=0;
  window.fetch=(u,i)=>String(u).startsWith('https://api.github.com/')?(window.__calls++,Promise.resolve(new Response(JSON.stringify({default_branch:'trunk'})))):f(u,i);`;
const SHARE = '[data-popup="share"]';

for (const [width, height, theme] of LOOKS) {
  await builderTest('share-' + width, async (p, ok) => {
    await p.theme(theme);
    const fits = () => p.eval(`(()=>{const e=document.querySelector('.sh-pop')||document.querySelector('.sh-dialog'); const r=e.getBoundingClientRect(); return r.left>=0&&r.right<=innerWidth+.5&&r.top>=0&&r.bottom<=innerHeight+.5&&e.scrollWidth<=e.clientWidth+1})()`);
    const shot = (what) => p.shot(`share-${what}-${width}-${theme}`);
    const blocks = await p.count('.bnode');
    // The button beside Copy. On a phone the file has its own tab.
    const checklist = async () => { if (await p.shown('#btab-yaml')) await p.clickSel('#btab-yaml'); await p.clickSel('.y-bar [data-setup]'); await sleep(100); };
    const canvas = async () => { if (await p.shown('#btab-canvas')) await p.clickSel('#btab-canvas'); };
    await p.clickSel(SHARE);
    ok(await fits(), 'the menu fits');
    await shot('menu');
    await p.clickSel('[data-share="link"]');
    await p.until(`document.querySelector('.sh-row .s-btn--main:not(:disabled)')`, 'the link');
    await shot('link');
    await p.press('Copy link');
    const link = await p.eval('window.__clip');
    ok(link.startsWith(p.url + '#flow='), 'the link is copied, ' + link.length + ' letters');

    await p.clickSel('[data-share-back]');
    await p.clickSel('[data-share="github"]');
    await p.clickSel('[data-share-repo]');
    await p.type('https://github.com/octo/lib');
    await p.until(`document.querySelector('[data-share-branch]').value === 'trunk'`, 'the default branch');
    ok(await p.eval('window.__calls') === 1 && await p.count('[data-share-open]') === 4 && await fits(), 'one question to GitHub, four files');
    await shot('github');
    await p.eval(`document.querySelectorAll('[data-share-open]')[3].click(); 1`);
    await sleep(200);
    ok((await p.eval('window.__open[0]')).startsWith('https://github.com/octo/lib/new/trunk?filename=.github/workflows/'), 'Open goes to the new file page');
    ok((await p.eval('window.__clip')).startsWith('name:'), 'and copies the file');
    await p.key(...K.Escape);
    ok(!await p.count('.sh-pop') && await p.eval(`document.activeElement.dataset.popup`) === 'share', 'Esc closes, the focus goes back');

    await checklist();
    await sleep(200);
    ok(await p.count('[data-check]') === 7 && await fits(), 'the checklist has seven items and fits');
    ok(await p.eval(`[...document.querySelectorAll('[data-check]')].map((e)=>e.dataset.check).join(' ')`) === 'npm-token npm-env npm-branch npm-repository npm-trust files npm-first', 'the settings first, the merge last');
    const filled = () => p.eval(`document.querySelector('[data-check="npm-trust"]').innerText.includes('octo')`);
    ok(await filled(), 'the values of the repo are filled in');
    await p.clickSel('.sh-dialog [data-share-repo]');
    await p.type('/x/y');
    await p.until(`document.querySelector('.sh-dialog [data-share-repo][aria-invalid="true"]')`, 'the text is no repo');
    ok(!await filled(), 'a text that is no repo fills in nothing');
    await p.eval(`(()=>{const e=document.querySelector('.sh-dialog [data-share-repo]'); e.focus(); e.select(); return 1})()`);
    await p.type('octo/lib');
    ok(await filled(), 'a good one fills it in again');
    await shot('checklist');
    await p.clickSel('[data-check="npm-token"] input');
    ok(/1 of 7 done/.test(await p.text('.sh-dialog__top')), 'a tick counts');
    await p.key(...K.Escape);

    // Open in GitHub leads to it too.
    await canvas();
    await p.clickSel(SHARE);
    await p.clickSel('[data-share="github"]');
    await p.clickSel('[data-share-list]');
    ok(await p.count('.sh-dialog') === 1 && !await p.count('.sh-pop'), 'Open in GitHub opens the checklist');
    await p.key(...K.Escape);

    // Maven: the text for pom.xml is not a file to add.
    await p.press('Templates');
    await p.clickSel('[data-template="testMaven"]'); await sleep(150);
    if (await p.count('[data-ask-ok]')) await p.clickSel('[data-ask-ok]');
    await sleep(300);
    await p.clickSel(SHARE);
    await p.clickSel('[data-share="github"]');
    await sleep(200);
    ok(await p.count('[data-share-open]') === 4 && /maven-release-profile\.xml inside your pom\.xml/.test(await p.text('[data-share-inside]')) && await fits(), 'Maven: four files to open, and the text for pom.xml apart');
    await shot('maven-github');
    await p.key(...K.Escape);
    await checklist();
    await sleep(200);
    const secrets = await p.eval(`[...document.querySelectorAll('[data-check="maven-env"] dd code')].map((e)=>e.textContent).join(' ')`);
    ok(secrets === 'maven-central MAVEN_CENTRAL_USERNAME MAVEN_CENTRAL_PASSWORD MAVEN_GPG_KEY MAVEN_GPG_PASSPHRASE' && !/npm/i.test(await p.text('.sh-dialog')), 'Maven: its environment and four secrets, nothing about npm');
    ok(!/xml/.test(await p.text('[data-check="files"]')) && /inside <project>/.test(await p.text('[data-check="inside"]')) && await fits(), 'Maven: the profile has its own item');
    await p.eval(`document.querySelector('[data-check="maven-env"]').scrollIntoView({block:'start',behavior:'instant'}); 1`);
    await shot('maven-checklist');
    await p.key(...K.Escape);

    // Round trip: other blocks on the canvas, then the link in the same tab.
    await p.eval(`(()=>{const k='flowshelf-builder-v1',g=JSON.parse(localStorage.getItem(k)); g.nodes=[g.nodes[0],{id:'n50',type:'runCommand',x:40,y:200,props:{command:'curl -H ghp_'+'a1B2'.repeat(9)}}]; g.edges=[{from:g.nodes[0].id,to:'n50'}]; localStorage.setItem(k,JSON.stringify(g)); return 1})()`);
    await p.goto('about:blank');
    await p.goto(p.url);
    await p.until(`document.querySelectorAll('.bnode').length === 2`, 'the other blocks');
    await p.theme(theme);
    await p.clickSel(SHARE);
    await p.clickSel('[data-share="link"]');
    await p.until(`document.querySelector('.sh-warn')`, 'the warning');
    ok(/GitHub token/.test(await p.text('.sh-warn')), 'it warns about a token in the blocks');
    await shot('secret');
    // Open in GitHub asks first, and is no link: a link would hold the token.
    const secretLink = await (async () => { await p.until(`document.querySelector('.sh-row .s-btn--main:not(:disabled)')`, 'the link'); await p.press('Copy anyway'); return p.eval('window.__clip'); })();
    await p.clickSel('[data-share-back]');
    await p.clickSel('[data-share="github"]');
    await p.until(`document.querySelector('button[data-share-open]')`, 'the Open button');
    ok(!await p.count('a[data-share-open]'), 'no link to GitHub holds the token');
    await p.eval('window.__open=[]; 1');
    await p.clickSel('[data-share-open]');
    await p.until(`document.querySelector('[data-before-copy]')`, 'the question before Open');
    ok(await p.eval('window.__open.length') === 0, 'nothing is opened before the answer');
    await shot('github-secret');
    await p.clickSel('[data-copy-fix]');
    await sleep(200);
    ok(!await p.count('.sh-pop') && !await p.count('[data-before-copy]'), 'Show me closes the menu');

    // The settings of a block are open: on a phone they are a sheet at the bottom.
    await p.pick(await p.eval(`[...document.querySelectorAll('.bnode')].at(-1).dataset.id`));
    await p.clickSel(SHARE);
    await p.clickSel('[data-share="link"]');
    await p.until(`document.querySelector('.sh-warn')`, 'the warning again');
    ok(await p.count('[data-settings]') === 1 && await p.eval(`(()=>{const r=document.querySelector('.sh-row button').getBoundingClientRect(); return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('.sh-row')})()`), 'the menu is above the settings');
    await p.key(...K.Escape);
    await p.eval(`location.hash=${JSON.stringify(link.split('#')[1])}; 1`);
    await p.until(`document.querySelector('[data-shared]')`, 'the question');
    ok(await p.count('[data-shared-block]') === blocks && await fits() && !await p.count('[data-shared-secret]'), 'every block of the link is listed');
    ok(await p.eval(`document.activeElement.matches('[data-shared-cancel]')`), 'Cancel has the focus');
    await shot('ask');
    await p.key(...K.Escape);
    ok(!await p.count('[data-shared]') && await p.eval('location.hash') === '' && await p.count('.bnode') === 2, 'Esc keeps the blocks');
    await p.eval(`location.hash=${JSON.stringify(secretLink.split('#')[1])}; 1`);
    await p.until(`document.querySelector('[data-shared]')`, 'the question for the other link');
    ok(/GitHub token/.test(await p.text('[data-shared-secret]')) && /curl -H ghp_/.test(await p.text('[data-shared-block="runCommand"]')), 'it shows the command, and warns about the token');
    await shot('ask-secret');
    await p.clickSel('[data-shared-cancel]');
    ok(await p.eval('location.hash') === '' && await p.count('.bnode') === 2, 'Cancel keeps the blocks');
    await p.goto('about:blank');
    await p.goto(link);
    await p.until(`document.querySelector('[data-shared]')`, 'the question when the page opens with a link');
    await p.clickSel('[data-shared-open]');
    await sleep(300);
    ok((await p.saved()).nodes.length === blocks && await p.eval('location.hash') === '', 'the link brings the blocks back');
    ok(await p.shown('[data-canvas]') && await p.count('.bnode') === blocks, 'they are on the canvas');
    await p.goto('about:blank');
    await p.goto(p.url + '#flow=1z.broken');
    await p.until(`document.querySelector('[data-toast]:not([hidden])')`, 'the message');
    ok(/could not be read/.test(await p.text('[data-toast]')) && await p.eval('location.hash') === '', 'a broken link says so');
  }, { width, height, fake });
}
