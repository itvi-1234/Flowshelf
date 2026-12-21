// What to set up once for each registry, outside of the files. The steps are the ones of the
// guide pages (src/pages/guides), with the values of this workflow. The names of fields and buttons
// were read on 2026-12-21 in docs.npmjs.com/trusted-publishers, docs.pypi.org/trusted-publishers,
// crates.io/docs/trusted-publishing, central.sonatype.org/publish, go.dev/doc/modules/publishing
// and docs.github.com (environments).
import type { Repo } from '../../lib/repo.ts';
import type { RegistryData } from '../core/blocks-data.ts';
import type { PublishType } from '../core/types.ts';
import type { CheckField, CheckItem, CheckLink } from './checklist.ts';

// repo: null when it is not known. page: its address on GitHub, or ''. fileName: the workflow file.
// branch: the default branch, or '' when it is not known.
export interface Setup { r: RegistryData; repo: Repo | null; page: string; fileName: string; branch: string }

const RULESETS = 'https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets';
const NEW_LINE = 'In your repo: Settings, then Environments, then New environment.';
function who(s: Setup): string { return s.repo ? s.repo.owner + '/' + s.repo.repo : ''; }

// The environment on GitHub. hints: what goes into each secret.
function environment(s: Setup, hints: Readonly<Record<string, string>>): CheckItem[] {
  const { r, page } = s, n = r.secrets.length;
  if (!r.environment) return [];
  const links = (label: string, href: string): CheckLink[] => [...(page ? [{ label: 'Open the environments of ' + s.repo!.repo, href: page + '/settings/environments' }] : []), { label, href }];
  return [{
    id: r.id + '-env:' + r.environment, title: 'Add the environment on GitHub',
    why: 'The publish job runs in it.' + (n ? ' It also keeps the ' + (n > 1 ? n + ' secrets' : r.name + ' token') + '.' : '') + ' With a free GitHub plan, environments work only in public repos.',
    steps: [
      NEW_LINE, 'Type the name and click Configure environment.',
      ...(n === 1 ? ['Click Add environment secret. Paste the ' + r.name + ' token as the value. Click Add secret.'] : n ? ['Click Add environment secret for each secret below. Copy its name, paste its value, click Add secret.'] : []),
    ],
    fields: [{ label: 'Name', value: r.environment }, ...r.secrets.map((name): CheckField => ({ label: 'Secret name', value: name, ...(hints[name] ? { hint: hints[name] } : {}) }))],
    links: links('GitHub docs: environments', 'https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments'),
  }, {
    id: r.id + '-branch:' + r.environment + ':' + s.branch, title: 'Let only your default branch use the environment',
    why: 'Without this, anyone who can push a branch can change the workflow there and publish from it. The check in the file does not stop that. Private repos need GitHub Pro, Team or Enterprise for this rule.',
    steps: [
      'Open the environment ' + r.environment + '. Under Deployment branches and tags, pick Selected branches and tags.',
      'Click Add deployment branch or tag rule. Ref type: Branch. Type the name of your default branch. Click Add rule.',
      'If you want, also select Required reviewers, add people and click Save protection rules. Then each release waits until one of them approves it. In private repos this needs GitHub Enterprise.',
      'Whoever can push to your default branch can still publish. If that is too many people, add a ruleset for that branch that asks for a pull request.',
    ],
    fields: [{ label: 'Branch', value: s.branch, hint: s.branch ? 'Check that this is your default branch.' : 'Your default branch, for example main.' }],
    links: [
      ...links('GitHub docs: branch rules', 'https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#deployment-branches-and-tags'),
      { label: 'GitHub docs: rulesets', href: RULESETS },
    ],
  }];
}
// The fields of a trusted publisher, with the names that the registry gives them.
function publisher(s: Setup, owner: string, repo: string, file: string, env: string): CheckField[] {
  return [
    { label: owner, value: s.repo?.owner ?? '', hint: s.repo ? '' : 'The owner of your GitHub repo.' },
    { label: repo, value: s.repo?.repo ?? '', hint: s.repo ? '' : 'The name of your GitHub repo.' },
    { label: file, value: s.fileName, hint: 'Only the file name, not the folder.' },
    ...(s.r.environment ? [{ label: env, value: s.r.environment }] : []),
  ];
}
// Changes with the values, so an old tick does not stay on new ones.
function trustId(s: Setup, name: string): string { return [s.r.id + '-' + name, who(s), s.fileName, s.r.environment].join(':'); }

function npm(s: Setup): CheckItem[] {
  return [
    {
      id: 'npm-token', title: 'Make a stage-only token on npmjs.com',
      why: 'Only used for a package that is not on npm yet. It can stage a new package, but never publish one by itself. Until you approve it, npm shows a placeholder version, 0.0.0-stage.',
      steps: [
        'Click your profile picture, then Access Tokens, then Generate New Token.',
        'Leave Bypass two-factor authentication unticked.',
        'Permissions: Read and write (stage only).',
        'Select Packages: Only select packages and scopes, then pick your scope. For a new package without a scope, All Packages.',
        'Expiration: pick a date. Click Generate Token and copy it.',
      ],
      fields: [{ label: 'Token name', value: 'github-stage', hint: 'Any name works.' }],
      links: [{ label: 'npm docs: tokens', href: 'https://docs.npmjs.com/creating-and-viewing-access-tokens' }],
    },
    ...environment(s, {}),
    {
      id: 'npm-repository:' + who(s), title: 'Name the repo in package.json',
      why: 'npm refuses the publish when repository.url in package.json is not this GitHub repo. Upper and lower case count.',
      fields: [{ label: 'repository.url', value: s.page ? 'git+' + s.page + '.git' : '', hint: s.page ? '' : 'The address of your repo.' }],
    },
    {
      id: 'npm-first', after: true, title: 'Approve the first release on npmjs.com',
      why: 'Only for a package that is not on npm yet. The run stages it, and it waits for you.',
      steps: ['After the merge, open npmjs.com. Click your profile picture, then Staged Packages.', 'Click Approve. npm asks for your two-factor login.'],
      links: [{ label: 'npm docs: staged publishing', href: 'https://docs.npmjs.com/staged-publishing' }],
    },
    {
      id: trustId(s, 'trust'), title: 'Add the trusted publisher on npmjs.com',
      why: 'For each package that is already on npm: do it before you merge. For a new package: after its first release. Then publish within 2 days. After that the setting expires: delete it and add it again. The publishing card on your pull request has a command that does the same.',
      steps: [
        'Open the settings of the package on npmjs.com and find Trusted Publisher.',
        'Under Select your publisher, click GitHub Actions.',
        'Fill in the fields below. Upper and lower case count.',
        'Under Allowed actions, also allow npm publish.',
      ],
      fields: publisher(s, 'Organization or user', 'Repository', 'Workflow filename', 'Environment name'),
      links: [{ label: 'npm docs: trusted publishing', href: 'https://docs.npmjs.com/trusted-publishers#configuring-trusted-publishing' }],
    },
  ];
}

function pypi(s: Setup): CheckItem[] {
  const fields = publisher(s, 'Owner', 'Repository name', 'Workflow name', 'Environment name');
  return [
    ...environment(s, {}),
    {
      id: trustId(s, 'pending'), title: 'New project: add a pending publisher on pypi.org',
      why: 'Only for a project that is not on PyPI yet. Do it before you merge: the first upload makes the project. It does not keep the name for you until then.',
      steps: [
        'In your account sidebar, click Publishing. Pick GitHub.',
        'Fill in the fields below and click Add.',
        'One new project per run. With more than one, add the first, merge, then add the next one and run the workflow by hand with Dry run unticked.',
      ],
      fields: [{ label: 'PyPI Project Name', value: '', hint: 'The name in your pyproject.toml.' }, ...fields],
      links: [
        { label: 'Open Publishing on pypi.org', href: 'https://pypi.org/manage/account/publishing/' },
        { label: 'PyPI docs: pending publishers', href: 'https://docs.pypi.org/trusted-publishers/creating-a-project-through-oidc/' },
      ],
    },
    {
      id: trustId(s, 'trust'), title: 'Project on PyPI: add the trusted publisher',
      why: 'For each project that is already on PyPI. A project that you made with a pending publisher has it already.',
      steps: ['Open Your projects, then Manage on the project, then Publishing. Pick GitHub.', 'Fill in the fields below and click Add.'],
      fields,
      links: [
        { label: 'Open your projects on pypi.org', href: 'https://pypi.org/manage/projects/' },
        { label: 'PyPI docs: trusted publishers', href: 'https://docs.pypi.org/trusted-publishers/adding-a-publisher/' },
      ],
    },
  ];
}

function crates(s: Setup): CheckItem[] {
  return [
    {
      id: 'crates-token', title: 'New crate: make a token on crates.io',
      why: 'Only used for the first release of a crate that is not on crates.io yet.',
      steps: [
        'Log in with GitHub. In Account Settings, add and verify your email address.',
        'Click API Tokens, then New Token. Pick an expiration.',
        'Scopes: tick only publish-new.',
        'Crates: click Add pattern and enter the name of the crate, or a start with *, such as mycrate*.',
        'Click Generate Token and copy it. It is shown only once.',
      ],
      fields: [{ label: 'Name', value: 'github-first-release', hint: 'Any name works.' }],
      links: [{ label: 'Open your tokens on crates.io', href: 'https://crates.io/settings/tokens' }, { label: 'Cargo docs: publishing', href: 'https://doc.rust-lang.org/cargo/reference/publishing.html' }],
    },
    ...environment(s, {}),
    {
      id: 'crates-fields', title: 'Fill in Cargo.toml',
      why: 'crates.io refuses a crate without a description, or without a license or license-file.',
      links: [{ label: 'Cargo docs: the manifest', href: 'https://doc.rust-lang.org/cargo/reference/manifest.html' }],
    },
    {
      id: trustId(s, 'trust'), title: 'Add the trusted publisher on crates.io',
      why: 'For each crate that is already on crates.io: do it before you merge. For a new crate: after its first release, as the next one needs it.',
      steps: ['Open the crate on crates.io, then Settings, then Trusted Publishing. Click Add and pick GitHub.', 'Fill in the fields below and save.'],
      fields: publisher(s, 'Repository owner', 'Repository name', 'Workflow filename', 'Environment name'),
      links: [{ label: 'crates.io docs: trusted publishing', href: 'https://crates.io/docs/trusted-publishing' }],
    },
  ];
}

const AUTO = /^ *AUTO_PUBLISH: *'?(\w+)/m;
function maven(s: Setup): CheckItem[] {
  // Both files hold AUTO_PUBLISH and must say the same.
  const cards = s.r.files.filter((f) => AUTO.test(f.text)).map((f) => f.path.split('/').pop()!);
  return [
    {
      id: 'maven-pom', title: 'Fill in pom.xml',
      why: 'Maven Central asks for these in each pom.xml, and the workflow stops when one is missing. A module gets all but the name from its parent.',
      steps: ['Add name, description, url, licenses, developers and scm (url, connection and developerConnection).', 'Use a version without -SNAPSHOT to release. The workflow skips SNAPSHOT versions.'],
      links: [{ label: 'Maven Central: what a release needs', href: 'https://central.sonatype.org/publish/requirements/' }],
    },
    {
      id: 'maven-namespace', title: 'Check your namespace on central.sonatype.com',
      why: 'The start of your groupId must be yours.',
      steps: [
        'Sign in. Click your username (top right), then View Namespaces. It must be there and show Verified.',
        'Signed in with GitHub? io.github.<your username> is often there already.',
        'To add a domain: click Add Namespace, enter it, click Submit. Add the Verification Key as a DNS TXT record on the domain. Then click Verify Namespace and Confirm.',
      ],
      links: [{ label: 'Maven Central: namespaces', href: 'https://central.sonatype.org/register/namespace/' }],
    },
    {
      id: 'maven-token', title: 'Make a user token on central.sonatype.com',
      steps: ['Open the page below and click Generate User Token. Pick a name and an expiration.', 'Copy the username and the password. They are shown only once.'],
      links: [{ label: 'Open the user tokens', href: 'https://central.sonatype.com/usertoken' }, { label: 'Maven Central: tokens', href: 'https://central.sonatype.org/publish/generate-portal-token/' }],
    },
    {
      id: 'maven-key', title: 'Make a signing key on your computer',
      why: 'Maven Central takes only signed files. It checks them with the public half of your key, so that goes to a key server.',
      steps: ['Run the four commands in this order. Put the id from the second one in place of KEYID.', 'The last one prints the private key. Copy every line, with the BEGIN and END lines.'],
      fields: [
        { label: 'Make a key', value: 'gpg --gen-key' }, { label: 'Find its id', value: 'gpg --list-keys' },
        { label: 'Send the public half', value: 'gpg --keyserver keyserver.ubuntu.com --send-keys KEYID' }, { label: 'Print the private key', value: 'gpg --armor --export-secret-keys KEYID' },
      ],
      links: [{ label: 'Maven Central: GPG keys', href: 'https://central.sonatype.org/publish/requirements/gpg/' }],
    },
    ...environment(s, {
      MAVEN_CENTRAL_USERNAME: 'The username of the user token.', MAVEN_CENTRAL_PASSWORD: 'The password of the user token.',
      MAVEN_GPG_KEY: 'The private key, every line.', MAVEN_GPG_PASSPHRASE: 'The passphrase of the key.',
    }),
    {
      id: 'maven-press:' + s.fileName, after: true, title: 'After each release: press Publish',
      why: 'The workflow only uploads. The version is not on Maven Central until you press Publish.',
      steps: [
        'Open the page below, find the upload and press Publish. After that it can never be changed.',
        'To skip this step, set AUTO_PUBLISH to \'true\' in ' + [s.fileName, ...cards].join(' and in ') + '. It must be the same in both.',
        'When a job fails after the upload, the next push can upload the same version again. Then publish only one of the two.',
      ],
      links: [{ label: 'Open your uploads', href: 'https://central.sonatype.com/publishing/deployments' }, { label: 'Maven Central: publishing', href: 'https://central.sonatype.org/publish/publish-portal-guide/' }],
    },
  ];
}

function go(s: Setup): CheckItem[] {
  return [
    {
      id: 'go-version', title: 'Add a VERSION file',
      why: 'A Go version is a git tag, and the workflow pushes the tag for you. A module without a VERSION file is never tagged. No account and no token.',
      steps: ['Next to each go.mod you want to publish, add a file named VERSION with one line.', 'To release, raise the version in it and merge. Do not make the tag yourself.'],
      fields: [{ label: 'File name', value: 'VERSION' }, { label: 'Text', value: 'v0.1.0', hint: 'An example. It starts with v. Use a higher one than your last tag.' }],
      links: [{ label: 'Go docs: publishing a module', href: 'https://go.dev/doc/modules/publishing' }],
    },
    {
      id: 'go-path:' + who(s), title: 'Check the module path in go.mod',
      why: 'It is the address people type to get your module, so it must be this repo.',
      steps: ['For a module in a folder, add the folder at the end.', 'From v2.0.0 on, the path ends with the major version, such as /v2.'],
      fields: [{ label: 'module', value: s.repo ? 'github.com/' + who(s) : '', hint: s.repo ? 'Your own domain also works, if it points to this repo.' : 'The address of your repo, without https://.' }],
      links: [{ label: 'Go docs: major versions', href: 'https://go.dev/doc/modules/major-version' }],
    },
    {
      id: 'go-access', title: 'Check who can push to the repo',
      why: 'Go has no token and no environment to limit. A version is a git tag, and everyone with write access can push one. So write access is what protects your releases.',
      steps: ['In your repo: Settings, then Collaborators & teams (or Collaborators).', 'Give write access only to people who may release.'],
      links: [...(s.page ? [{ label: 'Open the access page of ' + s.repo!.repo, href: s.page + '/settings/access' }] : []), { label: 'GitHub docs: access', href: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/managing-teams-and-people-with-access-to-your-repository' }],
    },
    {
      id: 'go-public', title: 'Make the repo public, with a license',
      why: 'proxy.golang.org cannot get a private module. Without a LICENSE file, pkg.go.dev shows only a part of your docs.',
      links: [{ label: 'pkg.go.dev: licenses', href: 'https://pkg.go.dev/license-policy' }],
    },
  ];
}

const SETUP: Readonly<Record<PublishType, (s: Setup) => CheckItem[]>> = { npmPublish: npm, pypiPublish: pypi, mavenPublish: maven, cratesPublish: crates, goPublish: go };
export function setupOf(s: Setup): CheckItem[] { return SETUP[s.r.type](s); }

// How to put a guide file inside a file the user has, by the name of that file.
const INSIDE: Readonly<Record<string, string[]>> = {
  'pom.xml': [
    'Paste it into the pom.xml of each build you publish, inside <project>.',
    'If the pom.xml already has <profiles>, paste only the <profile> part.',
    'With modules, put it in the top pom.xml: modules that have it as their parent get it too.',
  ],
};
export function insideSteps(into: string): string[] { return INSIDE[into] ?? ['Paste it into your ' + into + '.']; }
