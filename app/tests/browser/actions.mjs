// Finding an action: the blocks list, the Action box, the search on GitHub and other versions.
// GitHub and the list of versions are made up.
import { LOOKS, K, builderTest, sleep } from './lib.mjs';

const fake = `(()=>{
  const J=(o)=>new Response(JSON.stringify(o)), real=window.fetch; window.__asked=[];
  const sha=(v)=>[...v].map(c=>c.charCodeAt(0).toString(16)).join('').padEnd(40,'0').slice(0,40);
  window.fetch=async(u,i)=>{ u=String(u); const at=new URL(u,location.href);
    if(at.host===location.host) return real(u,i);
    window.__asked.push(u);
    if(at.host==='data.jsdelivr.com') return J({versions:['2.1.0','2.0.0','1.0.0'].map(version=>({version}))});
    if(at.pathname==='/search/repositories') return J({total_count:2,items:[
      {full_name:'ann/ftp-up',description:'Upload <b>files</b>',stargazers_count:1500,archived:false,default_branch:'main'},
      {full_name:'bob/old-ftp',description:'Old',stargazers_count:9000,archived:true,default_branch:'main'}]});
    if(at.host==='api.github.com'&&at.pathname.includes('/commits/')) return new Response(sha(decodeURIComponent(at.pathname.split('/commits/')[1])));
    if(at.host==='raw.githubusercontent.com'&&/action\\.yml$/.test(at.pathname)) return new Response('name: Made up\\ninputs:\\n  path:\\n    description: The folder\\n    required: true\\noutputs:\\n  url:\\n    description: The address\\nruns:\\n  using: node24\\n  main: x.js\\n');
    return new Response('',{status:404});
  };
})()`;
const BOX = '[data-settings] input[role=combobox]';

for (const [width, height, theme] of LOOKS) {
  await builderTest('actions-' + width, async (p, ok) => {
    await p.theme(theme);
    const phone = width < 900, shot = (what) => p.shot(`actions-${what}-${width}-${theme}`);
    const props = async () => (await p.saved()).nodes.find((n) => n.type === 'useAction').props;
    const loaded = (action, ref) => p.until(`JSON.parse(localStorage.getItem('flowshelf-builder-v1')).nodes.some((n)=>n.props?.action===${JSON.stringify(action)}&&n.props.ref===${JSON.stringify(ref)}&&n.props.meta)`, action + ' ' + ref);
    if (phone) await p.clickSel('#btab-blocks');
    await p.clickSel('.bpal__search input');
    await p.type('docker');
    await p.until(`document.querySelectorAll('.act-item').length`, 'actions in the list');
    ok(await p.count('.act-item') === 5 && await p.eval('window.__asked.length') === 0, 'the list finds actions, nothing is sent');
    await shot('list');
    await p.clickSel('.act-item[data-action="docker/build-push-action"]');
    await loaded('docker/build-push-action', 'v2.1.0');
    const first = await props();
    ok(/^[0-9a-f]{40}$/.test(first.sha) && first.stepId && Object.keys(first.meta.inputs).join() === 'path', 'a click adds the block and loads the newest version');
    await sleep(200);
    await shot('loaded');

    // A value for its input, and what its job must be allowed to do.
    await p.eval(`(()=>{const e=[...document.querySelectorAll('[data-settings] .s-field')].find((x)=>x.querySelector('.s-key')?.textContent==='path').querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'dist'); e.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
    ok(/Needs packages: write to push an image to ghcr\.io/.test(await p.text('[data-action-needs]')), 'the card says what the job needs: ' + await p.text('[data-action-needs]'));

    await p.press('Change version');
    await p.until(`document.querySelector('[data-settings] select[aria-label="Version"]')`, 'the versions');
    await p.eval(`(()=>{const s=document.querySelector('[data-settings] select[aria-label="Version"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'2.0.0'); s.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
    await sleep(60);
    await shot('version');
    await p.press('Use');
    await loaded('docker/build-push-action', 'v2.0.0');
    ok((await props()).sha !== first.sha, 'another version has another commit');
    ok((await props()).with.path === 'dist', 'another version keeps the inputs');

    await p.clickSel(BOX);
    await p.eval(`document.querySelector('${BOX}').select(); 1`);
    await p.type('ftp');
    await sleep(100);
    const before = await p.eval(`window.__asked.filter((u)=>u.includes('/search/')).length`);
    await p.eval(`[...document.querySelectorAll('.act-opt--find, [role=option]')].find((e)=>/Search all of GitHub/.test(e.textContent)).click(); 1`);
    await p.until(`document.querySelector('.act-list__note')`, 'the GitHub search');
    const names = await p.eval(`[...document.querySelectorAll('.act-opt__name')].map((e)=>e.textContent).join(' ')`);
    ok(before === 0 && /ann\/ftp-up/.test(names) && !/old-ftp/.test(names), 'GitHub is asked only on a click; old repos are left out');
    ok(await p.count('.act-list b') === 0, 'text from GitHub stays text');
    await shot('github');
    await p.eval(`[...document.querySelectorAll('[role=option]')].find((e)=>/ann\\/ftp-up/.test(e.textContent)).click(); 1`);
    await loaded('ann/ftp-up', 'v2.1.0');
    ok(Object.keys((await props()).with).length === 0 && /inputs of docker\/build-push-action are taken out/.test(await p.text('[data-toast]')), 'another action does not get the old inputs, and the page says so');
    await p.eval(`document.querySelector('[data-undo]').click(); 1`); await sleep(100);
    ok((await props()).action === 'docker/build-push-action' && (await props()).with.path === 'dist', 'Undo brings the action and its inputs back');
    await p.eval(`document.querySelector('[data-redo]').click(); 1`); await sleep(100);
    ok(/^[0-9a-f]{40}$/.test((await props()).sha), 'the action from GitHub is loaded and pinned');
    await sleep(200);
    await shot('github-loaded');
    ok(await p.wide() <= 0, 'no sideways scroll');
    await p.key(...K.Escape);
  }, { width, height, fake, quiet: /404/ });
}
