// The page that explains a log.
import { LOOKS, K, pageTest, sleep } from './lib.mjs';

for (const [width, height, theme] of LOOKS) {
  await pageTest('errors-' + width, 'errors.html', async (p, ok) => {
    await p.theme(theme);
    const shot = (what) => p.shot(`errors-${what}-${width}-${theme}`);
    const title = () => p.text('.err__out h2');
    const log = async (text) => {
      await p.eval(`(()=>{const e=document.querySelector('#err-log'); e.focus(); e.select(); return 1})()`);
      await p.type(text);
      await sleep(400);
    };
    await shot('empty');
    for (const label of await p.eval(`[...document.querySelectorAll('.err__try button')].map((b)=>b.textContent)`)) {
      await p.press(label);
      await p.until(`document.querySelector('.err__card.is-error')`, 'the answer for ' + label);
      ok(await p.count('.err__line.is-hit') > 0 && await p.wide() <= 0, label + ': ' + await title());
    }
    await sleep(600);
    ok((await p.eval(`document.querySelector('.err__out').getBoundingClientRect().top`)) < height, 'the answer is in view');
    await shot('known');
    await log('Invalid workflow file: .github/workflows/a.yml#L3');
    ok(await p.eval(`document.querySelector('.err__use').getAttribute('href').endsWith('check.html')`), 'a broken file leads to the check page');
    await log("error: failed to publish to registry at https://crates.io\nthe remote server responded with an error (status 429 Too Many Requests): You have published too many versions of this crate in the last 24 hours");
    ok(await p.eval(`(()=>{const a=document.querySelector('.err__use'); return a.getAttribute('href').endsWith('builder.html')&&/Publish to crates\\.io/.test(a.textContent)})()`), 'an error of crates.io leads to its publish block');
    await log('hello\nerror: <img src=x onerror=alert(1)> npm_abcdefghijklmnopqrstuvwxyz0123456789');
    ok(/do not know/.test(await title()) && !await p.count('.err__out img') && !/npm_abcdef/.test(await p.text('.err__out')), 'an unknown error says so; text stays text, the token is hidden');
    await shot('unknown');
    const key = '-----BEGIN PGP PRIVATE KEY BLOCK-----\n' + ['A', 'B', 'C'].map((c) => c.repeat(4) + 'EXAMPLEFAKEKEYBODYLINE' + '1'.repeat(38)).join('\n') + '\n-----END PGP PRIVATE KEY BLOCK-----';
    await log('gpg: signing failed: No secret key\n' + key);
    ok(/no GPG key/.test(await title()) && !/EXAMPLE/.test(await p.text('.err__out')), 'a private key is hidden');
    await shot('key');
    await log("Deployment 1b2c failed validation:\n - Namespace 'com.example' is not allowed\n - Missing signature for file: a.jar\n - Developers information is missing");
    ok(await p.count('[aria-labelledby=err-same] details') === 2 && !await p.count('[aria-labelledby=err-also]') && await p.wide() <= 0, 'problems of one Maven Central check are to be fixed together');
    await shot('list');
    await log('##[group]Run npm test\n##[endgroup]\nResource not accessible by integration\n+ @example/hello@1.4.0');
    ok(await p.count('.err__maybe') === 1, 'no failed step in the log: the page says so');
    await shot('maybe');
    await log('making it\nthe frob is too small\n##[error]Process completed with exit code 2.');
    ok(/too small/.test(await p.text('.err__out')), 'the lines before the stop are shown');
    await shot('last');
    ok(await p.eval(`(async()=>{const e=document.querySelector('#err-log'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'npm error code EOTP'); e.dispatchEvent(new Event('input',{bubbles:true})); await new Promise((r)=>setTimeout(r,60)); return document.querySelector('.err__out').textContent})()`) === 'Reading the log…', 'the old answer goes away at once');
    await sleep(400);
    ok(/one-time/.test(await title()), 'then the new answer shows');
    await log('all is well');
    ok(/found no error/.test(await title()), 'a log without errors');
    await p.press('Clear');
    ok(await p.eval(`document.activeElement.id`) === 'err-log' && !await p.eval(`document.querySelector('#err-log').value`), 'Clear empties the box and keeps the focus');
    await p.key(...K.Tab);
    ok(!await p.eval(`performance.getEntriesByType('resource').some((r)=>!r.name.startsWith(location.origin)&&!/^https:\\/\\/fonts\\./.test(r.name))`), 'only the font comes from another site');
  }, { width, height });
}
