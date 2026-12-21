import { FileTabs } from '../../components/FileTabs.tsx';
import type { GuideFile } from '../../components/FileTabs.tsx';
import { ReleaseFlow } from '../../components/ReleaseFlow.tsx';
import { Step } from '../../components/Step.tsx';
import { GuidePage } from '../GuidePage.tsx';
import type { Source } from '../GuidePage.tsx';
import { AddFiles, MergeNow } from './parts.tsx';
// The code comes from the files people download, so the page and the download are always the same.
import publishFile from '../../../../guides/go/go-release.yml?raw';
import cardFile from '../../../../guides/go/go-setup-card.yml?raw';
import commentFile from '../../../../guides/go/go-setup-card-comment.yml?raw';
import scriptFile from '../../../../guides/go/go-modules.py?raw';

const STEPS = [
  { id: 'files', label: '1. Add the files' },
  { id: 'version', label: '2. Add a VERSION file' },
  { id: 'flow', label: 'How a release goes' },
];

const FILES: GuideFile[] = [
  { id: 'publish', source: 'go/go-release.yml', label: '.github/workflows/go-release.yml', lang: 'yaml', code: publishFile },
  { id: 'card', source: 'go/go-setup-card.yml', label: '.github/workflows/go-setup-card.yml', lang: 'yaml', code: cardFile },
  { id: 'comment', source: 'go/go-setup-card-comment.yml', label: '.github/workflows/go-setup-card-comment.yml', lang: 'yaml', code: commentFile },
  { id: 'script', source: 'go/go-modules.py', label: '.github/scripts/go-modules.py', lang: 'py', code: scriptFile },
];

const SOURCES: Source[] = [
  { href: 'https://go.dev/doc/modules/publishing', label: 'publishing a module' },
  { href: 'https://go.dev/doc/modules/managing-source', label: 'tags in subfolders' },
  { href: 'https://go.dev/ref/mod#major-version-suffixes', label: 'major version suffixes' },
  { href: 'https://go.dev/ref/mod#go-mod-file-retract', label: 'retract' },
  { href: 'https://proxy.golang.org/', label: 'proxy.golang.org' },
  { href: 'https://pkg.go.dev/about', label: 'pkg.go.dev' },
  { href: 'https://pkg.go.dev/license-policy', label: 'license policy' },
  { href: 'https://docs.github.com/en/actions/concepts/security/github_token', label: 'GITHUB_TOKEN' },
  { href: 'https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow', label: 'manual runs' },
  { href: 'https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows', label: 'workflow_run' },
];

export function GoGuide() {
  return (
    <GuidePage
      registry="go"
      name="Go"
      title="Publish Go modules"
      lead="Copy four files, add a VERSION file, merge. CI tags the version and publishes it."
      steps={STEPS}
      sources={SOURCES}
      checked="2026-12-19"
    >
      <Step id="files" num={1} title="Add the files">
        <AddFiles what="these four files" workflow="go-release.yml" />
        <FileTabs files={FILES} />
      </Step>

      <Step id="version" num={2} title="Add a VERSION file">
        <p>No account and no token. A Go version is a git tag, and CI pushes it.</p>
        <ol>
          <li>Next to each <code>go.mod</code> you want to publish, add a file named <code>VERSION</code> with one line, for example <code>v0.1.0</code>. A module without one is never tagged.</li>
          <li>For <code>v2.0.0</code> and later, the module path in <code>go.mod</code> ends with the major version, for example <code>example.com/mod/v2</code>.</li>
          <li>Add a <code>LICENSE</code> file. Without one, pkg.go.dev shows only limited information.</li>
          <li>The repository must be public. proxy.golang.org can't download a private module.</li>
        </ol>
        <h3>Who can release</h3>
        <p>
          There is no token and no environment to protect here. Everyone with write access to the repository can push a tag, and a tag is a version. So give write
          access only to people who may release: <strong>Settings</strong>, then <strong>Collaborators &amp; teams</strong>. <a href="https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/managing-teams-and-people-with-access-to-your-repository">GitHub docs</a>
        </p>
        <MergeNow />
      </Step>

      <ReleaseFlow
        start={[
          { icon: 'pullRequest', who: 'You', title: 'Open a pull request', note: 'Change the version in VERSION' },
          { icon: 'card', who: 'CI', title: 'The release card shows up', note: 'The tag each module gets, and what to fix' },
          { icon: 'merge', who: 'You', title: 'Merge', note: 'Into your default branch' },
          {
            icon: 'tag',
            who: 'CI',
            title: 'Test and tag',
            note: <>Build, vet and test, then push the tag, for example <code>pkg/client/v1.2.0</code></>,
          },
        ]}
        end={{
          icon: 'package',
          who: 'CI',
          title: 'Published',
          note: <>CI asks proxy.golang.org for it, so <code>go get</code> and pkg.go.dev see it. It can't be changed after that. Run by hand: Actions → Publish Go modules → Run workflow, untick Dry run</>,
        }}
      />
    </GuidePage>
  );
}
