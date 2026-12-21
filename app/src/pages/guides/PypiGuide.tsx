import { FileTabs } from '../../components/FileTabs.tsx';
import type { GuideFile } from '../../components/FileTabs.tsx';
import { ReleaseFlow } from '../../components/ReleaseFlow.tsx';
import { Step } from '../../components/Step.tsx';
import { GuidePage } from '../GuidePage.tsx';
import type { Source } from '../GuidePage.tsx';
import { AddFiles, BranchRule, MergeNow, WhyBranchRule } from './parts.tsx';
// The code comes from the files people download, so the page and the download are always the same.
import publishFile from '../../../../guides/pypi/pypi-publish.yml?raw';
import cardFile from '../../../../guides/pypi/pypi-setup-card.yml?raw';
import commentFile from '../../../../guides/pypi/pypi-setup-card-comment.yml?raw';
import scriptFile from '../../../../guides/pypi/pypi-packages.py?raw';

const STEPS = [
  { id: 'files', label: '1. Add the files' },
  { id: 'setup', label: '2. Set up once' },
  { id: 'flow', label: 'How a release goes' },
];

const FILES: GuideFile[] = [
  { id: 'publish', source: 'pypi/pypi-publish.yml', label: '.github/workflows/pypi-publish.yml', lang: 'yaml', code: publishFile },
  { id: 'card', source: 'pypi/pypi-setup-card.yml', label: '.github/workflows/pypi-setup-card.yml', lang: 'yaml', code: cardFile },
  { id: 'comment', source: 'pypi/pypi-setup-card-comment.yml', label: '.github/workflows/pypi-setup-card-comment.yml', lang: 'yaml', code: commentFile },
  { id: 'script', source: 'pypi/pypi-packages.py', label: '.github/scripts/pypi-packages.py', lang: 'py', code: scriptFile },
];

const SOURCES: Source[] = [
  { href: 'https://docs.pypi.org/trusted-publishers/creating-a-project-through-oidc/', label: 'pending publishers' },
  { href: 'https://docs.pypi.org/trusted-publishers/adding-a-publisher/', label: 'adding a trusted publisher' },
  { href: 'https://docs.pypi.org/trusted-publishers/using-a-publisher/', label: 'using a trusted publisher' },
  { href: 'https://docs.pypi.org/api/integrity/', label: 'integrity API' },
  { href: 'https://github.com/pypa/gh-action-pypi-publish', label: 'pypi-publish action' },
  { href: 'https://pypi.org/classifiers/', label: 'classifiers' },
  { href: 'https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments', label: 'GitHub environments' },
  { href: 'https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow', label: 'manual runs' },
  { href: 'https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows', label: 'workflow_run' },
];

export function PypiGuide() {
  return (
    <GuidePage
      registry="pypi"
      name="PyPI"
      title="Publish to PyPI"
      lead="Copy four files, add a trusted publisher, merge. No token."
      steps={STEPS}
      sources={SOURCES}
      checked="2026-12-19"
    >
      <Step id="files" num={1} title="Add the files">
        <AddFiles what="these four files" workflow="pypi-publish.yml" />
        <FileTabs files={FILES} />
      </Step>

      <Step id="setup" num={2} title="Set up once">
        <p>No token. PyPI trusts the publish workflow instead. The card on your pull request shows these values too.</p>
        <h3>On GitHub, in your repository</h3>
        <ol>
          <li><strong>Settings</strong>, then <strong>Environments</strong>, then <strong>New environment</strong>. Name it <code>pypi</code> and click <strong>Configure environment</strong>.</li>
          <BranchRule />
        </ol>
        <WhyBranchRule />
        <h3>On pypi.org, for a new project</h3>
        <ol>
          <li>In your account sidebar, click <strong>Publishing</strong>. Pick <strong>GitHub</strong>.</li>
          <li><strong>PyPI Project Name</strong>: the name in your <code>pyproject.toml</code>. <strong>Owner</strong>: your GitHub user or organization. <strong>Repository name</strong>: your repository.</li>
          <li><strong>Workflow name</strong>: <code>pypi-publish.yml</code>, or the name you gave the file. <strong>Environment name</strong>: <code>pypi</code>. Click <strong>Add</strong>.</li>
        </ol>
        <p>One new project per run. With more than one, add the pending publisher for the first, merge, then add the next and run the workflow again.</p>
        <h3>On pypi.org, for a project that is already there</h3>
        <ol>
          <li><strong>Your projects</strong>, then <strong>Manage</strong> on the project, then <strong>Publishing</strong>. Pick <strong>GitHub</strong>.</li>
          <li>The same values, without the project name. Click <strong>Add</strong>.</li>
        </ol>
        <MergeNow />
      </Step>

      <ReleaseFlow
        start={[
          { icon: 'pullRequest', who: 'You', title: 'Open a pull request', note: 'New package or version bump' },
          { icon: 'card', who: 'CI', title: 'The publishing card shows up', note: 'It says which path each package takes' },
        ]}
        branches={[
          {
            title: 'First release',
            nodes: [
              { icon: 'key', who: 'You', title: 'Add a pending publisher', note: 'pypi.org: your account → Publishing, values from the card' },
              { icon: 'merge', who: 'CI', title: 'Merge', note: 'The first upload creates the project' },
            ],
          },
          {
            title: 'Next release',
            nodes: [
              { icon: 'shield', who: 'You', title: 'Add a trusted publisher', note: 'Your projects → Manage → Publishing. Skip if it is there' },
              { icon: 'merge', who: 'CI', title: 'Merge', note: 'CI builds, checks and uploads' },
            ],
          },
        ]}
        end={{ icon: 'package', who: 'CI', title: 'Published', note: 'Every later merge publishes by itself, no token. Run by hand: Actions → Publish to PyPI → Run workflow, untick Dry run' }}
      />
    </GuidePage>
  );
}
