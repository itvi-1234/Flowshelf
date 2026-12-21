// For each check: a file with the problem, the same after Fix, and files that must not be reported.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '../harness.ts';
import { ROOT } from '../core/guide-files.ts';
import { RULES } from '../../src/check/rules.ts';
import type { RuleId } from '../../src/check/rules.ts';
import { check, fixAll, lintText, of, press, SHA, Y } from './helper.ts';

const PIN = 'actions/checkout@' + SHA + ' # v5';
// A job with these steps, and nothing else to report.
function flow(steps: string, o: { on?: string; top?: string; job?: string; before?: string } = {}): string {
  return 'name: T\non: ' + (o.on ?? 'push') + '\npermissions:\n  contents: read\n' + (o.top ?? '') + 'jobs:\n' + (o.before ?? '') + '  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n' + (o.job ?? '') +
    '    steps:\n' + steps.split('\n').map((l) => (l ? '      ' + l : l)).join('\n') + '\n';
}
const tested = '  t:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: npm test\n';

// fixed: every finding of the rule goes away with Fix, and actionlint takes the result.
interface Case { rule: RuleId; bad: [string, string, boolean][]; fine: [string, string][] }
const CASES: Case[] = [
  {
    rule: 'pin',
    bad: [
      ['a tag', flow('- uses: actions/checkout@v5'), true],
      ['with a comment, quotes and a folder', flow("- uses: 'acme/tools/lint@v1.2' # keep me\n- uses: \"acme/x@main\"\n- {uses: acme/y@v3}\n- uses: acme/z@v1   "), true],
      ['a reusable workflow', 'on: push\npermissions: {}\njobs:\n  a:\n    uses: acme/ci/.github/workflows/x.yml@v2\n', true],
      ['a docker tag', flow('- uses: docker://alpine:3'), false],
      ['a short commit', flow('- uses: acme/x@0123456'), true],
    ],
    fine: [['pinned', flow('- uses: ' + PIN)], ['local, docker digest', flow('- uses: ./tools/x\n- uses: docker://alpine@sha256:' + 'a'.repeat(64) + '\n- run: \'echo "uses: a/b@v1"\'')], ['same repo workflow', 'on: push\npermissions: {}\njobs:\n  a:\n    uses: $/.github/workflows/x.yml\n']],
  },
  {
    rule: 'permissions',
    bad: [
      ['none', 'on: push\n\n# The work\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n', true],
      ['write-all', 'on: push\npermissions: write-all # for now\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n', true],
      ['write-all in a job', 'on: push\njobs:\n  a:\n    permissions: write-all\n    runs-on: ubuntu-latest\n    steps:\n      - run: git push\n', true],
    ],
    fine: [['on every job', 'on: push\njobs:\n  a:\n    permissions:\n      contents: read\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n'], ['empty', 'on: push\npermissions: {}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo permissions write-all\n'],
      ['only called by others', 'on: workflow_call\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n']],
  },
  {
    rule: 'untrusted-text',
    bad: [
      ['in quotes', flow('- run: echo "${{ github.event.issue.title }}"', { on: 'issues' }), true],
      ['many kinds of quotes', flow("- name: x\n  env:\n    A: b\n  run: |\n    # it's ok\n    echo '${{ github.head_ref }}' \"a ${{ github.event.pull_request.body }}\"\n    X=${{ github.event['pull_request'].title }}", { on: 'pull_request_target' }), true],
      ['through env', flow('- env:\n    TITLE: ${{ github.event.issue.title }}\n  run: echo ${{ env.TITLE }}', { on: 'issues' }), true],
      ['github-script', flow("- uses: actions/github-script@" + SHA + "\n  with:\n    script: |\n      console.log('${{ github.event.comment.body }}')", { on: 'issue_comment' }), true],
      ['whole event', flow('- run: echo ${{ toJSON(github.event) }}', { on: 'issues' }), true],
      ['a list of commits', flow('- run: echo "${{ join(github.event.commits.*.message, \' \') }}"'), true],
      ['too tricky', flow('- run: |\n    cat <<EOF\n    ${{ github.event.issue.title }}\n    EOF', { on: 'issues' }), false],
      ['a matrix runner', flow('- run: echo "${{ github.head_ref }}"', { on: 'pull_request' }).replace('ubuntu-latest', '${{ matrix.os }}').replace('    steps:', '    strategy:\n      matrix:\n        os: [ubuntu-latest, windows-latest]\n    steps:'), false],
    ],
    fine: [
      ['safe parts', flow('- run: echo "${{ github.event.issue.number }} ${{ github.sha }} ${{ github.event.pull_request.head.sha }}"', { on: 'issues' })],
      ['through env the right way', flow('- env:\n    T: ${{ github.event.issue.title }}\n  run: echo "$T"', { on: 'issues' })],
      ['only a yes or no', flow("- run: echo ${{ contains(github.event.issue.title, 'x') }} ${{ github.head_ref == 'x' }} ${{ github.head_ref && 'yes' || 'no' }}", { on: 'issues' })],
      ['in if and with', flow("- if: github.event.issue.title == 'x'\n  uses: actions/cache@" + SHA + '\n  with:\n    path: a\n    key: ${{ github.head_ref }}', { on: 'issues' })],
    ],
  },
  {
    rule: 'run-file',
    bad: [
      ['env', flow('- env:\n    BODY: ${{ github.event.comment.body }}\n  run: echo "BODY=${BODY}" >> $GITHUB_ENV', { on: 'issue_comment' }), false],
      ['a group, and env of the job', flow('- run: |\n    {\n      echo "a=1"\n      echo "title=$T"\n    } >> "$GITHUB_OUTPUT"', { on: 'issues', job: '    env:\n      T: ${{ github.event.issue.title }}\n' }), false],
      ['tee', flow('- env:\n    B: ${{ github.event.issue.body }}\n  run: echo "B=$B" | tee -a "$GITHUB_ENV"', { on: 'issues' }), false],
      ['printf', flow("- env:\n    B: ${{ github.event.issue.body }}\n  run: printf 'B=%s\\n' \"$B\" >> ${GITHUB_ENV}", { on: 'issues' }), false],
      ['a closing word that is always the same', flow('- env:\n    B: ${{ github.event.issue.body }}\n  run: |\n    echo "B<<EOF" >> $GITHUB_ENV\n    echo "$B" >> $GITHUB_ENV\n    echo "EOF" >> $GITHUB_ENV', { on: 'issues' }), false],
      ['cat', flow('- env:\n    B: ${{ github.event.issue.body }}\n  run: |\n    cat <<END >> $GITHUB_ENV\n    B=$B\n    END', { on: 'issues' }), false],
      ['a folder', flow('- env:\n    B: ${{ github.head_ref }}\n  run: echo "$B/bin" >> $GITHUB_PATH', { on: 'pull_request_target' }), false],
      ['PowerShell', flow('- shell: pwsh\n  env:\n    B: ${{ github.event.issue.body }}\n  run: |\n    "B=$env:B" >> $env:GITHUB_ENV', { on: 'issues' }), false],
    ],
    fine: [
      ['a random closing word', flow('- env:\n    B: ${{ github.event.issue.body }}\n  run: |\n    D=$(uuidgen)\n    {\n      echo "B<<$D"\n      echo "$B"\n      echo "$D"\n    } >> "$GITHUB_ENV"\n    echo "C<<EOF-$(uuidgen)" >> $GITHUB_ENV\n    echo "$B" >> $GITHUB_ENV', { on: 'issues' })],
      ['without new lines', flow('- env:\n    B: ${{ github.event.issue.body }}\n  run: |\n    echo "B=$(echo "$B" | tr -d \'\\n\')" >> $GITHUB_ENV\n    echo B=$(echo $B | tr -d \'\\n\') >> $GITHUB_ENV\n    echo "B=`echo $B | wc -c`" >> $GITHUB_ENV', { on: 'issues' })],
      ['changed first', flow('- env:\n    B: ${{ github.event.issue.body }}\n  run: |\n    B=$(echo "$B" | head -n 1)\n    echo "B=$B" >> $GITHUB_ENV', { on: 'issues' })],
      ['looked at first', flow('- env:\n    B: ${{ github.event.comment.body }}\n  run: |\n    [[ "$B" =~ ^[0-9]+$ ]] || exit 1\n    echo "B=$B" >> $GITHUB_ENV', { on: 'issue_comment' })],
      ['a branch name has one line', flow('- env:\n    B: ${{ github.head_ref }}\n  run: echo "B=$B" >> $GITHUB_ENV', { on: 'pull_request_target' })],
      ['other files, the log and other text', flow('- env:\n    B: ${{ github.event.issue.body }}\n    N: ${{ github.event.issue.number }}\n  run: |\n    echo "$B" >> $GITHUB_STEP_SUMMARY\n    echo "$B"\n    echo "$B" > body.txt\n    echo "N=$N" >> $GITHUB_ENV\n    echo \'B=$B\' >> $GITHUB_ENV\n    echo "B=\\$B" >> $GITHUB_ENV\n    echo "L=${#B}" >> $GITHUB_ENV', { on: 'issues' })],
    ],
  },
  {
    rule: 'typed-secret',
    bad: [
      ['a token in env', flow('- run: echo', { top: 'env:\n  NPM_TOKEN: npm_abcdefghijklmnopqrstuvwxyz0123456789\n' }), false],
      ['a token in a script', flow('- run: |\n    curl -H "Authorization: Bearer ghp_aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3z" https://api.github.com'), false],
      ['a password in with', flow('- uses: docker/login-action@' + SHA + '\n  with:\n    username: ann\n    password: hunter2hunter2'), false],
      ['a password in a script', flow('- run: |\n    export API_KEY="q8Zr4Lm2Vx9T"\n    tool --token=5f0c2a9e-7b1d-4c3a-9e2f-1a2b3c4d5e6f'), false],
      ['in an address', flow('- run: git clone https://ann:q8Zr4Lm2Vx9T@git.acme.test/x.git'), false],
      ['after a flag', flow('- run: |\n    twine upload -u __token__ -p MyPassw0rd123 dist/*\n    tool --password "q8Zr4Lm2Vx9T"\n    curl -u ann:q8Zr4Lm2Vx9U https://acme.test\n    npm config set //r.acme.test/:_authToken q8Zr4Lm2Vx9V'), false],
      ['a private key', flow('- run: |\n    cat > key <<EOF\n    -----BEGIN OPENSSH PRIVATE KEY-----\n    b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gt\n    EOF'), false],
    ],
    fine: [
      ['expressions and names', flow('- run: tool --token=$TOKEN --password="${PW1234567}" --api-key=${{ secrets.K }}\n  env:\n    TOKEN: ${{ secrets.T1 }}\n    NPM_TOKEN_NAME: my-token-2024\n    TOKEN_URL: https://acme.test/token1\n    SECRET: arn1:$X')],
      ['flags that take something else', flow('- run: |\n    mkdir -p build2024/out1\n    docker run -p "a8080:8080x1" x\n    docker build --secret id=npm1,src=x1 .\n    pip install -p a1b2c3d4e5\n    twine upload -p "$PASS1234" x\n    tool --password-stdin abc12345678')],
      ['texts to fill in', flow('- run: echo\n  env:\n    NPM_TOKEN: npm_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n    AWS_ACCESS_KEY_ID: AKIAIOSFODNN7EXAMPLE\n    API_KEY: your-api-key-1\n    PASSWORD: changeme123\n    GH_TOKEN: <token-1234>')],
      ['hashes and commits', flow('- uses: acme/x@' + SHA + '\n  with:\n    token: ' + 'a1'.repeat(32) + '\n    secret: ' + SHA + '\n    key: sha256-9f86d081884c7d659a2feaa0c55ad015')],
      ['a database of the job', flow('- run: echo\n  env:\n    DB_PASSWORD: s3cretpw99\n    DATABASE_URL: postgres://app:s3cretpw99@db/app\n    MYSQL_PASSWORD: test1234', { job: '    services:\n      db:\n        image: postgres:17\n        env:\n          POSTGRES_PASSWORD: s3cretpw99\n' })],
      ['short, plain and public values', flow('- uses: acme/x@' + SHA + "\n  with:\n    token: 'true'\n    password: ''\n    api-key: github-actions\n- run: echo \"-----BEGIN PRIVATE KEY-----\" && echo $K\n  env:\n    NEXT_PUBLIC_API_KEY: pk1234567890")],
    ],
  },
  {
    rule: 'download',
    bad: [
      ['curl', flow('- run: curl -sSL https://example.com/install.sh | bash'), false],
      ['sudo, options and one more step', flow('- run: |\n    wget -qO- https://acme.test/i.sh \\\n      | sed s/a/b/ | sudo -E bash -s -- --yes'), false],
      ['the other ways', flow('- run: bash <(curl -s https://acme.test/x)\n- run: sh -c "$(curl -fsSL https://acme.test/x)"'), false],
    ],
    fine: [
      ['checked first', flow('- run: |\n    curl -sSLo i.sh https://acme.test/i.sh\n    echo "$SUM  i.sh" | sha256sum -c && bash i.sh')],
      ['not a shell, only words, one commit', flow('- run: |\n    curl -s https://acme.test/x.tgz | tar xz\n    curl -s https://acme.test/x | jq .\n    echo "curl https://acme.test | bash"\n    # curl https://acme.test | bash\n    curl -s https://raw.githubusercontent.com/a/b/' + SHA + '/i.sh | bash\n    curl -s https://acme.test || bash x.sh')],
    ],
  },
  {
    rule: 'hidden-signs',
    bad: [['one', flow('- run: echo "ok \u202e hs | live"'), true], ['many', flow('- run: echo a \u2066b\u2069 # \u202ax'), true]],
    fine: [['other languages', flow('- name: \u0628\u0646\u0627\u0621 \u05d1\u05e0\u05d9\u05d4 \ud83d\ude80\n  run: echo "\\u202e"')]],
  },
  {
    rule: 'old-command',
    bad: [
      ['set-output', flow('- run: echo "::set-output name=x::1"'), false],
      ['the others', flow("- run: |\n    echo ::save-state name=a::b\n    echo '::set-env name=A::b'\n    echo \"::add-path::/x\"\n    printf '::set-output name=y::%s\\n' 1"), false],
    ],
    fine: [['only words, other commands and the new way', flow('- run: |\n    echo "Do not use ::set-output name=x::1"\n    grep -r "::set-output name=" .\n    echo "::notice title=x::set-output"\n    # echo "::set-output name=x::1"\n    echo "x=1" >> "$GITHUB_OUTPUT"\n    echo "::set-output name=x::1" > notes.txt')]],
  },
  {
    rule: 'old-runner',
    bad: [
      ['ubuntu', flow('- run: echo').replace('ubuntu-latest', 'ubuntu-20.04'), true],
      ['a list, other letters', flow('- run: echo').replace('ubuntu-latest', '[Windows-2019]'), true],
      ['macOS', flow('- run: echo').replace('ubuntu-latest', 'macos-13'), false],
      ['in a matrix', flow('- run: echo').replace('ubuntu-latest', '${{ matrix.os }}').replace('    steps:', '    strategy:\n      matrix:\n        os: [ubuntu-18.04, windows-latest]\n        include:\n          - os: windows-2016\n    steps:'), true],
      ['the new one is there too', flow('- run: echo').replace('ubuntu-latest', '${{ matrix.os }}').replace('    steps:', '    strategy:\n      matrix:\n        os: [ubuntu-20.04, ubuntu-24.04]\n    steps:'), false],
    ],
    fine: [
      ['labels of today', 'on: push\npermissions: {}\njobs:\n' + ['ubuntu-22.04', 'ubuntu-26.04', 'ubuntu-24.04-arm', 'windows-2022', 'windows-latest', 'macos-15', 'macos-15-intel', 'macos-26'].map((l, i) => '  j' + i + ':\n    runs-on: ' + l + '\n    timeout-minutes: 5\n    steps:\n      - run: echo ubuntu-20.04\n').join('')],
      ['a runner of your own', flow('- run: echo').replace('ubuntu-latest', '[self-hosted, ubuntu-20.04]')],
      ['a group', flow('- run: echo').replace('ubuntu-latest', '\n      group: big\n      labels: ubuntu-20.04')],
      ['another list of the matrix', flow('- run: echo', { job: '    strategy:\n      matrix:\n        image: [ubuntu-20.04]\n' })],
    ],
  },
  {
    rule: 'pull-request-code',
    bad: [
      ['checkout', flow('- uses: actions/checkout@v4\n  with:\n    ref: ${{ github.event.pull_request.head.sha }}\n- run: npm test', { on: 'pull_request_target' }), false],
      ['after another run', flow('- uses: actions/checkout@v4\n  with:\n    ref: ${{ github.event.workflow_run.head_sha }}\n- run: make', { on: '\n  workflow_run:\n    workflows: [x]\n    types: [completed]' }), false],
      ['with gh', flow('- run: gh pr checkout "$N" && npm ci', { on: 'pull_request_target' }), false],
    ],
    fine: [
      ['pull_request', flow('- uses: actions/checkout@v4\n  with:\n    ref: ${{ github.event.pull_request.head.sha }}\n- run: npm test', { on: 'pull_request' })],
      ['the base branch', flow('- uses: actions/checkout@v4\n- uses: actions/checkout@v4\n  with:\n    ref: ${{ github.event.pull_request.base.sha }}\n- run: echo ${{ github.event.pull_request.head.sha }}', { on: 'pull_request_target' })],
      ['same repo only', flow('- uses: actions/checkout@v4\n  with:\n    ref: ${{ github.head_ref }}\n- run: npm test', { on: 'pull_request_target', job: '    if: github.event.pull_request.head.repo.full_name == github.repository\n' })],
    ],
  },
  {
    rule: 'publish-order',
    bad: [
      ['beside', flow('- run: npm publish', { before: tested }), true],
      ['needs another job', flow('- run: npm publish', { before: tested + '  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n', job: '    needs: b\n' }), true],
      ['needs a list', flow('- uses: pypa/gh-action-pypi-publish@' + SHA, { before: tested.replace('npm test', 'pytest') + '  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n', job: '    needs:\n      - b # first\n' }), true],
      ['before, in one job', flow('- run: cargo publish\n- run: cargo test'), false],
      ['before, in one step', flow('- run: npm publish && npm test'), false],
      ['a test that may fail', flow('- run: npm test\n  continue-on-error: true\n- run: npm publish'), true],
      ['a test that may fail, in another job', flow('- run: npm publish', { before: tested.replace('npm test\n', 'npm test\n        continue-on-error: true\n'), job: '    needs: t\n' }), true],
      ['tests only on pull requests', flow('- run: twine upload dist/*', { before: tested.replace('    runs-on', "    if: github.event_name == 'pull_request'\n    runs-on") }), false],
    ],
    fine: [
      ['after, in one job', flow('- run: npm ci\n- run: npm run test:unit\n- run: npm publish')],
      ['after, over two jobs', flow('- run: npm publish', { before: tested + '  b:\n    needs: t\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n', job: '    needs: [b]\n' })],
      ['one that may fail, and one that may not', flow('- run: npm run test:slow\n  continue-on-error: true\n- run: npm test\n- run: npm publish')],
      ['another step may fail', flow('- run: npm run lint\n  continue-on-error: true\n- run: npm test\n  continue-on-error: false\n- run: npm publish')],
      ['it asks how the test ended', flow("- id: t\n  run: npm test\n  continue-on-error: true\n- if: steps.t.outcome == 'failure'\n  run: exit 1\n- run: npm publish")],
      ['only words', flow('- run: |\n    echo "npm publish"\n    # npm publish\n    npm publish --dry-run\n    npm run publish-docs', { before: tested })],
      ['maven runs the tests itself', flow('- run: ./mvnw -B deploy', { before: tested })],
      ['no tests in the file', flow('- run: npm publish')],
    ],
  },
  {
    rule: 'long-lived-token',
    bad: [
      ['npm', flow('- run: npm publish\n  env:\n    NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}'), false],
      ['PyPI', flow('- uses: pypa/gh-action-pypi-publish@' + SHA + '\n  with:\n    password: ${{ secrets.PYPI }}'), false],
      ['npm, for the whole file', flow('- run: npm test\n- run: npm publish', { top: 'env:\n  NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}\n', job: '    permissions:\n      id-token: write\n' }), false],
      ['npm, for the whole job', flow('- run: npm test\n- run: npm publish', { job: '    permissions:\n      id-token: write\n    env:\n      NPM_TOKEN: ${{ secrets.NPM_TOKEN }}\n' }), false],
      ['crates.io, on the job', flow('- run: cargo publish', { job: '    env:\n      CARGO_REGISTRY_TOKEN: ${{ secrets.X }}\n' }), false],
    ],
    fine: [
      ['GitHub Packages', flow("- uses: actions/setup-node@" + SHA + "\n  with:\n    registry-url: https://npm.pkg.github.com\n- run: npm publish\n  env:\n    NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}")],
      ['trusted publishing', flow('- run: npm publish\n- uses: pypa/gh-action-pypi-publish@' + SHA, { job: '    permissions:\n      id-token: write\n' })],
      ['another registry', flow('- run: twine upload --repository-url https://pkg.acme.test dist/*\n  env:\n    TWINE_PASSWORD: ${{ secrets.X }}')],
      ['Maven', flow('- run: mvn deploy\n  env:\n    MAVEN_PASSWORD: ${{ secrets.X }}')],
      ['a token made in the run', flow('- run: cargo publish\n  env:\n    CARGO_REGISTRY_TOKEN: ${{ steps.auth.outputs.token }}').replace('      - run', '      - id: auth\n        uses: rust-lang/crates-io-auth-action@' + SHA + '\n      - run')],
    ],
  },
  {
    rule: 'secret-in-command',
    bad: [
      ['in the script', flow('- run: npm publish --otp="${{ secrets.OTP }}" --token ${{secrets.T}}'), true],
      ['printed', flow('- run: echo "$T"\n  env:\n    T: ${{ secrets.T }}'), false],
      ['all of them', flow("- run: tool '${{ toJSON(secrets) }}'"), false],
    ],
    fine: [
      ['through a pipe', flow('- run: |\n    echo "$T" | docker login -u me --password-stdin\n    echo "//registry.npmjs.org/:_authToken=$T" > ~/.npmrc\n  env:\n    T: ${{ secrets.T }}')],
      ['only a check', flow("- run: echo ${{ secrets.T != '' }} $X\n  env:\n    X: 1")],
      ['in with', flow('- uses: acme/x@' + SHA + '\n  with:\n    token: ${{ secrets.T }}\n- run: echo secrets.T')],
    ],
  },
  {
    rule: 'secret-option',
    bad: [['a flag', flow('- run: docker login -u me -p "$T"\n  env:\n    T: ${{ secrets.T }}'), false], ['a flag with =', flow('- run: twine upload --password=$T dist/*\n  env:\n    T: ${{ secrets.T }}'), false],
      ['a setting of npm', flow('- run: npm config set //registry.npmjs.org/:_authToken $T\n  env:\n    T: ${{ secrets.T }}'), false], ['a login of cargo', flow('- run: cargo login "$T"\n  env:\n    T: ${{ secrets.T }}'), false]],
    fine: [['not a secret', flow('- run: docker run -p "$PORT" x\n  env:\n    PORT: 80')], ['from its input', flow('- run: docker login --password-stdin <<< "$T"\n  env:\n    T: ${{ secrets.T }}')], ['a name for npm to fill in', flow("- run: npm config set //registry.npmjs.org/:_authToken '${T}'\n  env:\n    T: ${{ secrets.T }}")]],
  },
  {
    rule: 'timeout',
    bad: [['none', flow('- run: echo').replace('    timeout-minutes: 5\n', ''), true], ['one step has one', flow('- run: echo\n- run: echo\n  timeout-minutes: 5').replace('    timeout-minutes: 5\n    steps', '    steps'), true]],
    fine: [['on the job', flow('- run: echo')], ['on every step', flow('- run: echo\n  timeout-minutes: 3').replace('    timeout-minutes: 5\n', '')], ['runs another workflow', 'on: push\npermissions: {}\njobs:\n  a:\n    uses: ./.github/workflows/x.yml\n']],
  },
  {
    rule: 'kept-token',
    bad: [['no with', flow('- uses: ' + PIN + '\n- run: npm ci'), true], ['another input', flow('- name: x\n  uses: ' + PIN + '\n  with:\n    fetch-depth: 0\n- uses: acme/x@' + SHA), true], ['true', flow('- uses: ' + PIN + '\n  with:\n    persist-credentials: true\n- run: make'), true]],
    fine: [['false', flow('- uses: ' + PIN + '\n  with:\n    persist-credentials: false\n- run: npm ci')], ['git needs it', flow('- uses: ' + PIN + '\n- run: npm ci\n- run: git push')], ['no other code', flow('- uses: ' + PIN + '\n- run: echo npm ci')]],
  },
  {
    rule: 'concurrency',
    bad: [['none', flow('- run: npm publish'), true]],
    fine: [['on the file', flow('- run: npm publish', { top: 'concurrency: x\n' })], ['on the job', flow('- run: npm publish', { job: '    concurrency: x\n' })], ['does not publish', flow('- run: npm publish --dry-run')]],
  },
];

for (const c of CASES) {
  test(c.rule + ': found, fixed, and look-alikes left alone', () => {
    for (const [name, text, fixed] of c.bad) {
      assert.ok(of(check(text), c.rule).length, 'not found: ' + name);
      assert.deepEqual(of(check(text), 'broken').map((f) => f.title), [], name);
      const after = fixAll(text, c.rule), left = of(check(after), c.rule);
      if (fixed) assert.deepEqual(left.map((f) => f.title), [], name + '\n' + after);
      else assert.ok(left.length && !left.some((f) => f.fix), name + ' has no Fix');
      assert.equal(lintText(after).split('\n').filter((l) => !/potentially untrusted|input "with"|invalid activity|no input/.test(l)).join('\n'), lintText(text).split('\n').filter((l) => !/potentially untrusted/.test(l) && !(fixed && /runner-label/.test(l))).join('\n'), name + '\n' + after);
      if (fixed) assert.equal(lintText(after), '', name + '\n' + after);
    }
    for (const [name, text] of c.fine) {
      assert.deepEqual(of(check(text), c.rule).map((f) => f.title), [], 'must not be reported: ' + name);
      assert.deepEqual(of(check(text), 'broken').map((f) => f.title + f.line), [], name);
    }
  });
}

test('text that goes into $GITHUB_ENV: Fix on the first problem does not call it solved', () => {
  const at = (file: string): string => flow('- run: |\n    echo "$BODY"\n    echo "BODY=${{ github.event.comment.body }}" >> $GITHUB_' + file, { on: 'issue_comment' });
  for (const [file, severity] of [['ENV', 'high'], ['OUTPUT', 'medium']] as const) {
    const text = at(file), first = of(check(text), 'untrusted-text')[0]!;
    assert.deepEqual(of(check(text), 'run-file'), []);
    assert.equal(first.fix!.safe, false);
    assert.match(first.fix!.note!, new RegExp('only the first half.*GITHUB_' + file));
    assert.match(first.how!, /uuidgen/);
    const next = check(press(text, first)), f = of(next, 'run-file')[0]!;
    assert.deepEqual(of(next, 'untrusted-text'), []);
    assert.equal(f.severity, severity);
    assert.match(f.title, new RegExp('goes into \\$GITHUB_' + file));
    // The line of the write, not the first line with the name.
    assert.match(next.text.split('\n')[f.line - 1]!, />> \$GITHUB_/);
  }
  // A log line has only one problem.
  const log = flow('- run: |\n    echo "${{ github.event.comment.body }}"\n    echo "A=1" >> $GITHUB_ENV', { on: 'issue_comment' });
  assert.equal(of(check(log), 'untrusted-text')[0]!.fix!.safe, true);
  const fixed = of(check(flow('- env:\n    B: ${{ github.event.issue.body }}\n  run: |\n    { echo "B<<EOF"; echo "$B"; echo EOF; } >> $GITHUB_ENV', { on: 'issues' })), 'run-file')[0]!;
  assert.match(fixed.why, /ends at the word EOF, which is always the same/);
});

test('a typed secret is never shown again', () => {
  const token = 'npm_abcdefghijklmnopqrstuvwxyz0123456789', pw = 'hunter2hunter2';
  const r = check(flow('- run: npm publish\n  env:\n    NODE_AUTH_TOKEN: ' + token + '\n    MY_PASSWORD: ' + pw)), all = of(r, 'typed-secret');
  assert.deepEqual(all.map((f) => [f.title, f.severity, r.text.slice(f.from, f.to)]), [['This looks like an npm token: npm_...', 'high', token], ['The value of MY_PASSWORD is typed into the file', 'medium', pw]]);
  const said = JSON.stringify([r.findings, r.notes]);
  assert.ok(!said.includes(token.slice(4, 12)) && !said.includes(pw));
});

test('a test that may fail: the line, and no word about missing tests', () => {
  const text = flow('- run: npm test\n  continue-on-error: true\n- run: npm publish'), r = check(text), f = of(r, 'publish-order')[0]!;
  assert.match(f.title, /also runs when the tests fail/);
  assert.match(r.text.split('\n')[f.line - 1]!, /continue-on-error/);
  assert.equal(f.fix!.safe, false);
  assert.ok(!r.notes.some((n) => /no test command/.test(n)));
});

test('commands that are turned off and turned on again', () => {
  const why = (top: string): string => of(check(flow('- run: echo "::set-env name=A::b"', { top })), 'old-command')[0]!.why;
  assert.match(why(''), /fails with an error/);
  assert.match(why('env:\n  ACTIONS_ALLOW_UNSECURE_COMMANDS: true\n'), /turns it on again/);
});

test('a file that is too big has its own title', () => {
  const steps = check(flow('') + '      - run: a\n'.repeat(5001)), long = check('#'.repeat(300_001)), bad = check('a: [');
  assert.deepEqual([steps, long, bad].map((r) => [r.findings[0]!.title, r.unreadable, r.tooBig]), [['This file is too big to check here', true, true], ['This file is too big to check here', true, true], ['This file cannot be read', true, false]]);
  assert.match(steps.findings[0]!.why, /too many jobs or steps/);
});

test('every check has a test', () => {
  assert.deepEqual(RULES.map((r) => r.id).filter((id) => id !== 'broken' && !CASES.some((c) => c.rule === id)), []);
});

test('broken files: the line and what is wrong', () => {
  const one = (text: string): [string, number] => { const f = of(check(text), 'broken')[0]; return f ? [f.title + ' | ' + f.why, f.line] : ['', 0]; };
  assert.match(one('')[0], /empty/);
  assert.match(one('hello')[0], /not a workflow/);
  assert.match(one('runs:\n  using: node24\n')[0], /action\.yml/);
  assert.deepEqual(one('on: push\njobs:\n  a:\n\t  x: 1\n')[1], 4);
  assert.deepEqual(one('on: push\nname: a: b\njobs: {}\n')[1], 2);
  assert.deepEqual(one('on: push\njobs:\n  a:\n    runs-on: x\n    steps: *no\n')[1], 5);
  assert.match(one(flow('- run: a\n  run: b'))[0], /there twice/);
  assert.match(one(flow('- run: a', { job: '    needs: zz\n' }))[0], /no job named "zz"/);
  assert.match(one('on: push\njobs:\n  a:\n    steps:\n      - run: x\n')[0], /no runs-on/);
  assert.match(one(flow('- uses: ./a\n  run: b'))[0], /both uses and run/);
  assert.match(one('on: push\n')[0], /no jobs/);
  assert.match(one('jobs:\n  a:\n    uses: ./x.yml\n')[0], /when to run/);
  assert.match(one(flow('- run: a', { on: 'pull-request' }))[0], /no event named/);
  // A name that every object has.
  assert.match(one(flow('- run: a', { on: 'toString' }))[0], /no event named "toString"/);
  assert.match(one(flow('- run: a', { job: '    __proto__: 1\n' }))[0], /does not know "__proto__"/);
});

test('broken names: Fix writes the name that was meant', () => {
  for (const [bad, good] of [
    [flow('- run: a', { job: '    timeout-minute: 3\n' }).replace('    timeout-minutes: 5\n', ''), flow('- run: a', { job: '    timeout-minutes: 3\n' }).replace('    timeout-minutes: 5\n', '')],
    [flow('- run: a').replace('runs-on', 'run-on'), flow('- run: a')],
    [flow('- run: a\n  workingdirectory: x'), flow('- run: a\n  working-directory: x')],
    [flow('- run: a', { on: 'pull-request' }), flow('- run: a', { on: 'pull_request' })],
  ] as const) {
    assert.equal(fixAll(bad, 'broken'), good);
    assert.equal(lintText(good), '');
  }
  // Names GitHub has added lately are known.
  assert.deepEqual(of(check(flow('- run: a\n  id: x\n  background: true\n- wait: x\n- wait-all:\n- parallel:\n    - run: b\n    - run: c', { top: 'cache-mode: read\n' })), 'broken'), []);
});

test('fixes keep comments and layout, and change only their place', () => {
  const text = "# Top\non: push   # why\n\npermissions: {}\njobs:\n  a:   # one\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n\n      # Get it\n      - uses: acme/x@v1 # old\n";
  assert.equal(press(text, of(check(text), 'pin')[0]!), text.replace('@v1 # old', '@' + SHA + ' # v1 # old'));
  const none = 'on: push\n\n# The work\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: git push\n';
  const got = press(none, of(check(none), 'permissions')[0]!);
  assert.equal(got, 'on: push\n\npermissions:\n  contents: read\n\n# The work\njobs:\n  a:\n    runs-on: x\n    permissions:\n      contents: write\n    steps:\n      - run: git push\n');
});

test('permissions: the fix keeps what a job visibly uses, and says what it cannot see', () => {
  const text = 'on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: softprops/action-gh-release@v2\n      - run: gh pr comment 1 -b x\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: acme/x@v1\n        with:\n          token: ${{ github.token }}\n';
  const f = of(check(text), 'permissions')[0]!, m = Y.parse(press(text, f)) as { permissions: unknown; jobs: { a: { permissions: unknown }; b: { permissions?: unknown } } };
  assert.deepEqual(m.permissions, { contents: 'read' });
  assert.deepEqual(m.jobs.a.permissions, { contents: 'write', 'pull-requests': 'write' });
  assert.equal(m.jobs.b.permissions, undefined);
  assert.match(f.fix!.note!, /Job a gets contents: write.*In job b.*cannot read/);
  assert.equal(f.fix!.safe, false);
});

test('checkout 7 and newer refuses code from a fork: said so, and less serious', () => {
  const at = (v: string, more = '') => of(check(flow('- uses: actions/checkout@' + v + '\n  with:\n    ref: ${{ github.event.pull_request.head.sha }}' + more + '\n- run: make', { on: 'pull_request_target' })), 'pull-request-code')[0]!;
  assert.equal(at('v6.0.3').severity, 'high');
  assert.equal(at('v6').severity, 'medium');
  assert.equal(at('v4.4.0').severity, 'medium');
  assert.equal(at(SHA + ' # v4').severity, 'high');
  assert.equal(at('v7').severity, 'medium');
  assert.equal(at(SHA + ' # v7.0.1').severity, 'medium');
  assert.equal(at(SHA).severity, 'high');
  assert.equal(at('v7', '\n    allow-unsafe-pr-checkout: true').severity, 'high');
});

test('steps shared through & and * are one place', () => {
  const text = 'on: push\npermissions: {}\njobs:\n  a: &job\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - uses: acme/x@v1\n  b: *job\n';
  assert.equal(of(check(text), 'pin').length, 1);
  assert.equal(of(check(press(text, of(check(text), 'pin')[0]!)), 'pin').length, 0);
});

test('the workflow files of this site have nothing serious', () => {
  const dir = join(ROOT, 'guides'), high: string[] = [];
  let files = 0;
  for (const g of readdirSync(dir, { withFileTypes: true })) {
    if (!g.isDirectory()) continue;
    for (const f of readdirSync(join(dir, g.name))) {
      if (!f.endsWith('.yml')) continue;
      files++;
      for (const x of check(readFileSync(join(dir, g.name, f), 'utf8')).findings) if (x.severity !== 'low') high.push(f + ':' + x.line + ' ' + x.severity + ' ' + x.title);
    }
  }
  assert.ok(files >= 10);
  assert.deepEqual(high, []);
});

test('big and strange text stays fast', () => {
  const step = "      - uses: acme/x@v1\n      - run: echo '${{ github.head_ref }}' && npm publish\n";
  const big: Record<string, string> = {
    'many steps': flow('') + step.repeat(2300),
    'many jobs': 'on: push\njobs:\n' + Array.from({ length: 900 }, (_, i) => '  j' + i + ':\n    needs: [j' + Math.max(0, i - 1) + ']\n    runs-on: x\n    steps:\n      - run: npm test && npm publish\n').join(''),
    'many keys': 'on: push\njobs:\n' + Array.from({ length: 20000 }, (_, i) => 'k' + i + ': 1\n').join(''),
    'one long script': flow('- run: |\n' + '    echo "${{ github.head_ref }}" $(a) \'b\'\n'.repeat(4500)),
    'open quotes': flow('- run: |\n    ' + '"$('.repeat(60000)),
    'open expressions': flow('- run: |\n    ' + '${{ '.repeat(45000)),
    'one long expression': flow('- run: echo ${{ ' + '('.repeat(90000) + ' }}'),
    'many places of tokens': flow('- run: |\n    ' + '-eyJabcdefghij'.repeat(18000)), 'many addresses': flow('- run: |\n    ' + '://a:bcd'.repeat(30000)), 'many names': flow('- run: |\n    ' + 'a_token=abcdefg1 '.repeat(15000)),
    'many groups': flow('- run: |\n    ' + '{ echo a; } >> $GITHUB_ENV; '.repeat(9000)), 'open groups': flow('- run: |\n    ' + '{ echo;'.repeat(20000) + '} >> x;'.repeat(20000)), 'many files': flow('- env:\n    B: ${{ github.event.issue.body }}\n  run: |\n' + '    echo "B=$B" >> $GITHUB_ENV\n'.repeat(8000)),
    'open substitutions': flow('- run: |\n    ' + '"$(a" '.repeat(45000)), 'many quotes': flow("- run: |\n    " + "echo '$a' ".repeat(28000)), 'many downloads': flow('- run: |\n    ' + 'curl a | bash; '.repeat(18000)),
    brackets: 'on: ' + '['.repeat(100000), spaces: 'on:' + ' '.repeat(200000) + 'x', dashes: '- '.repeat(100000), hashes: '#'.repeat(200000),
    'a long comment': flow('- uses: a/b@v1 ' + '# x '.repeat(50000)), braces: '{'.repeat(200000), aliases: 'a: &a [x]\n' + 'b: *a\n'.repeat(30000),
  };
  for (const [name, text] of Object.entries(big)) {
    const t = performance.now();
    check(text);
    const ms = performance.now() - t;
    assert.ok(ms < 2500, name + ' took ' + Math.round(ms) + ' ms');
    if (ms > 600) console.log(name, Math.round(ms) + ' ms');
  }
});
