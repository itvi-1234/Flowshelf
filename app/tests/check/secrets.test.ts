// Secrets that a script prints, rights of the run token that nothing uses, and downloads that run.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { fixSafe } from '../../src/check/apply.ts';
import { applyEdits, pinEdits } from '../../src/check/fixes.ts';
import type { Finding } from '../../src/check/rules.ts';
import { check, lintText, of, SHA, Y } from './helper.ts';

const indent = (s: string, n: number): string => s.split('\n').map((l) => (l ? ' '.repeat(n) + l : l)).join('\n');
const file = (steps: string, o: { top?: string; os?: string } = {}): string => 'on: push\n' + (o.top ?? 'permissions: {}\n') + 'jobs:\n  a:\n    runs-on: ' + (o.os ?? 'ubuntu-latest') + '\n    timeout-minutes: 5\n    steps:\n' + indent(steps, 6) + '\n';
const ENV = 'env:\n  TOK: ${{ secrets.DEPLOY_TOKEN }}\n  N: 5\n';
const sh = (script: string, more = ''): string => '- run: |\n' + indent(script, 4) + '\n' + indent(more + ENV, 2);
const js = (script: string): string => '- uses: actions/github-script@' + SHA + '\n' + indent(ENV, 2) + '  with:\n    script: |\n' + indent(script, 6);
const leaks = (text: string): Finding[] => of(check(text), 'secret-in-command').filter((f) => /printed|prints/.test(f.title));

test('a changed form of a secret in the log is high', () => {
  for (const s of ['echo "$TOK" | base64', 'base64 <<< "$TOK"', 'printf %s "$TOK" | fold -w1', 'echo "${TOK:0:4} ${TOK:4}"', 'echo "$TOK" | sed "s/./& /g"', '{ echo "$TOK"; } | base64', 'echo "$(echo $TOK | rev)"', 'echo $(echo $TOK | rev)',
    'E=$(echo "$TOK" | base64)\necho $E', 'E="$(echo -n "$TOK" | base64 -w0)"\necho "x $E"', 'echo "$TOK" | base64 -d > ./k.json\ncat k.json', 'env | base64', 'cat <<EOF | base64\n$TOK\nEOF', 'echo $TOK | base64 >> $GITHUB_STEP_SUMMARY',
    'python3 -c "import os; print(os.environ[\'TOK\'][::-1])"', 'for (( i=0; i<${#TOK}; i++ )); do echo "${TOK:$i:1}"; done']) assert.deepEqual(leaks(file(sh(s))).map((f) => f.severity), ['high'], s);
  for (const s of ["console.log(Buffer.from(process.env.TOK).toString('base64'))", 'const { TOK } = process.env\nconst t = TOK\ncore.info(`x ${t.slice(0, 4)}`)']) assert.deepEqual(leaks(file(js(s))).map((f) => f.severity), ['high'], s);
  for (const s of ['Write-Host $env:TOK.Substring(0,4)', 'Write-Host ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($env:TOK)))']) assert.deepEqual(leaks(file(sh(s), { os: 'windows-latest' })).map((f) => f.severity), ['high'], s);
  for (const s of ['base64.b64encode(t.encode())', '" ".join(t)']) assert.equal(leaks(file("- shell: python\n  run: |\n    import os, base64\n    t = os.environ['TOK']\n    print(" + s + ")\n" + indent(ENV, 2)))[0]?.severity, 'high', s);
});

test('a secret in the log as it is', () => {
  for (const s of ['printenv', 'env', 'printenv | sort', 'printenv TOK', 'env | grep TOK', 'declare -p', 'cat <<EOF\n$TOK\nEOF', "cat <<'EOF'\n${{ secrets.A }}\nEOF", 'echo "$TOK" >&2', 'echo "$TOK" | tee f', 'export A=$TOK\necho $A',
    'set -x\ncurl -H "a: $TOK" x', 'set -euxo pipefail\ntool "$TOK"', "node -e 'console.log(process.env.TOK)'"]) assert.deepEqual(leaks(file(sh(s))).map((f) => f.severity), ['medium'], s);
  for (const s of ["core.info('${{ secrets.OTHER }}')", 'console.log(process.env)', "console.log('a', process.env['TOK'])"]) assert.deepEqual(leaks(file(js(s))).map((f) => f.severity), ['medium'], s);
  for (const s of ['Get-ChildItem env:', '$t = $env:TOK\nWrite-Output "a $t"']) assert.equal(leaks(file(sh(s), { os: 'windows-latest' })).length, 1, s);
  // A name from $GITHUB_ENV, in the next step.
  assert.deepEqual(leaks(file('- run: echo "KEY=${{ secrets.A }}" >> $GITHUB_ENV\n- run: echo $KEY | rev')).map((f) => [f.line, f.severity]), [[9, 'high']]);
  // The token of the run ends with the job.
  assert.equal(leaks(file('- run: printenv\n  env:\n    GH_TOKEN: ${{ github.token }}'))[0]!.severity, 'low');
  const both = leaks(file(sh('echo $TOK\necho $TOK | xxd')))[0]!;
  assert.deepEqual([both.line, /and 1 more in this step/.test(both.title)], [10, true]);
});

test('scripts that keep a secret out of the log', () => {
  for (const s of ['echo "::add-mask::$TOK"', "echo '$TOK'", 'echo "${TOK:+set}" ${#TOK}', 'echo "$TOK" | docker login --password-stdin', 'echo "$TOK" | base64 -d > key', 'X=$(echo "$TOK" | jq -r .a)\ntool x', 'echo "$TOK" | wc -c', 'echo "$TOK" | sha256sum',
    'env | grep NODE', 'env | grep -v TOK', 'env | cut -d= -f1', "env | awk -F= '{print $1}'", 'env | sed "s/=.*//"', 'env FOO=1 make', 'env > x.txt', 'echo x$(echo $TOK | base64) > f', 'echo "a=$(echo $TOK | base64)" >> $GITHUB_OUTPUT',
    'set -x\nnpm test', 'set -x\nset +x\ncurl $TOK', '[ -z "$TOK" ] && echo "no TOK"', 'cat <<EOF > f\n$TOK\nEOF', "cat <<'EOF'\n$TOK\nEOF", 'echo $N', 'E=$(echo "$TOK" | base64)\ncurl -H "$E" x', 'TOK=abc\necho $TOK', 'curl -u "$TOK:" x | jq .']) assert.deepEqual(leaks(file(sh(s))).map((f) => f.title), [], s);
  for (const s of ['const o = github.getOctokit(process.env.TOK)\nconsole.log(o)', "core.info(process.env.TOK ? 'yes' : 'no')", 'console.log(process.env.N, process.env.TOK.length)', "if (!process.env.TOK) core.setFailed('TOK is missing')", 'const r = await fetch(u, { headers: { a: process.env.TOK } })\nconsole.log(r.status)', '// console.log(process.env.TOK)']) assert.deepEqual(leaks(file(js(s))).map((f) => f.title), [], s);
  for (const s of ['if ($env:TOK) { Write-Host "yes" }', 'Write-Host $env:TOK.Length', "Write-Host '$env:TOK'", '$r = Invoke-RestMethod -Headers $env:TOK\nWrite-Host $r', '$env:TOK | docker login --password-stdin']) assert.deepEqual(leaks(file(sh(s), { os: 'windows-latest' })).map((f) => f.title), [], s);
});

test('Fix all does not make an encoded secret look solved', async () => {
  const text = file('- run: echo "${{ secrets.DEPLOY_TOKEN }}" | base64'), before = check(text);
  assert.equal(of(before, 'secret-in-command').length, 2);
  const r = await fixSafe(Y, text, async () => SHA), left = leaks(r.text);
  assert.match(r.text, /echo "\$\{DEPLOY_TOKEN\}" \| base64/);
  assert.deepEqual(left.map((f) => [f.severity, f.title]), [['high', 'A changed secret is printed to the log']]);
});

test('variables that cannot be told are named', () => {
  const r = check(file(sh('env | grep "$WHAT"')));
  assert.deepEqual(leaks(r.text), []);
  assert.match(r.unsure.join(), /Line 9 prints some variables/);
});

const WRITE = 'permissions:\n  contents: write\n  id-token: write\n  packages: write\n  actions: write\n';
test('rights to write that no step uses', () => {
  const text = file('- uses: actions/checkout@' + SHA + '\n- run: pip install -e .\n- run: pytest', { top: WRITE }), f = of(check(text), 'permissions')[0]!;
  assert.deepEqual([f.severity, f.line, f.title], ['medium', 3, 'No step seems to use contents: write, id-token: write, packages: write and actions: write']);
  const after = applyEdits(text, f.fix!.edits);
  assert.equal(f.fix!.safe, false);
  assert.deepEqual((Y.parse(after) as { permissions: unknown }).permissions, { contents: 'read', 'id-token': 'none', packages: 'read', actions: 'read' });
  assert.deepEqual(of(check(after), 'permissions'), []);
  assert.equal(lintText(after), '');
  // Only one of the two jobs needs it.
  const two = 'on: push\npermissions:\n  contents: write\njobs:\n  test:\n    runs-on: x\n    steps:\n      - run: npm test\n  rel:\n    runs-on: x\n    steps:\n      - run: git push\n', g = of(check(two), 'permissions')[0]!;
  assert.deepEqual([g.title, g.fix], ['Job test gets contents: write without using it', null]);
});
test('rights that a job uses, or could use, are no problem', () => {
  const fine: [string, string, boolean][] = [
    ['git push', '- run: git push', false], ['trusted publishing', '- run: npm publish', false], ['an action that is not known', '- uses: acme/x@' + SHA, true], ['a script with the token', '- run: ./x.sh\n  env:\n    G: ${{ github.token }}', true], ['github-script', js('await github.rest.x()'), true],
  ];
  for (const [name, steps, unsure] of fine) {
    const r = check(file(steps, { top: 'permissions:\n  ' + (name === 'trusted publishing' ? 'id-token' : 'contents') + ': write\n' }));
    assert.deepEqual(of(r, 'permissions').map((f) => f.title), [], name);
    assert.equal(r.notes.some((u) => /all its permissions to write/.test(u)), unsure, name);
    assert.deepEqual(r.unsure, [], name);
  }
  const call = check('on: push\npermissions:\n  contents: write\njobs:\n  a:\n    uses: ./.github/workflows/x.yml\n');
  assert.deepEqual([of(call, 'permissions').length, call.notes.length], [0, 1]);
  // Rights at the top that reach more than one job are worth a look.
  const own = (more: string): string => ['a', 'b'].map((id) => '  ' + id + ':\n    runs-on: ubuntu-latest\n' + more + '    steps:\n      - uses: acme/x@' + SHA + '\n').join('');
  assert.match(check('on: push\npermissions:\n  contents: write\njobs:\n' + own('')).unsure.join(), /cannot tell if jobs a, b need/);
  assert.deepEqual(check('on: push\npermissions: {}\njobs:\n' + own('    permissions:\n      contents: write\n')).unsure, []);
});

test('a file from the internet that runs without a check', () => {
  const hit = (s: string): Finding[] => of(check(file(sh(s))), 'download');
  for (const s of ['wget -q https://acme.test/tool -O /tmp/tool\nchmod +x /tmp/tool && /tmp/tool', 'curl -sSLo x.sh https://acme.test/i.sh\nbash x.sh', 'curl -LO https://acme.test/a/tool\nchmod +x tool\nsudo ./tool', 'curl https://acme.test/i.sh > i.sh; sh ./i.sh', 'wget https://acme.test/i.py?x=1\npython3 i.py']) {
    assert.deepEqual(hit(s).map((f) => [f.line, f.title]), [[9, 'A file from acme.test runs without a check']], s);
  }
  assert.equal(of(check(file('- run: curl -Lo t https://acme.test/t\n- run: sh t')), 'download').length, 1, 'in the next step');
  for (const s of ['curl -Lo t https://acme.test/t\necho "abc  t" | sha256sum -c\n./t', 'curl -Lo t https://acme.test/t\n[ "$(shasum t)" = x ]\n./t', 'curl -o d.json https://acme.test/d\njq . d.json', 'curl -Lo t https://acme.test/' + SHA + '/t\nsh t', 'curl -sf https://acme.test/x\n./x']) assert.deepEqual(hit(s), [], s);
});

test('Pin it keeps the version as a comment inside { } too', () => {
  const pin = (step: string): { text: string; f: Finding } => { const t = file(step), f = of(check(t), 'pin')[0]!; return { text: applyEdits(t, pinEdits(f.fix!.pin!, SHA)).split('\n').slice(7, -1).join('\n').trim(), f }; };
  for (const [step, want] of [
    ['- {uses: acme/x@v6, with: {a: false, path: b}}', '- {uses: acme/x@' + SHA + ', with: {a: false, path: b}} # v6'],
    ["- {uses: 'acme/x@v6', with: {a: \"b\"}} # mine", "- {uses: 'acme/x@" + SHA + "', with: {a: \"b\"}} # v6 # mine"],
    ["- uses: 'acme/x@v6' # mine", "- uses: 'acme/x@" + SHA + "' # v6 # mine"],
  ] as const) assert.equal(pin(step).text, want);
  // A text that goes on in the next line cannot take a comment, and the page says so.
  const open = pin('- {uses: acme/x@v6, name: "a\n    b"}');
  assert.ok(!open.text.includes('#'));
  assert.match(open.f.how!, /no room for a comment/);
});
