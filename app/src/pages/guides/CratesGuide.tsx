import { FileTabs } from '../../components/FileTabs.tsx';
import type { GuideFile } from '../../components/FileTabs.tsx';
import { ReleaseFlow } from '../../components/ReleaseFlow.tsx';
import { Step } from '../../components/Step.tsx';
import { GuidePage } from '../GuidePage.tsx';
import type { Source } from '../GuidePage.tsx';
import { AddFiles, BranchRule, MergeNow, WhyBranchRule } from './parts.tsx';
// The code comes from the files people download, so the page and the download are always the same.
import publishFile from '../../../../guides/crates/crates-publish.yml?raw';
import cardFile from '../../../../guides/crates/crates-setup-card.yml?raw';
import commentFile from '../../../../guides/crates/crates-setup-card-comment.yml?raw';
import scriptFile from '../../../../guides/crates/crates-packages.py?raw';

const STEPS = [
  { id: 'files', label: '1. Add the files' },
  { id: 'token', label: '2. Add the token' },
  { id: 'flow', label: 'How a release goes' },
];

const FILES: GuideFile[] = [
  { id: 'publish', source: 'crates/crates-publish.yml', label: '.github/workflows/crates-publish.yml', lang: 'yaml', code: publishFile },
  { id: 'card', source: 'crates/crates-setup-card.yml', label: '.github/workflows/crates-setup-card.yml', lang: 'yaml', code: cardFile },
  { id: 'comment', source: 'crates/crates-setup-card-comment.yml', label: '.github/workflows/crates-setup-card-comment.yml', lang: 'yaml', code: commentFile },
  { id: 'script', source: 'crates/crates-packages.py', label: '.github/scripts/crates-packages.py', lang: 'py', code: scriptFile },
];

const SOURCES: Source[] = [
  { href: 'https://doc.rust-lang.org/cargo/reference/publishing.html', label: 'publishing on crates.io' },
  { href: 'https://rust-lang.github.io/rfcs/2947-crates-io-token-scopes.html', label: 'token scopes' },
  { href: 'https://crates.io/docs/trusted-publishing', label: 'trusted publishing' },
  { href: 'https://github.com/rust-lang/crates-io-auth-action', label: 'crates-io-auth-action' },
  { href: 'https://crates.io/docs/rate-limits', label: 'rate limits' },
  { href: 'https://doc.rust-lang.org/cargo/commands/cargo-publish.html', label: 'cargo publish' },
  { href: 'https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments', label: 'GitHub environments' },
  { href: 'https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets', label: 'GitHub secrets' },
  { href: 'https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow', label: 'manual runs' },
  { href: 'https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows', label: 'workflow_run' },
];

export function CratesGuide() {
  return (
    <GuidePage
      registry="crates"
      name="crates.io"
      title="Publish to crates.io"
      lead="Copy four files, add one token for first releases, merge. CI does the rest."
      steps={STEPS}
      sources={SOURCES}
      checked="2026-12-19"
    >
      <Step id="files" num={1} title="Add the files">
        <AddFiles what="these four files" workflow="crates-publish.yml" />
        <FileTabs files={FILES} />
      </Step>

      <Step id="token" num={2} title="Add the token">
        <p>Used only for the first release of a new crate.</p>
        <h3>On crates.io</h3>
        <ol>
          <li>Log in with GitHub. In <strong>Account Settings</strong>, add and verify your email address.</li>
          <li>Click <strong>API Tokens</strong>, then <strong>New Token</strong>.</li>
          <li><strong>Name</strong>: for example <code>github-first-release</code>. <strong>Expiration</strong>: pick one.</li>
          <li><strong>Scopes</strong>: tick only <strong>publish-new</strong>.</li>
          <li><strong>Crates</strong>: click <strong>Add pattern</strong> and enter a crate name, or a prefix ending in <code>*</code> such as <code>mycrate*</code>.</li>
          <li>Click <strong>Generate Token</strong> and copy it. It is shown only once.</li>
        </ol>
        <h3>On GitHub, in your repository</h3>
        <ol>
          <li><strong>Settings</strong>, then <strong>Environments</strong>, then <strong>New environment</strong>. Name it <code>crates-io</code> and click <strong>Configure environment</strong>.</li>
          <BranchRule />
          <li>Click <strong>Add environment secret</strong>. Name: <code>CRATES_IO_TOKEN</code>. Value: the token. Click <strong>Add secret</strong>.</li>
        </ol>
        <WhyBranchRule />
        <MergeNow />
      </Step>

      <ReleaseFlow
        start={[
          { icon: 'pullRequest', who: 'You', title: 'Open a pull request', note: 'New crate or version bump' },
          { icon: 'card', who: 'CI', title: 'The publishing card shows up', note: 'It says which path each crate takes' },
        ]}
        branches={[
          {
            title: 'First release',
            nodes: [
              {
                icon: 'key',
                who: 'You',
                title: 'Add the token once',
                note: <><a href="#token">Step 2</a> on this page</>,
              },
              {
                icon: 'merge',
                who: 'CI',
                title: 'Merge',
                note: <>CI publishes it with the token. crates.io takes 5 new crates at once, then 1 every 10 minutes. <a href="https://crates.io/docs/rate-limits">crates.io docs</a></>,
              },
            ],
          },
          {
            title: 'Next release',
            nodes: [
              { icon: 'shield', who: 'You', title: 'Add a trusted publisher once', note: 'Crate → Settings → Trusted Publishing → Add. The values are on your publishing card' },
              { icon: 'merge', who: 'CI', title: 'Merge', note: 'CI publishes it with trusted publishing, no token' },
            ],
          },
        ]}
        end={{ icon: 'package', who: 'CI', title: 'Published', note: 'Every later merge publishes by itself, no token. Run by hand: Actions → Publish to crates.io → Run workflow, untick Dry run' }}
      />
    </GuidePage>
  );
}
