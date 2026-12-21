// No secret of a log may show in the answer. All keys and passwords here are made up.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { explain } from '../../src/errors/explain.ts';
import { findKeys, maskSecrets, safeLine } from '../../src/errors/secrets.ts';

const BEGIN = '-----BEGIN PGP PRIVATE KEY BLOCK-----';
const END = '-----END PGP PRIVATE KEY BLOCK-----';
const BODY = ['lQdGBEXAMPLEFAKEKEYBODYLINE' + '0'.repeat(37), 'AAAAEXAMPLEFAKEKEYBODYLINE' + '1'.repeat(38), 'CCCCEXAMPLEFAKEKEYBODYLINE' + '2'.repeat(38), 'shortEXAMPLE==', '=aB3d'];
const shown = (lines: string[]): string[] => { const k = findKeys(lines); return lines.map((_, i) => safeLine(lines, k, i)); };
const clear = (lines: string[]): string[] => shown(lines).filter((l) => /EXAMPLE|aB3d/.test(l));

test('a private key is hidden from BEGIN to END', () => {
  assert.deepEqual(shown(['a', BEGIN, '', ...BODY, END, 'b']), ['a', BEGIN, '***', ...BODY.map(() => '***'), END, 'b']);
  for (const kind of ['RSA PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'PRIVATE KEY', 'ENCRYPTED PRIVATE KEY'])
    assert.deepEqual(clear([`-----BEGIN ${kind}-----`, 'odd EXAMPLE line, with words', ...BODY, `-----END ${kind}-----`]), [], kind);
});

test('a private key that is cut off, or has no BEGIN, is hidden', () => {
  assert.deepEqual(clear([BEGIN, 'Version: GnuPG v2', '', ...BODY]), []);
  assert.deepEqual(shown([BEGIN, ...BODY.slice(0, 2), 'gpg: no valid data found.']).at(-1), 'gpg: no valid data found.');
  assert.deepEqual(clear(['x: y', ...BODY, END]), []);
  assert.deepEqual(clear(BODY), []);
  assert.deepEqual(clear(['12 | ' + BODY[1]!, '[INFO] ' + BODY[2]!]), []);
  // One key without END, then a whole one.
  assert.deepEqual(clear([BEGIN, ...BODY, 'done: ok', BEGIN, ...BODY, END]), []);
});

test('a private key in one line is hidden', () => {
  assert.equal(shown([`KEY: ${BEGIN} ${BODY.join('\\n')} ${END} x`])[0], `KEY: ${BEGIN}***${END} x`);
  assert.deepEqual(clear([`KEY: ${BEGIN}\\n${BODY.join('\\n')}`]), []);
  assert.deepEqual(clear([`KEY: ${BEGIN} ${BODY[0]}`, ...BODY, `${BODY[1]} ${END}`]), []);
  assert.equal(maskSecrets('LS0tLS1CRUdJTiBQR1AgUFJJVkFURSBLRVk'), '***');
});

test('the answer hides a key with time stamps', () => {
  const log = ['gpg: signing failed: No secret key', BEGIN, ...BODY, END].map((l) => '2026-03-04T10:15:12.1204511Z ' + l).join('\n');
  const r = explain(log);
  assert.equal(r.causes[0]!.rule.id, 'maven-gpg-key');
  assert.deepEqual(r.causes[0]!.shown.map((l) => l.text), ['gpg: signing failed: No secret key', BEGIN, '***', '***']);
});

test('passwords in the forms of the publish tools are hidden', () => {
  for (const [line, want] of [
    ['Authorization: Basic RVhBTVBMRTpFWEFNUExF', 'Authorization: Basic ***'],
    ['curl -H "Authorization: Custom EXAMPLE" https://example.com', 'curl -H "Authorization: ***" https://example.com'],
    ['sent Basic RVhBTVBMRTpFWEFNUExF', 'sent Basic ***'],
    ['twine upload -u __token__ -p EXAMPLEtwineflag000 dist/*', 'twine upload -u __token__ -p *** dist/*'],
    ["twine upload --password 'EXAMPLE two words' dist/*", 'twine upload --password *** dist/*'],
    ['cargo publish --token EXAMPLEtoken', 'cargo publish --token ***'],
    ['curl -u bob:EXAMPLEpw https://example.com', 'curl -u bob:*** https://example.com'],
    ['<password>EXAMPLEsettingsxmlpw000</password> <passphrase>EXAMPLE pass</passphrase>', '<password>***</password> <passphrase>***</passphrase>'],
    ['MAVEN_GPG_PASSPHRASE: EXAMPLE pass phrase words secret=EXAMPLEplainsecret', 'MAVEN_GPG_PASSPHRASE: ***'],
    ['  CENTRAL_PASSWORD: EXAMPLE two words', '  CENTRAL_PASSWORD: ***'],
    ['mvn -Dgpg.passphrase=EXAMPLE deploy', 'mvn -Dgpg.passphrase=*** deploy'],
    ['run secret=EXAMPLEplainsecret now', 'run secret=*** now'],
    ['Set-Cookie: session=EXAMPLEcookie; HttpOnly', 'Set-Cookie: session=***'],
    ['curl -H "Cookie: a=EXAMPLE; b=EXAMPLE" https://example.com', 'curl -H "Cookie: a=***" https://example.com'],
    ['{"password": "EXAMPLE two words", "user": "bob"}', '{"password": ***, "user": "bob"}'],
  ] as const) assert.equal(maskSecrets(line), want);
});

test('normal lines stay as they are', () => {
  for (const s of ['<password>${env.CENTRAL_PASSWORD}</password>', '  NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}', '  MAVEN_GPG_PASSPHRASE: ${{ secrets.GPG_PASSPHRASE }}', 'id-token: write', 'id-token=write', 'mkdir -p dist/files', 'docker run -p 8080:80 app', 'pytest -p no:cacheprovider',
    'gpg: signing failed: Bad passphrase', 'Basic understanding', 'npm error need auth You need to authorize this machine', 'sha256 9F86D081884C7D659A2FEAA0C55AD015A3BF4F1B2B0B822CD15D6C15B0F00A08', '='.repeat(80), '/home/runner/work/hello/hello/src/main/java/com/example/hello/World2',
    'Save it with the BEGIN and END lines', 'echo $TOKEN | docker login --password-stdin', 'Merging', 'cookie: not set'])
    assert.equal(shown([s])[0], s);
  assert.deepEqual(shown(['done', 'Merging', 'ok']), ['done', 'Merging', 'ok']);
});

test('keys in huge logs are hidden quickly', () => {
  const many = (block: string[]): string => { const t = block.join('\n') + '\n'; return t.repeat(Math.ceil(5_000_000 / t.length)); };
  const logs = {
    keys: many([BEGIN, ...BODY, END]), begins: many([BEGIN]), ends: many([END]), body: BEGIN + '\n' + many([BODY[1]!]), noBegin: many([BODY[1]!]) + END,
    dashes: many(['-'.repeat(3900)]), onlyBegin: many(['-----BEGIN '.repeat(300)]), endAfterMany: many([...Array<string>(3000).fill(BODY[1]!), END]),
  };
  for (const [name, log] of Object.entries(logs)) {
    const t = performance.now();
    const r = explain('npm error code EOTP password: x token=\n' + log + '\nnpm error code e401');
    const ms = performance.now() - t;
    if (process.env.SHOW_TIMES) console.log(name, Math.round(ms));
    assert.ok(ms < 3000, `${name}: ${Math.round(ms)} ms`);
    assert.ok(!r.causes.some((c) => c.shown.some((l) => l.text.includes('EXAMPLE'))), name);
  }
  for (const s of ['password ', 'secret=', '-p ', "--token '", '<token>', 'curl -u ', 'a'.repeat(60) + ' ', 'authorization: ', 'x-', '-----begin ']) {
    const t = performance.now();
    maskSecrets(('twine ' + s.repeat(4000)).slice(0, 4000));
    assert.ok(performance.now() - t < 200, `${s}: ${Math.round(performance.now() - t)} ms`);
  }
});
