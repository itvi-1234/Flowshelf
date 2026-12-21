// "Start from a repo", from its button to the blocks on the canvas. GitHub, npm and PyPI are made up.
import { LOOKS, K, SITE, builderTest, sleep } from './lib.mjs';

const fake = `(()=>{
  const J=(o)=>new Response(JSON.stringify(o)), pk=JSON.stringify, real=window.fetch, none=()=>new Response('',{status:404});
  const F={'package.json':pk({private:true,name:'root',scripts:{test:'x',build:'y'},engines:{node:'>=20'}}),'package-lock.json':'{}',
    'packages/core/package.json':pk({name:'@ann/core',version:'1.2.0',exports:'./x',scripts:{test:'x'},repository:'ann/tool'}),
    'packages/cli/package.json':pk({name:'@ann/cli',version:'1.2.0',bin:'x',scripts:{test:'x'}}),
    'pyproject.toml':'[build-system]\\nrequires=[]\\n[project]\\nname="anntool"\\nversion="1.0.0"\\nreadme="README.md"\\n','tests/test_a.py':'','.github/workflows/ci.yml':'x'};
  window.fetch=async(u,i)=>{ u=String(u); const at=new URL(u,location.href);
    if(at.host==='api.github.com'){
      if(u.includes('ann/none')) return none();
      if(u.includes('ann/full')) return new Response('',{status:403,headers:{'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+1800)}});
      if(u.includes('/git/trees/')) return J({tree:Object.keys(F).map(path=>({path,type:'blob',mode:'100644'}))});
      return J({full_name:'ann/tool',default_branch:'main'});
    }
    if(at.host==='raw.githubusercontent.com'){const k=u.split('/HEAD/')[1]; return u.includes('ann/tool')&&Object.hasOwn(F,k)?new Response(F[k]):none();}
    if(at.host==='registry.npmjs.org') return u.includes('core')?J({version:'1.2.0',repository:'ann/tool'}):none();
    if(at.host==='pypi.org') return none();
    if(at.host!==location.host) throw new TypeError('no net');
    return real(u,i);
  };
})()`;

for (const [width, height, theme] of LOOKS) {
  const phone = width < 560;
  await builderTest('repo-' + width, async (p, ok) => {
    await p.theme(theme);
    const shot = (what) => p.shot(`repo-${what}-${width}-${theme}`);
    const read = async (text) => {
      await p.eval(`(()=>{const e=document.querySelector('[data-repo-link]'); e.focus(); e.select(); return 1})()`);
      await p.type(text);
      await p.clickSel('[data-repo-read]');
      await p.until(`document.querySelector('[data-repo-read]:not(:disabled)')`, 'the answer for ' + text);
      return p.text('[data-repo-error]');
    };
    if (phone) { await p.clickSel('[data-popup="templates"]'); await shot('menu'); await p.clickSel('[data-open-repo="menu"]'); }
    else await p.clickSel('[data-open-repo=""]');
    ok(await p.shown('[data-repo-start]') && await p.eval(`document.activeElement.matches('[data-repo-link]')`), 'the dialog opens, the link box has the focus');
    ok(/not a GitHub repo/.test(await read('hello')), 'text that is no repo');
    ok(!!await read('ann/none'), 'a repo that is not there: ' + await p.text('[data-repo-error]'));
    ok(/used up[^]*Try again after/.test(await read('ann/full')), 'the limit: ' + await p.text('[data-repo-error]'));
    await shot('limit');
    ok(await read('https://github.com/ann/tool') === null, 'a link is read');
    await p.until(`document.querySelector('[data-choice]')`, 'the choices');
    ok(await p.count('[data-choice] input:checked') === 0 && await p.eval(`document.querySelector('[data-repo-put]').disabled`), 'nothing is chosen by itself');
    await shot('found');
    ok(await p.eval(`[...document.querySelectorAll('[data-choice]')].map((e)=>e.dataset.choice).join(' ')`) === 'test-npmPublish npmPublish tests pypiPublish test-pypiPublish' && /npm and PyPI\. One workflow holds one publish block/.test(await p.text('.rs__scroll--main')), 'npm and PyPI are choices, one for each workflow');
    await p.clickSel('[data-choice="pypiPublish"] label');
    ok(await p.count('.rs__blocks li') === 2 && /pypi-publish\.yml/.test(await p.text('.rs__blocks')) && /pending publisher/.test(await p.text('[data-choice="pypiPublish"]')), 'only publish: two blocks, and what to do first');
    await shot('pypi');
    await p.clickSel('[data-choice="test-npmPublish"] label');
    ok(await p.count('.rs__blocks li') > 5, 'the blocks are listed');
    await shot('blocks');
    ok(await p.wide() <= 0 && await p.eval(`(()=>{const e=document.querySelector('.rs__scroll--main'); return e.scrollWidth<=e.clientWidth})()`), 'nothing is wider than the screen');
    await p.clickSel('[data-repo-put]');
    ok(!await p.count('[data-repo-start]') && await p.count('[data-ask]') === 1, 'it asks before it replaces the blocks');
    await p.clickSel('[data-ask-ok]');
    await sleep(300);
    ok((await p.saved()).nodes.at(-1).type === 'npmPublish' && (await p.saved()).nodes[0].props.defaultBranch === 'main', 'the blocks are on the canvas, the default branch is kept');
    await shot('canvas');

    // The address of the home page's link.
    await p.goto('about:blank');
    await p.goto(SITE + '/builder.html#start=repo');
    await p.until(`document.querySelector('[data-repo-start]')`, 'the dialog from a link');
    ok(await p.eval(`document.querySelector('[data-repo-link]').value`) === 'ann/tool' && await p.eval('location.hash') === '', '#start=repo opens it, the name is kept');
    await p.key(...K.Escape);
    ok(!await p.count('[data-repo-start]'), 'Esc closes it');
  }, { width, height, fake });
}
