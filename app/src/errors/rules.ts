// The errors the page knows. Data only: explain.ts looks for them in a log.
//
// find, near, notNear, anywhere and nowhere are plain words in lower case, no patterns. They
// come from the messages the tools and registries print. Add a rule only with a message that
// was seen in the source of the tool, its docs or a public log, and add a log for it to
// tests/errors/logs.ts.
import { REGISTRIES } from '../builder/core/registries.ts';
import type { BlockType } from '../builder/core/types.ts';

export type Area = 'npm' | 'PyPI' | 'crates.io' | 'Maven Central' | 'Go' | 'GitHub Actions';
export interface Link { label: string; href: string }
export type Use =
  | { guide: 'npm' | 'pypi' | 'maven' | 'crates' | 'go'; at: string }
  | { block: BlockType }
  // Our page that checks a workflow file.
  | { page: 'check' };

export interface Rule {
  id: string;
  area: Area;
  // What went wrong, in one short line. Text between ` marks is code, in all texts here.
  title: string;
  cause: string;
  steps: string[];
  doc: Link;
  // The official page that shows this message.
  source?: string;
  use?: Use;
  // Each entry is a list of words that must all be in one line. One entry is enough.
  find: string[][];
  // One of these must be in the lines around the hit.
  near?: string[];
  // None of these may be in the lines around the hit.
  notNear?: string[];
  // One of these must be somewhere in the log.
  anywhere?: string[];
  // None of these may be anywhere in the log.
  nowhere?: string[];
  // The last line before the hit that starts with "line" must go on with one of "values".
  before?: { line: string; values: string[] };
  // This rule says more than these: they are left out when they hit the same line.
  insteadOf?: string[];
  // The tool prints all problems of this kind in one list, so fixing one does not remove the others.
  list?: 'central';
}

export const BLOCK_TITLES: Partial<Record<BlockType, string>> = {
  start: 'Start',
  checkout: 'Check out code',
  setupNode: 'Set up Node.js',
  npmCi: 'Install npm packages',
  runTests: 'Run tests',
  runCommand: 'Run a command',
  useAction: 'Use an action',
  ...Object.fromEntries(REGISTRIES.map((x) => [x.type, x.title])),
};

export const GUIDE_NAMES: Record<'npm' | 'pypi' | 'maven' | 'crates' | 'go', string> = {
  npm: 'npm', pypi: 'PyPI', maven: 'Maven Central', crates: 'crates.io', go: 'Go modules',
};

const NPM_TRUST: Link = { label: 'npm: trusted publishing', href: 'https://docs.npmjs.com/trusted-publishers/' };
const NPM_TOKENS: Link = { label: 'npm: access tokens', href: 'https://docs.npmjs.com/about-access-tokens/' };
const NPM_PUBLISH_DOC: Link = { label: 'npm publish', href: 'https://docs.npmjs.com/cli/commands/npm-publish/' };
const PYPI_TRUST: Link = { label: 'PyPI: trusted publisher problems', href: 'https://docs.pypi.org/trusted-publishers/troubleshooting/' };
const PYPI_HELP: Link = { label: 'PyPI: publishing problems', href: 'https://docs.pypi.org/publishing/troubleshooting/' };
const CARGO_PUBLISH: Link = { label: 'Cargo: publishing', href: 'https://doc.rust-lang.org/cargo/reference/publishing.html' };
const CRATES_TRUST: Link = { label: 'crates.io: trusted publishing action', href: 'https://github.com/rust-lang/crates-io-auth-action' };
const CENTRAL_NEEDS: Link = { label: 'Maven Central: what a release needs', href: 'https://central.sonatype.org/publish/requirements/' };
const CENTRAL_GPG: Link = { label: 'Maven Central: GPG keys', href: 'https://central.sonatype.org/publish/requirements/gpg/' };
const GO_PUBLISH: Link = { label: 'Go: publishing a module', href: 'https://go.dev/doc/modules/publishing' };
const GO_REF: Link = { label: 'Go modules reference', href: 'https://go.dev/ref/mod' };
const GH_TOKEN: Link = { label: 'GitHub: the workflow token', href: 'https://docs.github.com/en/actions/tutorials/authenticate-with-github_token' };
const GH_OIDC: Link = { label: 'GitHub: OpenID Connect', href: 'https://docs.github.com/en/actions/concepts/security/openid-connect' };
const GH_SYNTAX: Link = { label: 'GitHub: workflow syntax', href: 'https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax' };
const GH_ENV: Link = { label: 'GitHub: environments', href: 'https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments' };
const GH_RUNNERS: Link = { label: 'GitHub: runner sizes', href: 'https://docs.github.com/en/actions/reference/runners/github-hosted-runners' };

const NPM_SRC = 'https://github.com/npm/cli/blob/latest/';
const PYPI_ACTION_SRC = 'https://github.com/pypa/gh-action-pypi-publish/blob/unstable/v1/oidc-exchange.py';
const PYPI_SRC = 'https://github.com/pypi/warehouse/blob/main/warehouse/forklift/legacy.py';
const CRATES_SRC = 'https://github.com/rust-lang/crates.io/blob/main/src/';
const GO_SRC = 'https://github.com/golang/go/blob/master/src/cmd/go/internal/';

// setup-node prints the npm version of the job on its own line. Trusted publishing needs npm 11.5.1.
const OLD_NPM = ['6.', '7.', '8.', '9.', '10.', '11.0.', '11.1.', '11.2.', '11.3.', '11.4.', '11.5.0'];
// The job may have updated npm after that line.
const NPM_UPDATED = ['install --global npm', 'install -g npm', 'npm i -g npm', 'npm i --global npm', 'corepack'];
const TOKEN_DEAD = 'access token expired or revoked';
const NPM_404_PUT = ['npm error 404', 'put https://registry.npmjs.org/'];
const NPM_NEED_AUTH = [['npm error code eneedauth'], ['npm error need auth this command requires you to be logged in']];

// Go prints the answer of its own servers after one of these.
const GO_SERVERS = ['reading https://sum.golang.org/', 'reading https://proxy.golang.org/'];
// The folder where Go keeps the git repositories it reads.
const GO_FETCH = ['pkg/mod/cache/vcs'];

export const RULES: readonly Rule[] = [
  // ---------- npm ----------
  {
    id: 'npm-too-old', area: 'npm',
    title: 'npm is too old for trusted publishing',
    cause: 'npm had no login, and this job used an npm older than 11.5.1. That npm cannot use a trusted publisher. It needs a token, or a newer npm.',
    steps: [
      'Use Node.js 24 in the publish job. It comes with npm 11.',
      'Or keep Node.js 22 (22.14 or newer) and update npm before the publish step: `npm install --global npm@11`.',
      'Give the publish job `id-token: write` under `permissions`.',
    ],
    doc: NPM_TRUST, use: { block: 'setupNode' },
    find: NPM_NEED_AUTH, notNear: [TOKEN_DEAD, '(dry-run)'], nowhere: NPM_UPDATED,
    before: { line: 'npm: ', values: OLD_NPM }, insteadOf: ['npm-need-auth'],
  },
  {
    id: 'npm-need-auth', area: 'npm',
    title: 'npm is not logged in',
    cause: 'The publish step had no token, and trusted publishing did not work either. npm shows the reason only in its longest log.',
    steps: [
      'With trusted publishing: give the publish job `id-token: write` under `permissions`, and run it on a runner of GitHub, not on your own.',
      'Check the trusted publisher on npmjs.com: user, repository, workflow file name and environment must be the same as in this run, also capital letters. If another workflow calls this one, use the file name of the caller.',
      'A new trusted publisher must publish within 2 days. After that it expires: delete it on npmjs.com and add it again.',
      'npm takes no trusted publishing from a run that `pull_request_target` or `issue_comment` started. Use `push`, `release` or `workflow_dispatch`.',
      'To see the reason, publish with `--loglevel silly` and look for lines with `oidc`.',
      'With a token: check that the secret exists and that the step passes it as `NODE_AUTH_TOKEN`. A secret of an environment needs `environment:` on the job.',
    ],
    doc: NPM_TRUST, source: NPM_SRC + 'lib/commands/publish.js', use: { guide: 'npm', at: 'token' },
    find: NPM_NEED_AUTH, notNear: [TOKEN_DEAD, '(dry-run)'],
  },
  {
    id: 'npm-bad-token', area: 'npm',
    title: 'npm does not accept the token',
    cause: 'The token is wrong, expired or was removed. Old "classic" npm tokens do not work any more.',
    steps: [
      'Best: use a trusted publisher, then no token is needed.',
      'Or make a new token on npmjs.com and save it again as the secret.',
      'Check that no old token is left in an `.npmrc` file in the repository.',
    ],
    doc: NPM_TOKENS, use: { guide: 'npm', at: 'token' },
    find: [['npm error code e401'], [TOKEN_DEAD], ['your authentication token seems to be invalid']],
    notNear: ['one-time pass'],
  },
  {
    id: 'npm-otp', area: 'npm',
    title: 'npm asks for a one-time password',
    cause: 'The account or the package asks for two-factor login (2FA) at publish. A workflow cannot type the code.',
    steps: [
      'Use a trusted publisher: it needs no code.',
      'Or upload with `npm stage publish` (npm 11.15 or newer) and approve the version on npmjs.com.',
    ],
    doc: { label: 'npm: 2FA for publishing', href: 'https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification/' },
    source: NPM_SRC + 'lib/utils/error-message.js', use: { block: 'npmPublish' },
    find: [['npm error code eotp'], ['npm error this operation requires a one-time password']],
  },
  {
    id: 'npm-2fa-token', area: 'npm',
    title: 'This npm token may not publish without 2FA',
    cause: 'npm wants two-factor login (2FA) to publish. This token is not allowed to skip it.',
    steps: [
      'Best: use a trusted publisher. No token, no code.',
      'For the first release of a package: use a "Read and write (stage only)" token with `npm stage publish` (npm 11.15 or newer), then approve it on npmjs.com.',
      'npm plans to stop direct publishing with tokens that skip 2FA on February 28, 2027, so do not start with one.',
    ],
    doc: NPM_TOKENS, source: 'https://blog.github.com/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/', use: { block: 'npmPublish' },
    find: [['two-factor authentication or granular access token with bypass 2fa']],
  },
  {
    id: 'npm-stage-required', area: 'npm',
    title: 'This npm login can only stage, not publish',
    cause: 'The step ran `npm publish`, but its token or trusted publisher may only run `npm stage publish`.',
    steps: [
      'Use `npm stage publish` in this step, then approve the version on npmjs.com.',
      'Or use a trusted publisher, and allow `npm publish` in its settings on npmjs.com.',
    ],
    doc: NPM_TOKENS, source: 'https://docs.npmjs.com/about-access-tokens/', use: { block: 'npmPublish' },
    find: [['e_stage_required']],
  },
  {
    id: 'npm-version-exists', area: 'npm',
    title: 'This version is already on npm',
    cause: 'npm never lets you replace a version. This version number was published before.',
    steps: [
      'Raise the version in `package.json`, for example with `npm version patch`.',
      'Merge it and run the workflow again.',
      'If a re-run caused this, nothing is broken: the version is already out.',
    ],
    doc: { label: 'npm: update the version', href: 'https://docs.npmjs.com/updating-your-published-package-version-number/' },
    source: NPM_SRC + 'lib/commands/publish.js', use: { block: 'npmPublish' },
    find: [['cannot publish over the previously published version'], ['cannot publish over existing version'], ['cannot publish over previously published version']],
  },
  {
    id: 'npm-no-rights', area: 'npm',
    title: 'This npm account may not publish the package',
    cause: 'npm knows who you are, but this user or token has no write access. For a new package, the name may also belong to someone else.',
    steps: [
      'Open the package on npmjs.com and check that it is yours. If not, use another name, such as `@your-name/package`.',
      'Check that the token has "Read and write" and covers this package or scope.',
      'Ask an owner of the package to add you.',
    ],
    doc: NPM_TOKENS, use: { guide: 'npm', at: 'token' },
    find: [['you do not have permission to publish', 'are you logged in as the correct user'], ['you may not perform that action with these credentials']],
  },
  {
    id: 'npm-name-similar', area: 'npm',
    title: 'The package name is too close to another one',
    cause: 'npm does not allow a new name that looks almost like a package that is already there.',
    steps: [
      'Use a scope: name it `@your-name/package` in `package.json`.',
      'Publish it with `npm publish --access public`, or choose a very different name.',
    ],
    doc: { label: 'npm: package names', href: 'https://docs.npmjs.com/package-name-guidelines/' },
    find: [['package name too similar to existing package']],
  },
  {
    id: 'npm-404-publish', area: 'npm',
    title: 'npm says "not found" at publish',
    cause: 'npm also answers 404 when you have no right to publish. So this is most often a login problem: the trusted publisher does not match, the token does not cover the package, or the scope is not yours.',
    steps: [
      'Check the trusted publisher on npmjs.com: user, repository, workflow file name and environment. Every letter counts.',
      'If this workflow is called by another one, npm checks the name of the file that calls.',
      'A trusted publisher needs npm 11.5.1 or newer. Node.js 24 comes with npm 11.',
      'For a scoped name such as `@team/package`: check that the scope exists and that you may publish to it.',
      'A package that is not on npm yet has no trusted publisher. Do the first release with a token.',
    ],
    doc: NPM_TRUST, use: { guide: 'npm', at: 'token' },
    find: [NPM_404_PUT], notNear: [TOKEN_DEAD],
  },
  {
    id: 'npm-scoped-private', area: 'npm',
    title: 'npm wants payment: the package is private',
    cause: 'A new package with a scope, such as `@team/package`, is private unless you say it is public. Private packages need a paid plan.',
    steps: [
      'Publish with `npm publish --access public`.',
      'Or add `"publishConfig": { "access": "public" }` to `package.json`.',
    ],
    doc: { label: 'npm: public packages with a scope', href: 'https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/' },
    find: [['you must sign up for private packages'], ['402 payment required', 'registry.npmjs.org']],
  },
  {
    id: 'npm-provenance-repo', area: 'npm',
    title: 'The repository in package.json does not match',
    cause: 'npm compares `repository.url` in `package.json` with the GitHub repository that runs the workflow. It is empty or different.',
    steps: [
      'Set it in `package.json`: `"repository": { "type": "git", "url": "git+https://github.com/OWNER/REPO.git" }`.',
      'Use the exact name, also capital letters. In a fork or after a rename, use the new name.',
    ],
    doc: NPM_TRUST, use: { guide: 'npm', at: 'files' },
    find: [['failed to validate repository information']],
  },
  {
    id: 'npm-provenance-runner', area: 'npm',
    title: 'npm does not accept this runner',
    cause: 'The publish job ran on your own runner. npm accepts provenance only from runners that GitHub hosts.',
    steps: [
      'Run the publish job on a GitHub runner: `runs-on: ubuntu-latest`.',
      'Build and test can stay on your own runner.',
    ],
    doc: NPM_TRUST,
    find: [['unsupported github actions runner environment']],
  },
  {
    id: 'npm-provenance-private', area: 'npm',
    title: 'No provenance from a private repository',
    cause: 'The step publishes with provenance (a proof of where the package was built). npm takes that only from a public repository, and this one is not public.',
    steps: [
      'Publish without provenance: take `--provenance` out of the command and set `NPM_CONFIG_PROVENANCE: false` under `env` of the step.',
      'Look also for `provenance` in `.npmrc` and under `publishConfig` in `package.json`.',
      'Or make the repository public, if everyone may see the code.',
    ],
    doc: NPM_TRUST, source: 'https://github.blog/changelog/2023-07-25-publishing-with-npm-provenance-from-private-source-repositories-is-no-longer-supported/', use: { block: 'npmPublish' },
    find: [['unsupported github actions source repository visibility']],
  },
  {
    id: 'npm-provenance-permission', area: 'npm',
    title: 'Provenance needs `id-token: write`',
    cause: 'npm should add provenance (a proof of where the package was built), but the job may not ask GitHub for an identity.',
    steps: [
      'Add `id-token: write` and `contents: read` under `permissions` of the publish job.',
      'If the workflow is called by another one, the job that calls it needs the same permission.',
    ],
    doc: { label: 'npm: provenance', href: 'https://docs.npmjs.com/generating-provenance-statements/' },
    source: NPM_SRC + 'workspaces/libnpmpublish/lib/publish.js', use: { block: 'npmPublish' },
    find: [['provenance generation in github actions requires "write" access to the "id-token" permission']],
  },
  {
    id: 'npm-dist-tag', area: 'npm',
    title: 'npm needs a tag for this version',
    cause: 'The version is a pre-release (such as 2.0.0-beta.1), or it is lower than the newest one. npm does not want to make it "latest" by itself.',
    steps: [
      'Give it a tag: `npm publish --tag next`.',
      'For a fix of an old line, use a name such as `--tag v1`.',
    ],
    doc: NPM_PUBLISH_DOC, source: NPM_SRC + 'lib/commands/publish.js', use: { block: 'npmPublish' },
    find: [['you must specify a tag using --tag']],
  },
  {
    id: 'npm-private-flag', area: 'npm',
    title: 'The package is marked as private',
    cause: '`package.json` has `"private": true`. npm then never publishes it.',
    steps: [
      'If it should be public, remove `"private": true` from that `package.json`.',
      'In a repository with many packages, check that you publish from the right folder.',
    ],
    doc: { label: 'npm: package.json', href: 'https://docs.npmjs.com/cli/configuring-npm/package-json/' },
    source: NPM_SRC + 'workspaces/libnpmpublish/lib/publish.js',
    find: [['npm error code eprivate'], ['npm error this package has been marked as private']],
  },
  {
    id: 'npm-lock-out-of-sync', area: 'npm',
    title: 'package-lock.json does not match package.json',
    cause: '`npm ci` installs only what the lock file says. Someone changed `package.json` without updating `package-lock.json`.',
    steps: [
      'Run `npm install` on your computer.',
      'Commit the changed `package-lock.json`.',
    ],
    doc: { label: 'npm ci', href: 'https://docs.npmjs.com/cli/commands/npm-ci/' },
    source: NPM_SRC + 'lib/commands/ci.js', use: { block: 'npmCi' },
    find: [['can only install packages when your package.json and']],
  },
  {
    id: 'npm-no-lock', area: 'npm',
    title: 'There is no package-lock.json',
    cause: '`npm ci` needs a lock file, and it did not find one in this folder.',
    steps: [
      'Run `npm install` and commit `package-lock.json`.',
      'Check that `.gitignore` does not list it.',
      'If the package is in another folder, run the step there with `working-directory`.',
    ],
    doc: { label: 'npm ci', href: 'https://docs.npmjs.com/cli/commands/npm-ci/' },
    source: NPM_SRC + 'lib/commands/ci.js', use: { block: 'npmCi' },
    find: [['the `npm ci` command can only install with an existing']],
  },
  {
    id: 'npm-missing-script', area: 'npm',
    title: 'package.json has no such script',
    cause: 'The workflow runs a script that is not in `package.json`.',
    steps: [
      'Look at the name in the log line, then add it under `scripts` in `package.json`.',
      'Or take the step out of the workflow. `npm run build --if-present` does nothing when there is no build script.',
    ],
    doc: { label: 'npm run', href: 'https://docs.npmjs.com/cli/commands/npm-run/' },
    source: NPM_SRC + 'lib/commands/run.js', use: { block: 'runTests' },
    find: [['npm error missing script']],
  },
  {
    id: 'npm-eresolve', area: 'npm',
    title: 'Two packages need different versions',
    cause: 'npm cannot find one version that fits all packages (a peer dependency conflict).',
    steps: [
      'Read the lines after this one: they name the two packages.',
      'Update the older of the two, run `npm install`, and commit `package-lock.json`.',
    ],
    doc: { label: 'npm install', href: 'https://docs.npmjs.com/cli/commands/npm-install/' },
    source: NPM_SRC + 'lib/utils/error-message.js', use: { block: 'npmCi' },
    find: [['npm error code eresolve']],
  },
  {
    id: 'npm-network', area: 'npm',
    title: 'npm lost the connection',
    cause: 'The runner could not reach the server, or the connection stopped. Most often this has nothing to do with your files.',
    steps: [
      'Run the failed job again.',
      'If it fails again, look at status.npmjs.org.',
      'If you use your own registry, check its address in `.npmrc`.',
    ],
    doc: { label: 'npm: common errors', href: 'https://docs.npmjs.com/common-errors/' },
    source: NPM_SRC + 'lib/utils/error-message.js',
    find: [['npm error code econnreset'], ['npm error code etimedout'], ['npm error code enotfound'], ['npm error code err_socket_timeout'], ['npm error code econnrefused']],
  },

  // ---------- PyPI ----------
  {
    id: 'pypi-invalid-publisher', area: 'PyPI',
    title: 'PyPI has no trusted publisher for this run',
    cause: 'PyPI knows the run is from GitHub, but no trusted publisher has the same owner, repository, workflow file and environment.',
    steps: [
      'Look at the lines after the error in the log: they show the values of this run.',
      'On pypi.org open the project, then Publishing, and compare each value. If an environment is set there, the job needs the same `environment:`. If none is set there, any is fine.',
      'For a project that is not on PyPI yet, add a pending publisher in your account, under Publishing.',
      'TestPyPI and PyPI are separate. Each needs its own publisher.',
    ],
    doc: PYPI_TRUST, source: PYPI_ACTION_SRC, use: { guide: 'pypi', at: 'setup' },
    find: [['valid token, but no corresponding publisher']],
    notNear: ['insecure trigger'],
  },
  {
    id: 'pypi-reusable-workflow', area: 'PyPI',
    title: 'PyPI does not support reusable workflows here',
    cause: 'The publish step is in a workflow that another workflow calls. PyPI trusted publishing does not support that yet.',
    steps: [
      'Move the publish job into the main workflow file.',
      'Set that file name in the trusted publisher on pypi.org.',
      'Build and test can stay in the reusable workflow.',
    ],
    doc: PYPI_TRUST, source: PYPI_ACTION_SRC, use: { block: 'pypiPublish' },
    find: [['valid token, but no corresponding publisher']],
    notNear: ['insecure trigger'], anywhere: ['calling workflow is a reusable workflow'],
    insteadOf: ['pypi-invalid-publisher'],
  },
  {
    id: 'pypi-trigger', area: 'PyPI',
    title: 'PyPI does not trust this trigger',
    cause: 'The run was started by an event that strangers can use, such as `pull_request_target` or `issue_comment`. PyPI refuses those.',
    steps: [
      'Publish on `push`, `release` or `workflow_dispatch` instead.',
      'Keep the publish job out of the workflow that runs on pull requests.',
    ],
    doc: PYPI_TRUST, source: 'https://docs.pypi.org/trusted-publishers/troubleshooting/', use: { block: 'start' },
    find: [['publishing via an insecure trigger']],
  },
  {
    id: 'pypi-pending-publisher', area: 'PyPI',
    title: 'The pending publisher does not work any more',
    cause: 'A pending publisher is only for a new project. PyPI says the project is already there.',
    steps: [
      'If the project is yours: open it on pypi.org, then Publishing, and add a normal trusted publisher.',
      'If it is not yours, choose another name in `pyproject.toml`.',
    ],
    doc: PYPI_TRUST, use: { guide: 'pypi', at: 'setup' },
    find: [['invalid-pending-publisher', 'project already exists']],
  },
  {
    id: 'pypi-name-mismatch', area: 'PyPI',
    title: 'The project name is not the one PyPI expects',
    cause: 'The login worked, but the name in the package is not the name you wrote in the pending publisher. PyPI made a project with the name you wrote there, and the pending publisher is used up.',
    steps: [
      'Compare `name` in `pyproject.toml` with the new project in your account on pypi.org.',
      'If the name on PyPI is wrong: delete that empty project, add a new pending publisher with the right name, and run again.',
      'If the name in `pyproject.toml` is wrong: change it and run again. The project on PyPI already has the publisher.',
    ],
    doc: PYPI_TRUST, source: PYPI_SRC, use: { guide: 'pypi', at: 'setup' },
    find: [['non-user identities cannot create new projects']],
  },
  {
    id: 'pypi-id-token', area: 'PyPI',
    title: 'The publish job has no `id-token: write`',
    cause: 'Without a password, the PyPI action uses trusted publishing. For that the job must be allowed to ask GitHub for an identity.',
    steps: [
      'Add `id-token: write` under `permissions` of the publish job.',
      'If you want to use a token instead, check that the secret is not empty and has the right name.',
    ],
    doc: { label: 'PyPI: use a trusted publisher', href: 'https://docs.pypi.org/trusted-publishers/using-a-publisher/' },
    source: PYPI_ACTION_SRC, use: { block: 'pypiPublish' },
    find: [['openid connect token retrieval failed']], notNear: ['pull request on a fork'],
  },
  {
    id: 'pypi-fork', area: 'PyPI',
    title: 'A pull request from a fork cannot publish',
    cause: 'GitHub gives no identity to runs from a fork, even with `id-token: write`. That is a safety rule.',
    steps: [
      'Publish after the merge: on `push` to your main branch, on a tag or on a release.',
      'On pull requests, only build and test.',
    ],
    doc: { label: 'PyPI: use a trusted publisher', href: 'https://docs.pypi.org/trusted-publishers/using-a-publisher/' },
    source: PYPI_ACTION_SRC, use: { block: 'start' },
    find: [['pull request on a fork']], near: ['openid connect token retrieval failed'],
  },
  {
    id: 'pypi-bad-token', area: 'PyPI',
    title: 'PyPI does not accept the token',
    cause: 'The token is wrong or was removed, or it is a token of the other site: TestPyPI and PyPI have separate accounts.',
    steps: [
      'The user name must be `__token__`, and the password is the whole token with `pypi-` at the start.',
      'Make a new token and save it again as the secret, with no space or line break at the end.',
      'Best: use a trusted publisher, then no token is needed.',
    ],
    doc: PYPI_HELP, source: 'https://docs.pypi.org/publishing/troubleshooting/', use: { guide: 'pypi', at: 'setup' },
    find: [['invalid or non-existent authentication information'], ['invalid api token:'], ['username/password authentication is no longer supported']],
  },
  {
    id: 'pypi-no-rights', area: 'PyPI',
    title: 'This login may not upload to the project',
    cause: 'The login works, but not for this project. The name may belong to someone else, or the token or publisher is for another project.',
    steps: [
      'Open the project on pypi.org and check that it is yours. If not, use another name in `pyproject.toml`.',
      'If it is yours, check that the token or the trusted publisher belongs to this project.',
    ],
    doc: { label: 'PyPI: choosing a name', href: 'https://docs.pypi.org/project-management/choosing-a-name/' },
    source: PYPI_SRC, use: { guide: 'pypi', at: 'setup' },
    find: [["isn't allowed to upload to project"]],
  },
  {
    id: 'pypi-file-exists', area: 'PyPI',
    title: 'This version is already on PyPI',
    cause: 'PyPI never takes the same file name twice, not even after you delete the file or the project.',
    steps: [
      'Raise the version in `pyproject.toml`, build again and publish.',
      'If a re-run caused this and all files are on PyPI, nothing is broken.',
    ],
    doc: PYPI_HELP, source: PYPI_SRC, use: { block: 'pypiPublish' },
    find: [['file already exists', 'blake2_256'], ['file already exists', 'pypi.org'], ['this filename was previously used by a file']],
  },
  {
    id: 'pypi-description', area: 'PyPI',
    title: 'PyPI cannot show the project description',
    cause: 'The readme has a mistake in its format, or the package does not say which format it is.',
    steps: [
      'Set `readme = "README.md"` in `pyproject.toml`. The file ending says the format.',
      'Test it on your computer: build, then run `twine check dist/*`.',
    ],
    doc: { label: 'PyPI: project description', href: 'https://docs.pypi.org/project-management/project-descriptions/' },
    source: PYPI_SRC,
    find: [['the description failed to render'], ['would not be rendered on pypi']],
  },
  {
    id: 'pypi-metadata', area: 'PyPI',
    title: 'The package data is not valid',
    cause: 'A field from `pyproject.toml` or `setup.py` is missing or has a value that is not allowed. The log line names the field. An old upload tool can also be the reason, when it does not know a new field.',
    steps: [
      'Fix the field that the log names in `pyproject.toml`.',
      'Use the newest version of `twine` or of the PyPI publish action.',
      'Test with `twine check dist/*`.',
    ],
    doc: { label: 'Python: package metadata', href: 'https://packaging.python.org/en/latest/specifications/core-metadata/' },
    source: 'https://github.com/pypa/twine/blob/main/twine/package.py',
    find: [['invalid distribution metadata'], ['metadata is missing required fields'], ['see https://packaging.python.org/specifications/core-metadata']],
  },
  {
    id: 'pypi-no-files', area: 'PyPI',
    title: 'There are no files to upload',
    cause: 'The upload step found no built package. The build step did not run, or the files are in another folder or job.',
    steps: [
      'Build first: `python -m build` writes to `dist/`.',
      'Jobs do not share files. Pass `dist/` with upload-artifact and download-artifact.',
    ],
    doc: { label: 'GitHub: pass files between jobs', href: 'https://docs.github.com/en/actions/tutorials/store-and-share-data' },
    source: 'https://github.com/pypa/twine/blob/main/twine/commands/__init__.py', use: { block: 'pypiPublish' },
    find: [['cannot find file (or expand pattern)']],
  },

  // ---------- crates.io ----------
  {
    id: 'crates-no-token', area: 'crates.io',
    title: 'Cargo has no token',
    cause: 'The publish step has no login for crates.io. The secret may be missing, empty or have another name.',
    steps: [
      'Pass the token to the step as `CARGO_REGISTRY_TOKEN`.',
      'Check the name of the secret. A secret of an environment needs `environment:` on the job.',
      'With trusted publishing, the token comes from the crates-io-auth-action step before it.',
    ],
    doc: CARGO_PUBLISH, source: 'https://github.com/rust-lang/cargo/blob/master/crates/crates-io/lib.rs', use: { guide: 'crates', at: 'token' },
    find: [['no upload token found'], ['no token found, please run `cargo login'], ['please provide a non-empty token']],
  },
  {
    id: 'crates-bad-token', area: 'crates.io',
    title: 'crates.io does not accept the token',
    cause: 'The token is wrong, expired or removed, or it may not do this. A token can be limited to some crates, or to new crates or new versions only.',
    steps: [
      'Make a new token on crates.io, in Account Settings, API Tokens.',
      'Tick "publish-new" for a first release, "publish-update" for a new version.',
      'Save it again as the secret.',
    ],
    doc: CARGO_PUBLISH, source: CRATES_SRC + 'auth.rs', use: { guide: 'crates', at: 'token' },
    find: [['the remote server responded with an error', 'authentication failed'], ['this token does not have the required permissions to perform this action'], ['token rejected, please run `cargo login']],
  },
  {
    id: 'crates-exists', area: 'crates.io',
    title: 'This version is already on crates.io',
    cause: 'crates.io never lets you replace a version, not even a yanked one.',
    steps: [
      'Raise `version` in `Cargo.toml` and publish again.',
      'If a re-run caused this, nothing is broken: the version is already out.',
    ],
    doc: CARGO_PUBLISH, source: CRATES_SRC + 'controllers/krate/publish.rs', use: { block: 'cratesPublish' },
    find: [['already exists on crates.io index'], ['crate version `', '` is already uploaded']],
  },
  {
    id: 'crates-metadata', area: 'crates.io',
    title: 'Cargo.toml needs a description and a license',
    cause: 'crates.io asks for these fields. The log line says which one is missing.',
    steps: [
      'Add them under `[package]`: `description = "What it does"` and `license = "MIT"`.',
      'For your own license text, use `license-file` instead of `license`.',
    ],
    doc: { label: 'Cargo: the manifest', href: 'https://doc.rust-lang.org/cargo/reference/manifest.html' },
    source: CRATES_SRC + 'controllers/krate/publish.rs', use: { guide: 'crates', at: 'files' },
    find: [['missing or empty metadata fields']],
  },
  {
    id: 'crates-dirty', area: 'crates.io',
    title: 'There are changes that are not committed',
    cause: 'A step before the publish changed files, so Cargo stops: the crate would not be the same as the code in git. Often it is `Cargo.lock` or a generated file.',
    steps: [
      'The log lists the files. If the change is yours, commit it.',
      'If a step of the workflow changes a file that is in git, such as `Cargo.lock` or a version file, take that step out or commit its result. `.gitignore` does not help there.',
      'If a step makes a new file that is not in git, add it to `.gitignore`.',
      'Use `cargo publish --allow-dirty` only when you know why the file changes.',
    ],
    doc: { label: 'cargo publish', href: 'https://doc.rust-lang.org/cargo/commands/cargo-publish.html' },
    find: [['files in the working directory contain changes that were']],
  },
  {
    id: 'crates-not-owner', area: 'crates.io',
    title: 'You are not an owner of this crate',
    cause: 'The crate is on crates.io, but the user of this token is not one of its owners.',
    steps: [
      'If the crate is yours: ask an owner to run `cargo owner --add your-github-name`, then accept the invitation on crates.io.',
      'If it is not, choose another `name` in `Cargo.toml`.',
    ],
    doc: CARGO_PUBLISH, source: CRATES_SRC + 'controllers/krate/publish.rs',
    find: [["this crate exists but you don't seem to be an owner"]],
  },
  {
    id: 'crates-trusted-publisher', area: 'crates.io',
    title: 'crates.io has no trusted publisher for this run',
    cause: 'No trusted publisher of the crate has the same repository, workflow file and environment as this run. The log line says which one is different.',
    steps: [
      'On crates.io open the crate, then Settings, then Trusted Publishing.',
      'Compare the owner, repository and workflow file name. If an environment is set there, the job needs the same one.',
      'A crate that is not on crates.io yet needs a token for its first release.',
    ],
    doc: CRATES_TRUST, use: { guide: 'crates', at: 'flow' },
    find: [['no trusted publishing config found for'], ['the trusted publishing config for repository']],
  },
  {
    id: 'crates-first-release', area: 'crates.io',
    title: 'The first release needs a normal token',
    cause: 'This crate is not on crates.io yet. Trusted publishing only works for a crate that is already there.',
    steps: [
      'Publish the first version with an API token: `cargo publish` on your computer, or with a secret.',
      'Then add the trusted publisher in the settings of the crate. The next versions need no token.',
      'If the crate is already there, check `name` in `Cargo.toml`.',
    ],
    doc: CRATES_TRUST, source: CRATES_SRC + 'controllers/krate/publish.rs', use: { guide: 'crates', at: 'token' },
    find: [['trusted publishing tokens do not support creating new crates']],
  },
  {
    id: 'crates-only-trusted', area: 'crates.io',
    title: 'This crate takes no normal tokens',
    cause: 'An owner of the crate allows new versions only through trusted publishing. This run used an API token.',
    steps: [
      'Log in with the crates-io-auth-action step, and give the job `id-token: write`.',
      'Check that the crate has a trusted publisher for this workflow file, in its settings on crates.io.',
      'Or allow tokens again in those settings.',
    ],
    doc: CRATES_TRUST, source: CRATES_SRC + 'auth.rs', use: { block: 'cratesPublish' },
    find: [['new versions of this crate can only be published using trusted publishing']],
  },
  {
    id: 'crates-email', area: 'crates.io',
    title: 'Your email on crates.io is not verified',
    cause: 'crates.io lets you publish only after you have confirmed your email address.',
    steps: [
      'On crates.io open Account Settings, then Profile, and add your email address.',
      'Click the link in the email you get, then run the workflow again.',
    ],
    doc: CARGO_PUBLISH, source: CRATES_SRC + 'controllers/krate/publish.rs', use: { guide: 'crates', at: 'token' },
    find: [['a verified email address is required to publish crates']],
  },
  {
    id: 'crates-id-token', area: 'crates.io',
    title: 'The publish job has no `id-token: write`',
    cause: 'The crates.io login action must ask GitHub for an identity, and the job may not do that.',
    steps: ['Add `id-token: write` under `permissions` of the publish job.'],
    doc: CRATES_TRUST, source: 'https://github.com/rust-lang/crates-io-auth-action/blob/main/src/main.ts', use: { block: 'cratesPublish' },
    find: [["please ensure the 'id-token' permission is set to 'write'"]],
  },
  {
    id: 'crates-rate', area: 'crates.io',
    title: 'Too many releases on crates.io in a short time',
    cause: 'crates.io limits how many crates or versions you may publish in a row. New crates have the smallest limit.',
    steps: [
      'If the log line says when you may try again, wait until then. If it has no time, wait a day.',
      'Run the workflow again and skip the crates that are already published.',
    ],
    doc: CARGO_PUBLISH, source: CRATES_SRC + 'rate_limiter.rs', use: { block: 'cratesPublish' },
    find: [['you have published too many']],
  },
  {
    id: 'crates-dependency-version', area: 'crates.io',
    title: 'A dependency has no version',
    cause: 'A dependency has only a `path` or `git`. crates.io needs a version number for it.',
    steps: [
      'Write both in `Cargo.toml`: `helper = { path = "../helper", version = "1.2" }`.',
      'Publish that other crate first.',
    ],
    doc: { label: 'Cargo: dependencies', href: 'https://doc.rust-lang.org/cargo/reference/specifying-dependencies.html' },
    find: [['all dependencies must have a version', 'specified when']],
  },

  // ---------- Maven Central ----------
  {
    id: 'maven-401', area: 'Maven Central',
    title: 'Maven Central does not accept the login',
    cause: 'The user name and password must be a token from central.sonatype.com. Your website login does not work here, and old OSSRH tokens do not either. A token can also be expired.',
    steps: [
      'Make a new user token on central.sonatype.com. You get a user name and a password.',
      'Save both as secrets again.',
      'The server `id` in the Maven settings must be the same as `publishingServerId` in `pom.xml`.',
    ],
    doc: { label: 'Maven Central: make a token', href: 'https://central.sonatype.org/publish/generate-portal-token/' }, use: { guide: 'maven', at: 'setup' },
    find: [['invalid request. status: 401'], ['content access is protected by token'], ['401 unauthorized', 'central.sonatype.com']],
  },
  {
    id: 'maven-no-server', area: 'Maven Central',
    title: 'Maven has no login for this server',
    cause: 'The Maven settings of the runner have no `server` with the id that `pom.xml` asks for.',
    steps: [
      'Give setup-java the inputs `server-id`, `server-username-env-var` and `server-password-env-var`.',
      '`server-id` must be the same as `publishingServerId` in `pom.xml`.',
    ],
    doc: { label: 'Maven Central: publish with Maven', href: 'https://central.sonatype.org/publish/publish-portal-maven/' }, use: { block: 'mavenPublish' },
    find: [['unable to get publisher server properties for server id']],
  },
  {
    id: 'maven-signature-missing', area: 'Maven Central', list: 'central',
    title: 'The files are not signed',
    cause: 'Maven Central wants an `.asc` signature next to every file. At least one has none.',
    steps: [
      'Run maven-gpg-plugin in the release build, with the goal `sign`.',
      'If only one file is named, it was added after the signing. Sign last.',
    ],
    doc: CENTRAL_GPG, use: { guide: 'maven', at: 'files' },
    find: [['missing signature for file']],
  },
  {
    id: 'maven-signature-invalid', area: 'Maven Central', list: 'central',
    title: 'Maven Central cannot check the signature',
    cause: 'Maven Central does not find your public key, or the file changed after it was signed.',
    steps: [
      'Send your public key to a key server, for example `gpg --keyserver keyserver.ubuntu.com --send-keys YOUR_KEY_ID`.',
      'Wait a few minutes and try again.',
      'Check that no step changes the files after signing.',
    ],
    doc: CENTRAL_GPG, use: { guide: 'maven', at: 'setup' },
    find: [['invalid signature for file']],
  },
  {
    id: 'maven-exists', area: 'Maven Central', list: 'central',
    title: 'This version is already on Maven Central',
    cause: 'A version on Maven Central can never be changed or replaced.',
    steps: [
      'Raise the version in `pom.xml` and publish again.',
      'If a re-run caused this, nothing is broken: the version is already out.',
    ],
    doc: { label: 'Maven Central: can I change a component?', href: 'https://central.sonatype.org/faq/can-i-change-a-component/' }, use: { block: 'mavenPublish' },
    find: [['component with package url', 'already exists']],
  },
  {
    id: 'maven-javadoc-sources', area: 'Maven Central', list: 'central',
    title: 'The sources or the Javadoc file is missing',
    cause: 'Maven Central wants a `-sources.jar` and a `-javadoc.jar` for every jar.',
    steps: [
      'Add maven-source-plugin and maven-javadoc-plugin to the release build.',
      'If a module has no public classes, no Javadoc file is made. Then add a small one with a readme inside.',
    ],
    doc: CENTRAL_NEEDS, use: { guide: 'maven', at: 'files' },
    find: [['javadocs must be provided but not found'], ['sources must be provided but not found']],
  },
  {
    id: 'maven-pom', area: 'Maven Central', list: 'central',
    title: 'pom.xml is missing some fields',
    cause: 'Maven Central wants a name, description, url, license, developer and scm in every `pom.xml`.',
    steps: [
      'The log lists what is missing. Add it to `pom.xml`.',
      'With many modules, put it in the parent `pom.xml`. The name must be in each module.',
    ],
    doc: CENTRAL_NEEDS, use: { guide: 'maven', at: 'files' },
    find: [['project name is missing'], ['project description is missing'], ['project url is not defined'], ['license information is missing'], ['scm url is not defined'], ['developers information is missing']],
    near: ['pkg:maven', 'deployment', 'sonatype'],
  },
  {
    id: 'maven-namespace', area: 'Maven Central', list: 'central',
    title: 'You may not use this groupId',
    cause: 'The `groupId` is not a namespace that you proved is yours on central.sonatype.com.',
    steps: [
      'On central.sonatype.com open Namespaces and check that yours is verified.',
      'The `groupId` in `pom.xml` must be that namespace, or start with it. With GitHub it is `io.github.your-name`.',
    ],
    doc: { label: 'Maven Central: namespaces', href: 'https://central.sonatype.org/register/namespace/' }, use: { guide: 'maven', at: 'setup' },
    find: [["namespace '", "' is not allowed"]],
    near: ['maven', 'mvn ', 'sonatype', 'failed validation', 'must be provided but not found', 'missing signature for file', 'information is missing'],
  },
  {
    id: 'maven-gpg-key', area: 'Maven Central',
    title: 'The runner has no GPG key',
    cause: 'The signing step ran, but there was no private key on the runner. The secret may be empty or hold only the public key.',
    steps: [
      'Export the private key: `gpg --armor --export-secret-keys YOUR_KEY_ID`.',
      'Save the whole text as a secret, with the BEGIN and END lines.',
      'Check that the signing step gets this secret.',
    ],
    doc: CENTRAL_GPG, use: { guide: 'maven', at: 'setup' },
    find: [['gpg: no default secret key'], ['gpg: signing failed: no secret key']],
  },
  {
    id: 'maven-gpg-passphrase', area: 'Maven Central',
    title: 'GPG did not get the right passphrase',
    cause: 'GPG wanted to ask for the passphrase of the key, or got a wrong one. A runner has no screen to ask on.',
    steps: [
      'Save the passphrase as a secret and pass it as `MAVEN_GPG_PASSPHRASE`.',
      'Use maven-gpg-plugin 3.2 or newer. It reads that name and does not let GPG ask.',
      'With an older one, add `--pinentry-mode` and `loopback` to its `gpgArguments`.',
    ],
    doc: { label: 'maven-gpg-plugin', href: 'https://maven.apache.org/plugins/maven-gpg-plugin/usage.html' }, use: { guide: 'maven', at: 'setup' },
    find: [['gpg: signing failed: inappropriate ioctl for device'], ['gpg: signing failed: bad passphrase'], ['gpg: signing failed: no pinentry']],
  },

  // ---------- Go ----------
  {
    id: 'go-major-path', area: 'Go',
    title: 'The module path has no /v2',
    cause: 'From version 2 on, Go wants the major version at the end of the module path. The tag and the path in `go.mod` do not match.',
    steps: [
      'Change the first line of `go.mod` to `module github.com/you/project/v2`.',
      'Change the imports of your own packages the same way.',
      'Commit it and make a new tag. Do not move the old one.',
    ],
    doc: { label: 'Go: version 2 and later', href: 'https://go.dev/doc/modules/major-version' },
    source: GO_SRC + 'modfetch/coderepo.go', use: { guide: 'go', at: 'version' },
    find: [['module path must match major version'], ['module path includes a major version suffix, so major version must match'], ['go.mod has post-v', 'module path']],
  },
  {
    id: 'go-wrong-path', area: 'Go',
    title: 'The path in go.mod is another one',
    cause: 'The module was asked for with one path, but its `go.mod` says another. This happens after a rename or in a fork.',
    steps: [
      'Set the `module` line in `go.mod` to the address of the repository.',
      'Commit it and make a new tag.',
    ],
    doc: GO_REF, source: GO_SRC + 'modload/modfile.go', use: { guide: 'go', at: 'files' },
    find: [['module declares its path as:']],
  },
  {
    id: 'go-unknown-revision', area: 'Go',
    title: 'Go cannot find this version',
    cause: 'There is no tag with this name in the repository, or it was not pushed. The Go proxy also remembers for some minutes that a version was missing.',
    steps: [
      'Check that the tag is on GitHub. It must look like `v1.2.3`.',
      'For a module in a folder, the tag has the folder in front: `folder/v1.2.3`.',
      'If you just pushed it, wait up to 30 minutes and try again.',
    ],
    doc: GO_PUBLISH, use: { block: 'goPublish' },
    find: [['invalid version: unknown revision'], ['unknown revision v']],
  },
  {
    id: 'go-checksum', area: 'Go',
    title: 'The code of this version changed',
    cause: 'Go saved a checksum when the version first came out. The code is different now, most often because a tag was moved.',
    steps: [
      'Never move or reuse a tag. Make a new version, such as `v1.2.4`.',
      'If it is not your module, find out why it changed before you trust it.',
    ],
    doc: GO_REF, source: GO_SRC + 'modfetch/fetch.go', use: { block: 'goPublish' },
    find: [['verifying ', 'checksum mismatch']],
  },

  {
    id: 'go-not-public', area: 'Go',
    title: 'The public Go services cannot read this module',
    cause: 'This git error comes from a Go server, not from your runner. The Go proxy and the checksum database read only public repositories. This one is private, or the path is wrong.',
    steps: [
      'Compare the path in the log line with the address of the repository on GitHub, letter by letter.',
      'If everyone may use the module, make the repository public.',
      'If it is private, set `GOPRIVATE` to its path, such as `github.com/your-name/*`. Go then reads it straight from GitHub, so git needs a token that may read it.',
      'Do not change the checkout step for this: it cannot help.',
    ],
    doc: { label: 'Go: private modules', href: 'https://go.dev/ref/mod#private-modules' }, source: GO_SRC + 'web/api.go', use: { guide: 'go', at: 'files' },
    find: [["could not read username for 'https://"]], near: GO_SERVERS,
  },
  {
    id: 'go-no-login', area: 'Go',
    title: 'Go has no login for this module',
    cause: 'Go asked GitHub for a module, and git had no login. The module is private, or its path is wrong.',
    steps: [
      'Compare the path in the log line with the address of the repository on GitHub, letter by letter.',
      'If it is private, give git a token that may read that repository. The workflow token works only for its own repository.',
      'Also set `GOPRIVATE` to its path, such as `github.com/your-name/*`.',
    ],
    doc: { label: 'Go: private modules', href: 'https://go.dev/ref/mod#private-modules' }, source: GO_SRC + 'modfetch/codehost/git.go',
    find: [["could not read username for 'https://"]], near: GO_FETCH, notNear: GO_SERVERS,
  },

  // ---------- GitHub Actions ----------
  {
    id: 'gh-guide-secret', area: 'GitHub Actions',
    title: 'A secret of the publish workflow is missing',
    cause: 'You use a file from our guides, and the secret that the log line names is not there. Nothing was published.',
    steps: [
      'In your repository open Settings, then Environments, and open the environment that the log line names.',
      'Add the secret there with exactly this name.',
      'Run the failed job again.',
    ],
    doc: { label: 'GitHub: secrets', href: 'https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets' },
    find: [['add the ', ' secret to the ', ' environment. nothing was']],
  },
  {
    id: 'gh-not-accessible', area: 'GitHub Actions',
    title: 'The workflow token may not do this',
    cause: 'The step used the GitHub token of the run, and that token has no permission for this action. In a pull request from a fork the token can only read.',
    steps: [
      'Find what the step does, then give only that under `permissions` of the job: `contents: write` for releases, `pull-requests: write` for comments, `packages: write` for GitHub Packages.',
      'If the run came from a fork, do this step after the merge.',
    ],
    doc: GH_TOKEN, use: { block: 'start' },
    find: [['resource not accessible by integration']],
  },
  {
    id: 'gh-push-denied', area: 'GitHub Actions',
    title: 'The workflow may not push to the repository',
    cause: 'The run tried to push a commit or a tag, but its token can only read.',
    steps: [
      'Add `contents: write` under `permissions` of this job only.',
      'If it is a different repository: the workflow token works only for its own repository.',
    ],
    doc: GH_TOKEN, use: { guide: 'go', at: 'files' },
    find: [['remote: permission to ', 'denied to github-actions[bot]'], ['remote: write access to repository not granted']],
  },
  {
    id: 'gh-no-login', area: 'GitHub Actions',
    title: 'Git has no login for GitHub',
    cause: 'A git command needed a login. Either checkout ran with `persist-credentials: false`, or the repository is private and not this one.',
    steps: [
      'To push from this job, give git the token in this step only, or remove `persist-credentials: false` in this job.',
      'For another private repository, use a token that may read it.',
    ],
    doc: { label: 'The checkout action', href: 'https://github.com/actions/checkout' }, use: { block: 'checkout' },
    find: [["could not read username for 'https://github.com"]], notNear: [...GO_SERVERS, ...GO_FETCH],
  },
  {
    id: 'gh-push-protected', area: 'GitHub Actions',
    title: 'The branch is protected',
    cause: 'A rule of the repository does not allow this push. The lines after it say which rule.',
    steps: [
      'Let the workflow open a pull request instead of pushing to the branch.',
      'Or change the rule: Settings, then Rules or Branches.',
    ],
    doc: { label: 'GitHub: ruleset problems', href: 'https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/troubleshooting-rules' },
    find: [['gh006: protected branch update failed'], ['gh013: repository rule violations found', 'refs/heads/']],
  },
  {
    id: 'gh-tag-protected', area: 'GitHub Actions',
    title: 'A rule for tags stops this push',
    cause: 'A ruleset of the repository or the organization does not allow this tag. The lines after it say which rule. A pull request does not help: it cannot make a tag.',
    steps: [
      'Open Settings, then Rules, then Rulesets, and find the ruleset for tags.',
      'Check the tag name. If the rule should not be for this name, change the name pattern of the rule.',
      'If only the workflow may make these tags, add your own GitHub App to the bypass list of the ruleset, and push with a token of that app.',
    ],
    doc: { label: 'GitHub: ruleset problems', href: 'https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/troubleshooting-rules' },
    source: 'https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets',
    find: [['gh013: repository rule violations found', 'refs/tags/']],
  },
  {
    id: 'gh-pr-not-allowed', area: 'GitHub Actions',
    title: 'Workflows may not open pull requests here',
    cause: 'The step tried to open or approve a pull request with the workflow token. A setting of the repository or the organization does not allow that.',
    steps: [
      'Open Settings, then Actions, then General. Under "Workflow permissions", turn on "Allow GitHub Actions to create and approve pull requests".',
      'If you cannot change it there, the organization has turned it off. Ask an owner.',
      'The job also needs `pull-requests: write` under `permissions`.',
    ],
    doc: { label: 'GitHub: Actions settings', href: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository' },
    find: [['github actions is not permitted to create or approve pull requests']],
  },
  {
    id: 'gh-push-workflow-file', area: 'GitHub Actions',
    title: 'The workflow token cannot change workflow files',
    cause: 'The push has a change in `.github/workflows`. GitHub does not allow that with the token of the run.',
    steps: [
      'Leave workflow files out of this push.',
      'Or use a token of your own GitHub App that has the `workflows` permission.',
    ],
    doc: GH_TOKEN,
    find: [['refusing to allow a github app to create or update workflow']],
  },
  {
    id: 'gh-push-behind', area: 'GitHub Actions',
    title: 'The branch has newer commits',
    cause: 'Someone, or another run, pushed after this run started. Git does not write over their commits.',
    steps: [
      'Run the workflow again on the newest commit.',
      'Or run `git pull --rebase` just before `git push`.',
      'Add `concurrency` to the workflow so two runs do not push at the same time.',
    ],
    doc: { label: 'GitHub: push rejected', href: 'https://docs.github.com/en/get-started/using-git/dealing-with-non-fast-forward-errors' },
    source: 'https://github.com/git/git/blob/master/transport.c',
    find: [['! [rejected]', '(fetch first)'], ['! [rejected]', '(non-fast-forward)']],
  },
  {
    id: 'gh-tag-exists', area: 'GitHub Actions',
    title: 'The tag is already there',
    cause: 'The workflow tried to make a tag that exists. Most often the version was not raised, or the release already ran.',
    steps: [
      'Raise the version and run again.',
      'Do not move the old tag: people may already use it.',
    ],
    doc: { label: 'GitHub: releases', href: 'https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository' },
    source: 'https://github.com/git/git/blob/master/builtin/tag.c', use: { guide: 'go', at: 'version' },
    find: [["fatal: tag '", "' already exists"], ['! [rejected]', '(already exists)']],
  },
  {
    id: 'gh-action-not-found', area: 'GitHub Actions',
    title: 'GitHub cannot find this action or version',
    cause: 'The name after `uses:` is wrong, the version does not exist, or the action is in a private repository.',
    steps: [
      'Open `github.com/` with the name from the log line. Check the spelling.',
      'Look at its Tags and use a version that is there.',
      'In our builder, "Use an action" finds the exact commit for you.',
    ],
    doc: { label: 'GitHub: find actions', href: 'https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/find-and-customize-actions' }, use: { block: 'useAction' },
    find: [['unable to resolve action']],
  },
  {
    id: 'gh-action-file', area: 'GitHub Actions',
    title: 'There is no action in this folder',
    cause: 'GitHub looked for `action.yml` and did not find it. An action in your own repository needs the code first.',
    steps: [
      'For a `./` path, put the "Check out code" step before it. On github.com you can also write `$/` in place of `./`: that works without this step.',
      'For another repository, check the folder after its name.',
    ],
    doc: GH_SYNTAX, source: 'https://github.com/actions/runner/blob/main/src/Runner.Worker/ActionManager.cs', use: { block: 'checkout' },
    find: [["can't find 'action.yml', 'action.yaml' or 'dockerfile'"]],
  },
  {
    id: 'gh-invalid-workflow', area: 'GitHub Actions',
    title: 'The workflow file has a mistake',
    cause: 'GitHub cannot read the file, so no job started. The message gives the line.',
    steps: [
      'Look at that line: spaces at the start, a missing `:`, or a key that GitHub does not know.',
      'Use spaces, never tabs.',
      'Or paste the file in our checker: it shows the line.',
    ],
    doc: GH_SYNTAX, use: { page: 'check' },
    find: [['invalid workflow file']],
  },
  {
    id: 'gh-environment', area: 'GitHub Actions',
    title: 'This branch or tag may not use the environment',
    cause: 'The environment of the job allows only some branches or tags, and this one is not in the list. If the environment is for publishing, that is most often right: it stops a release from an unfinished branch.',
    steps: [
      'To publish, merge to the branch that is allowed (most often the default branch) and run the workflow there.',
      'If this job should not publish from this branch, change `on:` or `if:` so that it does not start here.',
      'Only if this branch or tag must publish: open Settings, then Environments, then the environment. Under "Deployment branches and tags", click "Add deployment branch or tag rule". Be careful: every workflow on that branch or tag can then use the secrets and the publish rights of this environment.',
    ],
    doc: GH_ENV,
    find: [['is not allowed to deploy to']],
  },
  {
    id: 'gh-oidc', area: 'GitHub Actions',
    title: 'The job has no `id-token: write`',
    cause: 'A step asked GitHub for an identity (OpenID Connect), but the job may not do that.',
    steps: [
      'Add `id-token: write` under `permissions` of this job.',
      'When you set `permissions`, all others are off. So also add `contents: read`.',
      'In a pull request from a fork this cannot work.',
    ],
    doc: GH_OIDC, source: 'https://github.com/actions/toolkit/blob/main/packages/core/src/oidc-utils.ts',
    find: [['unable to get actions_id_token_request_url env variable'], ['unable to get actions_id_token_request_token env variable']],
  },
  {
    id: 'gh-cache-lock', area: 'GitHub Actions',
    title: 'The setup step finds no lock file',
    cause: 'The cache of setup-node needs a lock file, such as `package-lock.json`. There is none in the main folder.',
    steps: [
      'Commit the lock file.',
      'If it is in another folder, set `cache-dependency-path` to it.',
      'Or turn the cache off: take `cache:` out of the setup step and set `package-manager-cache: false`.',
      'Check that "Check out code" runs before it.',
    ],
    doc: { label: 'The setup-node action', href: 'https://github.com/actions/setup-node' },
    source: 'https://github.com/actions/setup-node/blob/main/src/cache-restore.ts', use: { block: 'setupNode' },
    find: [['dependencies lock file is not found in']],
  },
  {
    id: 'gh-artifact', area: 'GitHub Actions',
    title: 'The files from the other job are not there',
    cause: 'This job wanted files from another job, but nothing was saved under this name in this run.',
    steps: [
      'Use the same `name` in upload-artifact and download-artifact.',
      'Check that the first job really saved the files, and that this job has it in `needs`.',
    ],
    doc: { label: 'GitHub: pass files between jobs', href: 'https://docs.github.com/en/actions/tutorials/store-and-share-data' },
    source: 'https://github.com/actions/toolkit/blob/main/packages/artifact/src/internal/find/get-artifact.ts',
    find: [['artifact not found for name']],
  },
  {
    id: 'gh-memory', area: 'GitHub Actions',
    title: 'The step was stopped, most likely out of memory',
    cause: 'Exit code 137 means the system killed the command. On a runner that is nearly always because the memory was full.',
    steps: [
      'Run fewer things at the same time, for example fewer test workers.',
      'For Node.js, set a limit: `NODE_OPTIONS: --max-old-space-size=4096`.',
      'Or use a bigger runner.',
    ],
    doc: GH_RUNNERS, use: { block: 'runCommand' },
    find: [['process completed with exit code 137']],
  },
  {
    id: 'gh-disk', area: 'GitHub Actions',
    title: 'The runner disk is full',
    cause: 'The job wrote more files than the runner has room for.',
    steps: [
      'Delete what you do not need before the big step, for example `docker system prune -af`.',
      'Split the work into more jobs: each job gets a new disk.',
    ],
    doc: GH_RUNNERS,
    find: [['no space left on device'], ['npm error code enospc']],
  },
  {
    id: 'gh-timeout', area: 'GitHub Actions',
    title: 'The job took too long',
    cause: 'The job or step reached its time limit, so GitHub stopped it. It may hang, or it needs more time.',
    steps: [
      'Look at the last lines before the stop: a command there may wait for an answer.',
      'If it only needs more time, raise `timeout-minutes`. The most on a GitHub runner is 6 hours.',
    ],
    doc: { label: 'GitHub: limits', href: 'https://docs.github.com/en/actions/reference/limits' },
    find: [['has exceeded the maximum execution time'], ["the action '", 'has timed out after']],
  },
  {
    id: 'gh-billing', area: 'GitHub Actions',
    title: 'GitHub did not start the job because of billing',
    cause: 'A payment failed, or the spending limit of the account is reached. Your workflow file is not the problem.',
    steps: [
      'Open the billing settings of the user or organization that owns the repository.',
      'Fix the payment or raise the budget, then run again.',
    ],
    doc: { label: 'GitHub: budgets', href: 'https://docs.github.com/en/billing/how-tos/set-up-budgets' },
    find: [['recent account payments have failed']],
  },
];
