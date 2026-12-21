import { FileTabs } from '../../components/FileTabs.tsx';
import type { GuideFile } from '../../components/FileTabs.tsx';
import { ReleaseFlow } from '../../components/ReleaseFlow.tsx';
import { Step } from '../../components/Step.tsx';
import { GuidePage } from '../GuidePage.tsx';
import type { Source } from '../GuidePage.tsx';
import { AddFiles, BranchRule, MergeNow, WhyBranchRule } from './parts.tsx';
// The code comes from the files people download, so the page and the download are always the same.
import publishFile from '../../../../guides/npm/npm-publish.yml?raw';
import cardFile from '../../../../guides/npm/npm-setup-card.yml?raw';
import commentFile from '../../../../guides/npm/npm-setup-card-comment.yml?raw';
import scriptFile from '../../../../guides/npm/npm-packages.mjs?raw';

const STEPS = [
  { id: 'files', label: '1. Add the files' },
  { id: 'token', label: '2. Add the token' },
  { id: 'flow', label: 'How a release goes' },
];

const FILES: GuideFile[] = [
  { id: 'publish', source: 'npm/npm-publish.yml', label: '.github/workflows/npm-publish.yml', lang: 'yaml', code: publishFile },
  { id: 'card', source: 'npm/npm-setup-card.yml', label: '.github/workflows/npm-setup-card.yml', lang: 'yaml', code: cardFile },
  { id: 'comment', source: 'npm/npm-setup-card-comment.yml', label: '.github/workflows/npm-setup-card-comment.yml', lang: 'yaml', code: commentFile },
  { id: 'script', source: 'npm/npm-packages.mjs', label: '.github/scripts/npm-packages.mjs', lang: 'js', code: scriptFile },
];

const SOURCES: Source[] = [
  { href: 'https://docs.npmjs.com/creating-and-viewing-access-tokens', label: 'npm tokens' },
  { href: 'https://docs.npmjs.com/about-access-tokens', label: 'stage-only tokens' },
  { href: 'https://docs.npmjs.com/staged-publishing', label: 'staged publishing' },
  { href: 'https://docs.npmjs.com/cli/v11/commands/npm-trust', label: 'npm trust' },
  { href: 'https://docs.npmjs.com/trusted-publishers', label: 'trusted publishing' },
  { href: 'https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments', label: 'GitHub environments' },
  { href: 'https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets', label: 'GitHub secrets' },
  { href: 'https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow', label: 'manual runs' },
  { href: 'https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows', label: 'workflow_run' },
];

export function NpmGuide() {
  return (
    <GuidePage
      registry="npm"
      name="npm"
      title="Publish to npm"
      lead="Copy four files, add one token for first releases, merge. CI does the rest."
      steps={STEPS}
      sources={SOURCES}
      checked="2026-12-19"
    >
      <Step id="files" num={1} title="Add the files">
        <AddFiles what="these four files" workflow="npm-publish.yml" />
        <FileTabs files={FILES} />
      </Step>

      <Step id="token" num={2} title="Add the token">
        <p>A stage-only token, only used for a package that is not on npm yet. It can stage a new package, but it can never publish one by itself.</p>
        <h3>On npmjs.com</h3>
        <ol>
          <li>Click your profile picture, then <strong>Access Tokens</strong>, then <strong>Generate New Token</strong>.</li>
          <li><strong>Token name</strong>: for example <code>github-stage</code>. Leave <strong>Bypass two-factor authentication</strong> unticked.</li>
          <li><strong>Permissions</strong>: <strong>Read and write (stage only)</strong>.</li>
          <li><strong>Select Packages</strong>: <strong>Only select packages and scopes</strong>, then pick your scope. For a new package without a scope, <strong>All Packages</strong>.</li>
          <li><strong>Expiration</strong>: pick a date. Click <strong>Generate Token</strong> and copy it.</li>
        </ol>
        <h3>On GitHub, in your repository</h3>
        <ol>
          <li><strong>Settings</strong>, then <strong>Environments</strong>, then <strong>New environment</strong>. Name it <code>npm</code> and click <strong>Configure environment</strong>.</li>
          <BranchRule />
          <li>Click <strong>Add environment secret</strong>. Name: <code>NPM_STAGE_TOKEN</code>. Value: the token. Click <strong>Add secret</strong>.</li>
        </ol>
        <WhyBranchRule />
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
              { icon: 'merge', who: 'CI', title: 'Merge', note: 'CI stages it with the token' },
              { icon: 'shield', who: 'You', title: 'Approve on npmjs.com', note: 'Profile → Staged Packages → Approve (2FA)' },
            ],
          },
          {
            title: 'Next release',
            nodes: [
              { icon: 'key', who: 'You', title: 'Run the trust command once', note: 'See it on your publishing card (2FA)' },
              {
                icon: 'merge',
                who: 'CI',
                title: 'Merge',
                note: <>Within 2 days, or the trust setup expires. <a href="https://docs.npmjs.com/trusted-publishers#trusted-publisher-configuration-expiry">npm docs</a></>,
              },
            ],
          },
        ]}
        end={{ icon: 'package', who: 'CI', title: 'Published', note: 'Every later merge publishes by itself, no token. Run by hand: Actions → Publish to npm → Run workflow, untick Dry run' }}
      />
    </GuidePage>
  );
}
