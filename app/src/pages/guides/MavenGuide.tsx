import { CodeFigure } from '../../components/CodeFigure.tsx';
import { FileTabs } from '../../components/FileTabs.tsx';
import type { GuideFile } from '../../components/FileTabs.tsx';
import { ReleaseFlow } from '../../components/ReleaseFlow.tsx';
import { Step } from '../../components/Step.tsx';
import { GuidePage } from '../GuidePage.tsx';
import type { Source } from '../GuidePage.tsx';
import { AddFiles, BranchRule, MergeNow, WhyBranchRule } from './parts.tsx';
// The code comes from the files people download, so the page and the download are always the same.
import publishFile from '../../../../guides/maven/maven-publish.yml?raw';
import cardFile from '../../../../guides/maven/maven-setup-card.yml?raw';
import commentFile from '../../../../guides/maven/maven-setup-card-comment.yml?raw';
import scriptFile from '../../../../guides/maven/maven-packages.py?raw';
import profileFile from '../../../../guides/maven/maven-release-profile.xml?raw';

const STEPS = [
  { id: 'files', label: '1. Add the files' },
  { id: 'setup', label: '2. Set up once' },
  { id: 'flow', label: 'How a release goes' },
];

const FILES: GuideFile[] = [
  { id: 'publish', source: 'maven/maven-publish.yml', label: '.github/workflows/maven-publish.yml', lang: 'yaml', code: publishFile },
  { id: 'card', source: 'maven/maven-setup-card.yml', label: '.github/workflows/maven-setup-card.yml', lang: 'yaml', code: cardFile },
  { id: 'comment', source: 'maven/maven-setup-card-comment.yml', label: '.github/workflows/maven-setup-card-comment.yml', lang: 'yaml', code: commentFile },
  { id: 'script', source: 'maven/maven-packages.py', label: '.github/scripts/maven-packages.py', lang: 'py', code: scriptFile },
  { id: 'profile', tab: 'release profile', source: 'maven/maven-release-profile.xml', label: 'pom.xml: the release profile', lang: 'xml', code: profileFile },
];

const KEY_COMMANDS = `gpg --gen-key
gpg --list-keys
gpg --keyserver keyserver.ubuntu.com --send-keys <KEYID>
gpg --armor --export-secret-keys <KEYID>`;

const SOURCES: Source[] = [
  { href: 'https://central.sonatype.org/register/namespace/', label: 'namespaces' },
  { href: 'https://central.sonatype.org/publish/generate-portal-token/', label: 'Portal tokens' },
  { href: 'https://central.sonatype.org/publish/requirements/', label: 'requirements' },
  { href: 'https://central.sonatype.org/publish/requirements/gpg/', label: 'GPG keys' },
  { href: 'https://central.sonatype.org/publish/publish-portal-maven/', label: 'Central Maven plugin' },
  { href: 'https://central.sonatype.org/publish/publish-portal-guide/', label: 'publishing in the Portal' },
  { href: 'https://maven.apache.org/plugins/maven-gpg-plugin/sign-mojo.html', label: 'gpg plugin signer' },
  { href: 'https://github.com/actions/setup-java/blob/main/docs/advanced-usage.md', label: 'setup-java' },
  { href: 'https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments', label: 'GitHub environments' },
  { href: 'https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets', label: 'GitHub secrets' },
  { href: 'https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow', label: 'manual runs' },
  { href: 'https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows', label: 'workflow_run' },
];

export function MavenGuide() {
  return (
    <GuidePage
      registry="maven"
      name="Maven Central"
      title="Publish to Maven Central"
      lead="Copy the files, add four secrets, merge. CI signs and uploads."
      steps={STEPS}
      sources={SOURCES}
      checked="2026-12-19"
    >
      <Step id="files" num={1} title="Add the files">
        <AddFiles what="the first four files" workflow="maven-publish.yml" />
        <p>Add the release profile to the <code>pom.xml</code> of each build you publish, in the same pull request.</p>
        <p>Each <code>pom.xml</code> also needs a name, description, url, license, developer and scm. The pull request card lists what is missing.</p>
        <FileTabs files={FILES} />
      </Step>

      <Step id="setup" num={2} title="Set up once">
        <h3>On central.sonatype.com</h3>
        <ol>
          <li>Sign in. Click your username (top right), then <strong>View Namespaces</strong>. The start of your groupId must be there and show <strong>Verified</strong>. Signed in with GitHub? <code>io.github.&lt;your username&gt;</code> is often there already.</li>
          <li>To add a domain: <strong>Add Namespace</strong>, enter it, and click <strong>Submit</strong>. Add the Verification Key as a DNS TXT record on the domain. Then click <strong>Verify Namespace</strong> and <strong>Confirm</strong>.</li>
          <li>Open <a href="https://central.sonatype.com/usertoken">central.sonatype.com/usertoken</a> and click <strong>Generate User Token</strong>. Pick a name and an expiration date. Copy the username and password: they are shown only once.</li>
        </ol>
        <h3>On your computer: a signing key</h3>
        <p>Make a key, send its public half to a key server, then print the private key to copy.</p>
        <CodeFigure
          label="Terminal"
          name="signing key commands"
          lang="sh"
          code={KEY_COMMANDS}
        />
        <h3>On GitHub, in your repository</h3>
        <ol>
          <li><strong>Settings</strong>, then <strong>Environments</strong>, then <strong>New environment</strong>. Name it <code>maven-central</code> and click <strong>Configure environment</strong>.</li>
          <BranchRule />
          <li>Click <strong>Add environment secret</strong> four times:
            <ul>
              <li><code>MAVEN_CENTRAL_USERNAME</code>: the token username</li>
              <li><code>MAVEN_CENTRAL_PASSWORD</code>: the token password</li>
              <li><code>MAVEN_GPG_KEY</code>: the private key, every line</li>
              <li><code>MAVEN_GPG_PASSPHRASE</code>: the key's passphrase</li>
            </ul>
          </li>
        </ol>
        <WhyBranchRule />
        <MergeNow />
      </Step>

      <ReleaseFlow
        start={[
          { icon: 'pullRequest', who: 'You', title: 'Open a pull request', note: 'New build or version bump' },
          { icon: 'card', who: 'CI', title: 'The publishing card shows up', note: 'It lists what to fix in pom.xml' },
        ]}
        branches={[
          {
            title: 'Manual publish',
            nodes: [
              { icon: 'merge', who: 'CI', title: 'Merge', note: 'CI signs it and uploads it to the Portal' },
              {
                icon: 'button',
                who: 'You',
                title: 'Press Publish',
                note: <><a href="https://central.sonatype.com/publishing/deployments">Portal deployments</a> → Publish</>,
              },
            ],
          },
          {
            title: 'Auto publish',
            nodes: [
              { icon: 'merge', who: 'CI', title: 'Merge', note: 'CI signs it and uploads it to the Portal' },
              { icon: 'shield', who: 'CI', title: 'Central checks and publishes', note: 'Set AUTO_PUBLISH to \'true\' in both workflow files' },
            ],
          },
        ]}
        end={{ icon: 'package', who: 'CI', title: 'Published', note: 'On Maven Central. Run by hand: Actions → Publish to Maven Central → Run workflow, untick Dry run' }}
      />
    </GuidePage>
  );
}
