// The setup steps on GitHub, or in a cloud, that the blocks of more-blocks.ts need. The secrets
// they read are found in the files by checklist.ts.
import { HUB, HUB_TOKEN, HUB_USER } from '../core/more-blocks.ts';
import type { AnyProps, GraphNode } from '../core/types.ts';
import { oneLine } from '../core/yaml.ts';
import type { CheckItem } from './checklist.ts';

const CLOUD: Readonly<Record<string, { steps: string[]; href: string }>> = {
  AWS: {
    steps: ['Add GitHub as an identity provider: https://token.actions.githubusercontent.com, audience sts.amazonaws.com.', 'Make a role with only the rights the job needs. In its trust policy, allow only this repo and one branch or environment.'],
    href: 'https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws',
  },
  'Google Cloud': {
    steps: ['Make a workload identity pool with a provider for GitHub. Give it a condition with the name of this repo.', 'Let that provider use the service account, and give the account only the rights the job needs.'],
    href: 'https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-google-cloud-platform',
  },
  Azure: {
    steps: ['Make an app registration and add a federated credential for this repo and one branch or environment.', 'Give the app only the rights the job needs.'],
    href: 'https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-azure',
  },
};

// used: the blocks that are in the workflow. page: the address of the repo, or ''.
export function moreItems(used: GraphNode[], page: string): CheckItem[] {
  const items: CheckItem[] = [], at = (path: string, label: string): CheckItem['links'] => (page ? [{ label, href: page + path }] : []);
  const list = used.map((n) => ({ type: n.type, p: (n.props && typeof n.props === 'object' ? n.props : {}) as Partial<AnyProps> })), has = (type: string): boolean => list.some((x) => x.type === type);

  const names = [...new Set(list.map((x) => oneLine(x.p.jobEnvironment)).filter((x) => x && !x.includes('${{')))];
  if (names.length) {
    items.push({
      id: 'environments:' + names.join(','), title: names.length === 1 ? 'Make the environment ' + names[0] : 'Make the environments',
      why: 'GitHub makes one by itself when it is missing, but then it has no rules.',
      steps: ['In your repo: Settings, then Environments, then New environment.', 'Add the rules you want, such as a person who must say yes, or which branches may use it.'],
      fields: names.map((value) => ({ label: 'Name', value })), links: at('/settings/environments', 'Open the environments'),
    });
  }
  if (has('deployPages')) items.push({ id: 'pages-source', title: 'Turn on GitHub Pages', why: 'Without it the deploy fails.', steps: ['In your repo: Settings, then Pages.', 'Under Build and deployment, set Source to GitHub Actions.'], links: at('/settings/pages', 'Open the Pages settings') });
  if (has('releasePr')) {
    items.push({ id: 'release-pr', title: 'Let the workflow open pull requests', why: 'Without it the release pull request cannot be made.', steps: ['In your repo: Settings, then Actions, then General.', 'Under Workflow permissions, tick Allow GitHub Actions to create and approve pull requests, and save.'], links: at('/settings/actions', 'Open the Actions settings') });
  }
  if (has('depReview')) items.push({ id: 'dependency-graph', title: 'Check that the dependency graph is on', why: 'Check new packages reads it. In a public repo it is on. A private repo needs GitHub Advanced Security.', links: at('/settings/security_analysis', 'Open the security settings') });
  if (has('codeScan')) items.push({ id: 'code-scan', title: 'Turn off the default setup of code scanning', why: 'Only when it is on: GitHub takes results from one of the two. A private repo needs a paid plan for code scanning.', links: at('/settings/security_analysis', 'Open the security settings') });
  if (list.some((x) => x.type === 'buildImage' && x.p.registry === HUB)) {
    items.push({ id: 'docker-hub', title: 'Make an access token on Docker Hub', why: 'Its value goes in the secret ' + HUB_TOKEN + '. Your user name goes in the variable ' + HUB_USER + '.', steps: ['In your Docker Hub account settings, open Personal access tokens.', 'Make one that can read and write, and copy it at once.'], links: [{ label: 'Open Docker Hub', href: 'https://app.docker.com/settings/personal-access-tokens' }] });
  }
  for (const cloud of new Set(list.filter((x) => x.type === 'cloudLogin').map((x) => (Object.hasOwn(CLOUD, String(x.p.cloud)) ? x.p.cloud! : 'AWS')))) {
    const c = CLOUD[cloud]!;
    items.push({ id: 'cloud:' + cloud, title: 'Let ' + cloud + ' trust this repo', why: 'The job signs in with a short proof from GitHub, so there is no key to store.', steps: c.steps, links: [{ label: 'Read the steps on GitHub Docs', href: c.href }] });
  }
  return items;
}
