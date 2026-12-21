// Fix all safe ones, looking up commits, and links to files. The network is a stand-in.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { fixOne, fixSafe } from '../../src/check/apply.ts';
import { createLookup } from '../../src/check/fixes.ts';
import { getFile, isLink, readLink } from '../../src/check/link.ts';
import { check, lintText, of, SHA, Y } from './helper.ts';

const answer = (text: string, status = 200, headers: Record<string, string> = {}): Response => new Response(text, { status, headers });
const BAD = `name: Triage   # keep me
on: issues
permissions:
  contents: read
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5 # the code
      - uses: acme/one@v1
      - uses: acme/one@v1
      # Both in one step
      - run: |
          tool "\${{ github.event.issue.title }}" --key "\${{ secrets.KEY }}"
`;

test('fix all: only the safe ones, each action asked for once, comments stay', async () => {
  const asked: string[] = [];
  const lookup = createLookup(async (u) => { asked.push(u); return answer(SHA + '\n'); });
  const r = await fixSafe(Y, BAD, lookup), after = check(r.text);
  assert.equal(asked.length, 2);
  assert.ok(asked.every((u) => u.startsWith('https://api.github.com/repos/')));
  assert.equal(r.done, 5);
  assert.deepEqual(r.left, []);
  assert.deepEqual(after.findings.filter((f) => f.fix?.safe), []);
  assert.ok(of(after, 'timeout').length, 'a time limit is a choice of the user');
  assert.equal(r.text, BAD.replace('checkout@v5 #', 'checkout@' + SHA + ' # v5 #').replaceAll('one@v1', 'one@' + SHA + ' # v1')
    .replace('- run: |', '- env:\n          KEY: ${{ secrets.KEY }}\n          ISSUE_TITLE: ${{ github.event.issue.title }}\n        run: |')
    .replace('${{ github.event.issue.title }}" --key "${{ secrets.KEY }}', '${ISSUE_TITLE}" --key "${KEY}'));
  assert.equal(lintText(r.text), '');
});

test('fix all: no answer from GitHub leaves the pins and says why; the rest is fixed', async () => {
  let n = 0;
  const reset = String(Math.floor(new Date(2030, 0, 1, 15, 4).getTime() / 1000));
  const r = await fixSafe(Y, BAD, createLookup(async () => { n++; return answer('', 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }); }));
  assert.ok(n <= 2);
  assert.equal(r.done, 2);
  assert.match(r.left.join(), /used up.*after 15:04/);
  assert.match(r.text, /acme\/one@v1\n/);
  const gone = await fixSafe(Y, BAD, createLookup(async (u) => (u.includes('acme') ? answer('', 404) : answer(SHA))));
  assert.deepEqual(gone.left, ['GitHub has no public acme/one@v1.']);
  assert.match(gone.text, new RegExp('checkout@' + SHA));
});

test('one fix: a strange answer changes nothing', async () => {
  const pin = of(check(BAD), 'pin')[0]!.fix!;
  assert.match(JSON.stringify(await fixOne(BAD, pin, createLookup(async () => answer('<html>')))), /no commit for/);
  assert.match(JSON.stringify(await fixOne(BAD, pin, createLookup(async () => { throw new TypeError('net'); }))), /Could not reach/);
});

test('one fix: it names the lines that are different now', async () => {
  const text = 'name: R\non: push\npermissions: {}\n\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v5\n      - run: npm publish --otp ${{ secrets.O }}\n';
  for (const rule of ['concurrency', 'timeout', 'kept-token', 'publish-order', 'secret-in-command', 'pin'] as const) {
    const r = await fixOne(text, of(check(text), rule)[0]!.fix!, createLookup(async () => answer(SHA)));
    assert.ok('lines' in r, rule);
    const now = r.text.split('\n'), was = new Set(text.split('\n'));
    assert.ok(r.lines.length && r.lines.every((n) => !was.has(now[n - 1]!)), rule + ' ' + r.lines.join());
    if (rule === 'concurrency') assert.deepEqual(r.lines, [5]);
  }
});

test('links to a file', async () => {
  const at = (t: string): string => { const r = readLink(t); return 'address' in r ? r.address : ''; };
  const raw = 'https://raw.githubusercontent.com/o/r/';
  assert.equal(at('https://github.com/o/r/blob/main/.github/workflows/a.yml#L3'), raw + 'main/.github/workflows/a.yml');
  assert.equal(at('github.com/o/r/blob/feat/x/a.yaml?plain=1'), raw + 'feat/x/a.yaml');
  assert.equal(at('https://github.com/o/r/actions/workflows/a.yml'), raw + 'HEAD/.github/workflows/a.yml');
  assert.equal(at('https://raw.githubusercontent.com/o/r/refs/heads/main/a%20b.yml'), raw + 'refs/heads/main/a%20b.yml');
  for (const bad of ['https://github.com/o/r', 'https://github.com/o/r/blob/main/a.js', 'https://github.com/o/r/blob/main/../../x/a.yml', 'https://github.com/o/r/blob/main/%2e%2e/a.yml', 'https://github.com/o/r/blob/main/%zz.yml', 'https://evil.test/o/r/blob/main/a.yml']) assert.equal(at(bad), '', bad);
  assert.ok(isLink(' https://github.com/o/r/blob/main/a.yml\n') && !isLink('name: x') && !isLink('https://evil.test/github.com/') && !isLink('github.com/a b'));
  const link = readLink('https://github.com/o/r/blob/main/a.yml');
  assert.ok('address' in link);
  assert.deepEqual(await getFile(link, async () => answer('on: push')), { text: 'on: push' });
  assert.match(JSON.stringify(await getFile(link, async () => answer('', 404))), /private/);
  assert.match(JSON.stringify(await getFile(link, async () => answer('x'.repeat(300_001)))), /too big/);
});
