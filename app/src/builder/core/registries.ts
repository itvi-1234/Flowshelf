// The registries that have a publish block: one entry each. An entry holds the names of the
// guide files and the few words that differ. Everything else (jobs, triggers, environment,
// secrets) is read from the guide files by blocks-data.ts, so it is not written here.
//
// To add one: put its files in guides/<id>/, add an entry here and its type in types.ts.
import type { Lang, PublishType } from './types.ts';

export interface RegistrySpec {
  type: PublishType;
  // The folder guides/<id>/, the start of its card file names and of its job ids (npm-build).
  id: string;
  // The registry's name, and the site where the user sets it up.
  name: string;
  site: string;
  title: string;
  icon: string;
  // The language of its packages, and what one of them is called.
  lang: Lang;
  unit: string;
  // short: one sentence for small cards. about: the whole story. summary: a few words.
  short: string;
  about: string;
  summary: string;
  // What to do once, before the first run, and the heading on the guide page (its id) with the steps.
  once: string;
  setup: string;
  // The file names in the guide folder.
  workflow: string;
  script: string;
  // The jobs the workflow must have, in order, and what each one does, after 'GitHub will '.
  jobs: ReadonlyArray<{ id: string; does: string }>;
  // What a run did when its last job passed: one word. done: what a run would do, and what must be
  // set up for it, for the end of a preview.
  did: string;
  done: string;
  // The workflow has an env: for all its jobs. The builder puts it on the jobs of the block.
  env?: boolean;
  // Guide files that go inside a file the user already has.
  inside?: ReadonlyArray<{ file: string; into: string }>;
}

export const REGISTRIES: readonly RegistrySpec[] = [
  {
    type: 'npmPublish', id: 'npm', name: 'npm', site: 'npmjs.com', title: 'Publish to npm', icon: 'npm', lang: 'node', unit: 'package',
    short: 'Builds your packages, then publishes new versions to npm.',
    about: 'The two jobs from the npm guide: build and pack every package, then publish new versions with trusted publishing (no token). A package that is not on npm yet needs a stage-only token, and waits until someone approves it.',
    summary: 'build, then publish',
    once: 'Set up npmjs.com and GitHub once.',
    setup: 'token', workflow: 'npm-publish.yml', script: 'npm-packages.mjs',
    jobs: [
      { id: 'build', does: 'get your code, build it, and pack every package with a new version.' },
      { id: 'publish', does: 'take the packed files and publish the new versions to npm. A package that is not on npm yet waits for your approval on npmjs.com.' },
    ],
    did: 'published', done: 'New versions would be published to npm, if npmjs.com and GitHub are set up. A package that is new there is only staged: it waits for your approval.',
  },
  {
    type: 'pypiPublish', id: 'pypi', name: 'PyPI', site: 'pypi.org', title: 'Publish to PyPI', icon: 'pypi', lang: 'python', unit: 'package',
    short: 'Builds your Python packages, then publishes new versions to PyPI.',
    about: 'The two jobs from the PyPI guide: build and check every package, then publish new versions with trusted publishing (no token). Add a trusted publisher on pypi.org first. For pure Python packages.',
    summary: 'build, then publish',
    once: 'Set up pypi.org and GitHub once.',
    setup: 'setup', workflow: 'pypi-publish.yml', script: 'pypi-packages.py',
    jobs: [
      { id: 'build', does: 'get your code, then build and check every package with a new version.' },
      { id: 'publish', does: 'take the built files and upload the new versions to PyPI.' },
    ],
    did: 'published', done: 'New versions would be published to PyPI, if pypi.org and GitHub are set up.',
  },
  {
    type: 'mavenPublish', id: 'maven', name: 'Maven Central', site: 'central.sonatype.com', title: 'Publish to Maven Central', icon: 'maven', lang: 'java', unit: 'project',
    short: 'Builds your project, then signs new versions and uploads them to Maven Central.',
    about: 'The two jobs from the Maven guide: build and test, then sign new versions and upload them to the Central Portal. They wait there until you press Publish. Your pom.xml needs the release profile too.',
    summary: 'build, then sign and upload',
    once: 'Set up central.sonatype.com, your signing key and GitHub once.',
    setup: 'setup', workflow: 'maven-publish.yml', script: 'maven-packages.py',
    jobs: [
      { id: 'build', does: 'get your code, then build and test every build with a new version.' },
      { id: 'publish', does: 'sign the new versions and upload them to the Central Portal. They wait there until you press Publish.' },
    ],
    did: 'uploaded', done: 'New versions would be uploaded to the Central Portal, if central.sonatype.com, your signing key and GitHub are set up. Then press Publish there.',
    env: true,
    inside: [{ file: 'maven-release-profile.xml', into: 'pom.xml' }],
  },
  {
    type: 'cratesPublish', id: 'crates', name: 'crates.io', site: 'crates.io', title: 'Publish to crates.io', icon: 'crates', lang: 'rust', unit: 'crate',
    short: 'Builds your crates, then publishes new versions to crates.io.',
    about: 'The two jobs from the crates.io guide: package and build every crate, then publish new versions with trusted publishing (no token). A crate that is not on crates.io yet needs a token for its first release.',
    summary: 'build, then publish',
    once: 'Set up crates.io and GitHub once.',
    setup: 'token', workflow: 'crates-publish.yml', script: 'crates-packages.py',
    jobs: [
      { id: 'build', does: 'get your code, then package and build every crate with a new version.' },
      { id: 'publish', does: 'publish the new versions to crates.io. A crate that is not on crates.io yet uses your token.' },
    ],
    did: 'published', done: 'New versions would be published to crates.io, if crates.io and GitHub are set up. A crate that is new there needs your token.',
  },
  {
    type: 'goPublish', id: 'go', name: 'Go', site: 'pkg.go.dev', title: 'Publish Go modules', icon: 'gomod', lang: 'go', unit: 'module',
    short: 'Tests your Go modules, then tags new versions and publishes them.',
    about: 'The two jobs from the Go guide: build and test every module with a new version in its VERSION file, then push a git tag for it and ask proxy.golang.org to fetch it. No account and no token. For public repositories.',
    summary: 'test, then tag',
    once: 'Add a VERSION file next to each go.mod you want to publish. No account to set up.',
    setup: 'version', workflow: 'go-release.yml', script: 'go-modules.py',
    jobs: [
      { id: 'build', does: 'get your code, then build and test every module with a new version in its VERSION file.' },
      { id: 'tag', does: 'push a git tag for each new version, then ask proxy.golang.org to fetch it.' },
    ],
    did: 'published', done: 'New versions would be tagged, and proxy.golang.org asked to fetch them.',
  },
];

const TYPES: ReadonlySet<unknown> = new Set(REGISTRIES.map((r) => r.type));

// Is this block type one that publishes to a registry?
export function isPublish(type: unknown): type is PublishType { return TYPES.has(type); }

// Two publish blocks of different registries in one workflow. (Two of the same: see publishOnce.)
export const PUBLISH_ONE = 'Use one publish block per workflow. Make a second workflow for the other registry.';
