// Values that take a detour: env, outputs, $GITHUB_ENV and files of another run.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import type { Finding, RuleId } from '../../src/check/rules.ts';
import { check, lintText, of, press, SHA } from './helper.ts';

const PRT = 'pull_request_target', RUN = '\n  workflow_run:\n    workflows: [x]\n    types: [completed]';
const HEAD = '${{ github.event.pull_request.head.sha }}';
interface More { top?: string; job?: string; before?: string; perms?: string; os?: string }
const indent = (s: string, n: number): string => s.split('\n').map((l) => (l ? ' '.repeat(n) + l : l)).join('\n');
function flow(on: string, steps: string, o: More = {}): string {
  return 'on: ' + on + '\npermissions:\n' + (o.perms ?? '  contents: read\n') + (o.top ?? '') + 'jobs:\n' + (o.before ?? '') + '  a:\n    runs-on: ' + (o.os ?? 'ubuntu-latest') + '\n    timeout-minutes: 5\n' + (o.job ?? '') + '    steps:\n' + indent(steps, 6) + '\n';
}
const get = (ref: string, v = SHA): string => '- uses: actions/checkout@' + v + '\n  with:\n    ref: ' + ref + '\n    persist-credentials: false\n';
const MAKE = '- run: make\n  env:\n    K: ${{ secrets.K }}';
const first = (text: string, rule: RuleId): Finding | undefined => {
  assert.deepEqual(of(check(text), 'broken').map((f) => f.title), [], text);
  return of(check(text), rule)[0];
};
const sev = (text: string, rule: RuleId): string => first(text, rule)?.severity ?? 'none';
const meta = (value: string, step: string): string => '  meta:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    outputs:\n      sha: ' + value + '\n    steps:\n' + indent(step, 6) + '\n';

test('code of a pull request is followed through env, steps, jobs and $GITHUB_ENV', () => {
  const env = (v: string): string => 'env:\n  SHA: ' + v + '\n';
  const yes: Record<string, string> = {
    'env of the workflow': flow(PRT, get('${{ env.SHA }}') + MAKE, { top: env(HEAD) }),
    'env of the job': flow(PRT, get('${{ env.SHA }}') + MAKE, { job: indent(env(HEAD), 4) }),
    'env with a ref': flow(PRT, get('${{ env.SHA }}') + MAKE, { top: env('refs/pull/${{ github.event.number }}/merge') }),
    'a workflow_run': flow(RUN, get('${{ env.SHA }}') + MAKE, { top: env('${{ github.event.workflow_run.head_sha }}') }),
    'the output of a step': flow(PRT, '- id: m\n  run: echo "sha=$S" >> "$GITHUB_OUTPUT"\n  env:\n    S: ' + HEAD + '\n' + get('${{ steps.m.outputs.sha }}') + MAKE),
    'a step that asks GitHub': flow('issue_comment', '- id: m\n  run: echo sha=$(gh pr view "$N" --json headRefOid -q ".headRefOid") >> $GITHUB_OUTPUT\n' + get('${{ steps.m.outputs.sha }}') + MAKE),
    'JavaScript': flow('issue_comment', '- id: m\n  uses: actions/github-script@' + SHA + "\n  with:\n    script: |\n      const pr = await github.rest.pulls.get({ pull_number: 1 })\n      core.setOutput('sha', pr.data.head.sha)\n" + get('${{ steps.m.outputs.sha }}') + MAKE),
    'the output of a job': flow(PRT, get('${{ needs.meta.outputs.sha }}') + MAKE, { job: '    needs: meta\n', before: meta(HEAD, '- run: echo') }),
    'a step and a job': flow(PRT, get('${{ needs.meta.outputs.sha }}') + MAKE, { job: '    needs: meta\n', before: meta('${{ steps.x.outputs.v }}', '- id: x\n  run: |\n    {\n      echo "v<<EOF"\n      echo "${{ github.event.pull_request.head.sha }}"\n      echo EOF\n    } >> $GITHUB_OUTPUT') }),
    '$GITHUB_ENV': flow(PRT, '- run: echo "SHA=' + HEAD + '" >> $GITHUB_ENV\n' + get('${{ env.SHA }}') + MAKE),
    'or something else': flow(PRT, get('${{ env.SHA || github.sha }}') + MAKE, { top: env(HEAD) }),
    'git': flow(PRT, '- run: |\n    git fetch origin "$SHA"\n    git checkout FETCH_HEAD\n    make\n  env:\n    SHA: ' + HEAD),
    'the repo': flow(PRT, '- uses: actions/checkout@' + SHA + '\n  with:\n    repository: ${{ env.R }}\n' + MAKE, { top: 'env:\n  R: ${{ github.event.pull_request.head.repo.full_name }}\n' }),
  };
  for (const [name, text] of Object.entries(yes)) { const f = first(text, 'pull-request-code'); assert.equal(f?.severity, 'high', name); assert.match(f!.title, /comes in with your secrets near/, name); }
  const no: Record<string, string> = {
    'the base': flow(PRT, get('${{ env.SHA }}') + MAKE, { top: env('${{ github.event.pull_request.base.sha }}') }),
    'your own commit': flow(PRT, '- id: m\n  run: echo "sha=$(git rev-parse HEAD)" >> $GITHUB_OUTPUT\n' + get('${{ steps.m.outputs.sha }}') + MAKE),
    'a fixed one from a matrix': flow(PRT, get('${{ matrix.b }}') + MAKE, { job: '    strategy:\n      matrix:\n        b: [main, next]\n' }),
    'the name is given later': flow(PRT, get('${{ github.sha }}') + '- run: echo "SHA=' + HEAD + '" >> $GITHUB_ENV\n' + MAKE),
    'the step has its own': flow(PRT, '- run: git checkout "$SHA" && make\n  env:\n    SHA: v1', { top: env(HEAD) }),
    'another event': flow('pull_request', get('${{ env.SHA }}') + MAKE, { top: env(HEAD) }),
    'not for strangers': flow(PRT, get('${{ env.SHA }}') + MAKE, { top: env(HEAD), job: '    if: github.event.pull_request.head.repo.full_name == github.repository\n' }),
  };
  for (const [name, text] of Object.entries(no)) assert.equal(first(text, 'pull-request-code')?.title, undefined, name);
});

test('a ref that cannot be followed is unsure, not passed', () => {
  const act = '- id: m\n  uses: acme/get-sha@' + SHA + '\n';
  for (const [name, text] of Object.entries({
    'an action': flow('issue_comment', act + get('${{ steps.m.outputs.sha }}') + MAKE),
    'a program': flow(PRT, '- id: m\n  run: node find.js >> $GITHUB_OUTPUT\n' + get('${{ steps.m.outputs.sha }}') + MAKE),
    'another workflow file': flow(PRT, get('${{ needs.meta.outputs.sha }}') + MAKE, { job: '    needs: meta\n', before: '  meta:\n    uses: ./.github/workflows/x.yml\n' }),
    'an env that is set nowhere': flow(PRT, get('${{ env.SHA }}') + MAKE),
    'git': flow(PRT, act + '- run: git fetch origin ${{ steps.m.outputs.sha }} && make'),
  })) { const f = first(text, 'pull-request-code'); assert.equal(f?.severity, 'medium', name); assert.match(f!.title, /cannot tell whose code/, name); }
  assert.equal(sev(flow(PRT, act + get('${{ steps.m.outputs.sha }}')), 'pull-request-code'), 'low');
});

test('what actions/checkout refuses, and what it cannot see', () => {
  const at = (ref: string, v: string, more: More = {}): Finding => first(flow(PRT, get(ref, v) + MAKE, more), 'pull-request-code')!;
  const own = at(HEAD, 'v4');
  assert.equal(own.severity, 'medium');
  assert.match(own.why, /Do not count on that alone/);
  assert.match(at(HEAD, SHA + ' # v4.4.0').why, /If the comment behind the commit is right/);
  assert.equal(at(HEAD, SHA + ' # v4.3.1').severity, 'high');
  assert.equal(at('${{ env.S }}', 'v4', { top: 'env:\n  S: ' + HEAD + '\n' }).severity, 'medium');
  // A commit that a command asked for can be newer than the one in the event.
  assert.equal(sev(flow(PRT, '- id: m\n  run: echo "s=$(gh pr view 1 --json headRefOid -q .headRefOid)" >> $GITHUB_OUTPUT\n' + get('${{ steps.m.outputs.s }}', 'v4') + MAKE), 'pull-request-code'), 'high');
});

test('a value from other people is followed into a script', () => {
  const T = '\n  env:\n    T: ${{ github.event.issue.title }}\n', out = (run: string): string => '- id: t\n  run: ' + run + T + '- run: echo ${{ steps.t.outputs.title }}';
  const js = (code: string): string => '- id: t\n  uses: actions/github-script@' + SHA + '\n  with:\n    script: |\n' + indent(code, 6) + '\n- run: echo ${{ steps.t.outputs.title }}';
  for (const steps of [
    out('echo "title=$T" >> "$GITHUB_OUTPUT"'), out('echo "title=$(echo "$T" | head -n 1)" >> $GITHUB_OUTPUT'), out('X="a $T"; echo "title=$X" >> $GITHUB_OUTPUT'),
    out('echo "::set-output name=title::$T"'), out('echo title=$(jq -r .issue.title "$GITHUB_EVENT_PATH") >> $GITHUB_OUTPUT'),
    js("core.setOutput('title', context.payload.issue.title)"), js("const t = context.payload.issue?.title.trim()\ncore.setOutput('title', t)"),
  ]) {
    const text = flow('issues', steps), f = first(text, 'untrusted-text');
    assert.equal(f?.severity, 'high', steps);
    assert.match(f!.title, /steps\.t\.outputs\.title/);
    const after = press(text, f!);
    assert.deepEqual(of(check(after), 'untrusted-text'), []);
    if (!steps.includes('::set-output')) assert.equal(lintText(after), '');
  }
  const maybe = first(flow('issues', out('echo "title=$(echo "$T" | sed s/a/b/)" >> $GITHUB_OUTPUT')), 'untrusted-text')!;
  assert.deepEqual([maybe.severity, /may put text/.test(maybe.title)], ['medium', true]);
  for (const run of ['echo "title=ok" >> $GITHUB_OUTPUT', "echo 'title=$T' >> $GITHUB_OUTPUT", 'echo "title=$(echo "$T" | tr -cd 0-9)" >> $GITHUB_OUTPUT', 'echo "other=$T" >> $GITHUB_OUTPUT; echo "title=1" >> $GITHUB_OUTPUT', 'echo "title=$(echo "$T" | wc -c)" >> $GITHUB_OUTPUT']) {
    assert.equal(sev(flow('issues', out(run)), 'untrusted-text'), 'none', run);
  }
  assert.equal(sev(flow('issues', js("core.setOutput('title', context.payload.issue.number)")), 'untrusted-text'), 'none');
  assert.equal(sev(flow('issues', js("core.setOutput('title', context.payload.issue.title.length)")), 'untrusted-text'), 'none');
  // Over two jobs.
  assert.equal(sev(flow('issues', '- run: echo "${{ needs.meta.outputs.sha }}"', { job: '    needs: meta\n', before: meta('${{ github.event.issue.body }}', '- run: echo') }), 'untrusted-text'), 'high');
});

test('a value that nobody can follow into a script is said under the result', () => {
  const act = '- id: t\n  uses: acme/title@' + SHA + '\n- run: echo ${{ steps.t.outputs.title }}', r = check(flow('issues', act));
  assert.deepEqual(of(r, 'untrusted-text'), []);
  assert.ok(r.unsure.some((x) => /^Line 11 puts .*steps\.t\.outputs\.title.*cannot tell/.test(x)), r.unsure.join());
  assert.ok(!check(flow('push', act)).unsure.some((x) => /steps\.t/.test(x)));
});

test('files of the run that started this one', () => {
  const down = (path = ''): string => '- uses: actions/download-artifact@' + SHA + '\n  with:\n    run-id: ${{ github.event.workflow_run.id }}\n    github-token: ${{ github.token }}\n' + (path ? '    path: ' + path + '\n' : '');
  const KEY = '\n  env:\n    NPM_TOKEN: ${{ secrets.NPM_TOKEN }}', own = '- uses: actions/checkout@' + SHA + '\n';
  const into = (run: string, rule: RuleId = 'run-file', before = down()): string => sev(flow(RUN, before + '- run: ' + run), rule);
  assert.equal(into('cat pr-number.txt >> $GITHUB_ENV'), 'high');
  assert.equal(into('echo "N=$(cat pr.txt)" >> "$GITHUB_ENV"'), 'high');
  assert.equal(into('cat dir.txt >> $GITHUB_PATH'), 'high');
  assert.equal(into('gh run download "$ID" && cat n.txt >> $GITHUB_ENV\n  env:\n    ID: ${{ github.event.workflow_run.id }}', 'run-file', ''), 'high');
  for (const run of ['echo "N=$(cat pr.txt | tr -cd 0-9)" >> $GITHUB_ENV', 'echo "N=1" >> $GITHUB_ENV', 'cat pr.txt']) assert.equal(into(run), 'none', run);
  assert.equal(into('cat pr.txt >> $GITHUB_ENV', 'run-file', '- uses: actions/download-artifact@' + SHA + '\n'), 'none');
  assert.equal(sev(flow(RUN, down() + '- id: n\n  run: echo "n=$(cat pr.txt)" >> $GITHUB_OUTPUT\n- run: gh pr view ${{ steps.n.outputs.n }}'), 'untrusted-text'), 'high');

  const run = (steps: string, more: More = {}): string => sev(flow(RUN, steps, more), 'pull-request-code');
  assert.equal(run(down() + '- run: unzip -o dist.zip && ./dist/publish.sh' + KEY), 'high');
  assert.equal(run(own + down('dist') + '- run: node dist/index.js' + KEY), 'high');
  assert.equal(run(own + down('${{ runner.temp }}/x') + '- run: bash "$RUNNER_TEMP/x/go.sh"' + KEY), 'high');
  assert.equal(run(down() + '- run: npm ci' + KEY), 'high');
  assert.equal(run(own + down() + '- run: node scripts/comment.js' + KEY), 'medium');
  assert.equal(run(down() + '- run: ./x.sh'), 'medium');
  for (const get of ['pip install dist/*.whl', 'python -m pip install --no-deps dist/a.tar.gz', 'npm install -g ./dist/a.tgz', 'uv pip install ./dist/a.whl']) assert.equal(run(own + down('dist') + '- run: ' + get + KEY), 'high', get);
  for (const get of ['pip install -r requirements.txt', 'npm install -g @acme/tool', 'pip install https://example.com/a.whl', 'pip install ./tools/x']) assert.equal(run(own + down('dist') + '- run: ' + get + KEY), 'none', get);
  for (const [name, steps, more] of [
    ['its own folder', own + down('${{ runner.temp }}/x') + '- run: node scripts/comment.js "$RUNNER_TEMP/x/a.json"' + KEY],
    ['a script from the file itself', own + down('x') + "- run: python3 - x/a.json <<'EOF'\n    print(1)\n    EOF".replace('- run: ', '- run: |\n    ') + KEY],
    ['a checkout cleans the folder', down() + own + '- run: node scripts/comment.js' + KEY],
    ['only after a push', down() + '- run: ./x.sh' + KEY, { job: "    if: github.event.workflow_run.event == 'push'\n" }],
    ['a tool', down() + '- run: npm install -g tool && tool x.txt' + KEY],
  ] as [string, string, More?][]) assert.equal(run(steps, more), 'none', name);
});

test('text of the event goes into $GITHUB_ENV without env', () => {
  const js = (code: string): string => flow('issues', '- uses: actions/github-script@' + SHA + '\n  with:\n    script: ' + code);
  assert.equal(sev(js("core.exportVariable('B', context.payload.issue.body)"), 'run-file'), 'high');
  assert.equal(sev(js("core.exportVariable('B', context.payload.issue.number)"), 'run-file'), 'none');
  assert.equal(sev(flow('issues', '- run: jq -r .issue.body "$GITHUB_EVENT_PATH" >> "$GITHUB_ENV"'), 'run-file'), 'high');
  assert.equal(sev(flow('issues', '- run: jq -r .issue.number "$GITHUB_EVENT_PATH" >> "$GITHUB_ENV"'), 'run-file'), 'none');
});

test('text that a program reads as code once more', () => {
  const run = (cmd: string, on = 'issues'): string => sev(flow(on, '- run: ' + cmd + '\n  env:\n    B: ${{ github.event.issue.body }}\n    N: ${{ github.event.issue.number }}'), 'untrusted-text');
  for (const cmd of ['eval "$B"', 'bash -c "echo ${B}"', 'sudo sh -c "x $B"', 'X="a $B"; eval "$X"', 'echo "$B" | bash', 'bash <<< "$B"', 'ssh me@host "run $B"', 'python3 -c "print(\'$B\')"', 'node -e "f(\'$B\')"']) assert.equal(run(cmd), 'high', cmd);
  for (const cmd of ['echo "$B"', 'bash -c \'echo "$1"\' _ "$B"', 'bash x.sh "$B"', 'eval "$N"', "eval 'echo $B'", 'echo "$B" | cat', 'bash -c "echo ${B@Q}"']) assert.equal(run(cmd), 'none', cmd);
  assert.equal(sev(flow('issues', '- shell: pwsh\n  run: Invoke-Expression $env:B\n  env:\n    B: ${{ github.event.issue.body }}'), 'untrusted-text'), 'high');

  const action = (uses: string, key: string, value = 'deploy ${{ github.event.comment.body }}'): Finding | undefined => first(flow('issue_comment', '- uses: ' + uses + '@' + SHA + '\n  with:\n    ' + key + ': ' + value), 'untrusted-text');
  assert.equal(action('appleboy/ssh-action', 'script')?.severity, 'high');
  const other = action('acme/x', 'command')!;
  assert.deepEqual([other.severity, /cannot see what the action does/.test(other.why)], ['medium', true]);
  assert.equal(action('acme/x', 'body'), undefined);
  assert.equal(action('appleboy/ssh-action', 'script', 'deploy ${{ github.event.issue.number }}'), undefined);
});

test('the advice fits the shell', () => {
  const how = (os: string, shell: string, on = 'pull_request_target'): string => first(flow(on, '- run: |\n    cat <<EOF\n    ${{ github.event.pull_request.title }}\n    EOF' + (shell ? '\n  shell: ' + shell : ''), { os }), 'untrusted-text')!.how!;
  assert.match(how('windows-latest', ''), /\$env:TEXT/);
  assert.match(how('ubuntu-latest', 'pwsh'), /\$env:TEXT/);
  assert.match(how('ubuntu-latest', 'python'), /os\.environ\["TEXT"\]/);
  assert.match(how('windows-latest', 'cmd'), /shell: pwsh/);
  assert.match(how('ubuntu-latest', ''), /"\$TEXT"/);
  assert.match(how('windows-latest', 'bash'), /"\$TEXT"/);
  assert.match(how('${{ matrix.os }}', '').replace('\n', ''), /"\$TEXT".*\$env:TEXT/);
  const js = first(flow(PRT, '- uses: actions/github-script@' + SHA + '\n  with:\n    script: |\n      const t = `a ${{ github.event.pull_request.title }}`'), 'untrusted-text')!;
  assert.match(js.how!, /process\.env\.TEXT/);
});

test('tests that run after the publishing, and tests that cannot fail', () => {
  const job = (id: string, steps: string, more = ''): string => '  ' + id + ':\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n' + more + '    steps:\n' + indent(steps, 6) + '\n';
  const file = (...jobs: string[]): string => 'on: push\npermissions: {}\nconcurrency: x\njobs:\n' + jobs.join('');
  const PUB = '- run: npm publish', order = (text: string): Finding[] => of(check(text), 'publish-order');
  const smoke = job('smoke', '- run: npm run test:smoke', '    needs: publish\n'), r = check(file(job('publish', PUB), smoke));
  assert.deepEqual(of(r, 'publish-order'), []);
  assert.ok(r.unsure.some((x) => /only after npm publish/.test(x)));
  const both = order(file(job('test', '- run: npm test'), job('publish', PUB), smoke))[0]!;
  assert.match(both.why, /in job test, /);
  assert.doesNotMatch(both.why, /smoke/);
  assert.deepEqual(both.fix?.edits.map((e) => e.text.includes('smoke')), [false]);
  assert.deepEqual(order(file(job('test', '- run: npm test'), job('publish', PUB, '    needs: test\n'), smoke)), []);

  const two = (run: string, testMore = '', pubMore = ''): Finding[] => order(file(job('test', '- run: ' + run, testMore), job('publish', PUB, '    needs: test\n' + pubMore)));
  for (const run of ['npm test || true', "'npm test || :'", 'npm test || echo "failed"', '|\n    set +e\n    npm test\n    echo done']) {
    const f = two(run);
    assert.deepEqual(f.map((x) => x.severity), ['high'], run);
    assert.match(f[0]!.why, /always passes/);
  }
  for (const run of ['npm test', 'npm test || exit 1', 'npm test || { echo "failed"; exit 1; }', '|\n    npm ci || true\n    npm test', '|\n    npm run test:slow || true\n    npm test', '|\n    set +e\n    npm test\n    code=$?\n    echo done\n    exit $code', '|\n    set +e\n    npm ci\n    set -e\n    npm test\n    echo done']) assert.deepEqual(two(run), [], run);
  // Only shell: bash looks at every program of a line with |.
  for (const run of ['npm test | tee log.txt', '|\n    go test ./... 2>&1 | tee log.txt | cat\n    echo done', 'npm test | tee log.txt\n  shell: sh']) {
    const f = two(run);
    assert.deepEqual(f.map((x) => x.severity), ['high'], run);
    assert.match(f[0]!.why + f[0]!.how, /only at the last program[^]*shell: bash/);
  }
  for (const run of ['npm test | tee log.txt\n  shell: bash', '|\n    set -o pipefail\n    npm test | tee log.txt', '|\n    npm test | tee log.txt\n    exit ${PIPESTATUS[0]}', '|\n    npm test | tee log.txt\n    ! grep -q FAIL log.txt', 'npm test | my-report --fail', 'npm test > log.txt'])
    assert.deepEqual(two(run), [], run);
  const whole = two('npm test', '    continue-on-error: true\n')[0]!;
  assert.deepEqual([whole.severity, /may also run/.test(whole.title), !!whole.fix], ['medium', true, true]);
  assert.deepEqual(two('npm test || true', '    continue-on-error: true\n', '    if: always()\n').map((x) => x.severity), ['high', 'high']);
});

test('all secrets for a workflow in another repo', () => {
  const call = (uses: string, secrets: string): string => 'on: push\npermissions: {}\njobs:\n  a:\n    uses: ' + uses + '\n    secrets: ' + secrets + '\n';
  assert.match(first(call('acme/ci/.github/workflows/x.yml@' + SHA, 'inherit'), 'permissions')!.title, /All your secrets go to a workflow of acme\/ci/);
  assert.equal(first(call('acme/ci/.github/workflows/x.yml@' + SHA, '{ T: "${{ secrets.T }}" }'), 'permissions'), undefined);
  assert.equal(first(call('./.github/workflows/x.yml', 'inherit'), 'permissions'), undefined);
});

test('the default block of pull_request_target is never a comfort', () => {
  const has = (text: string): boolean => check(text).notes.some((n) => /pull_request_target/.test(n));
  assert.equal(has(flow(PRT, '- run: echo')), false);
  assert.equal(has(flow(PRT, get(HEAD) + MAKE)), true);
});

test('long ways stay fast', () => {
  const steps = (n: number, make: (i: number) => string): string => Array.from({ length: n }, (_, i) => make(i)).join('\n');
  for (const [name, text] of Object.entries({
    'step after step': flow('issues', steps(2500, (i) => '- id: s' + i + '\n  run: echo "x=${{ steps.s' + (i - 1) + '.outputs.x }}" >> $GITHUB_OUTPUT')),
    'one name again and again': flow('issues', steps(2500, () => '- run: echo "A=$A" >> $GITHUB_ENV; eval "$A $B"; echo ${{ env.A }}')),
    'names in names': flow('issues', '- run: ' + steps(4000, (i) => 'A' + i + '="$A' + (i + 1) + ' $A' + (i + 2) + '"; eval "$A' + i + '";').replace(/\n/g, ' ')),
    'commands in commands': flow('issues', '- run: ' + 'echo "a=$(cat $(cat $(cat x)))" >> $GITHUB_ENV; '.repeat(4000)),
  })) { const t = performance.now(); check(text); const ms = performance.now() - t; assert.ok(ms < 2500, name + ' took ' + Math.round(ms) + ' ms'); }
});
