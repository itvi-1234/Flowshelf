// Other words people type in the search of the blocks list. The title and the text of a block are
// searched too. No DOM in here.
import { BLOCKS } from '../core/builder.ts';
import type { BlockType } from '../core/types.ts';

const WORDS: Partial<Record<BlockType, string>> = {
  checkCode: 'eslint prettier ruff mypy tsc typescript typecheck clippy vet gofmt checkstyle style static',
  matrix: 'node python java go versions windows macos mac linux ubuntu os machines parallel strategy',
  services: 'db sql postgresql container service integration docker',
  depReview: 'dependency dependencies review vulnerability vulnerable cve licence license',
  codeScan: 'sast vulnerability bugs analyze security',
  saveFiles: 'upload artifact artifacts output build share dist',
  getFiles: 'download artifact artifacts restore',
  cache: 'speed slow restore npm pip maven gradle cargo',
  githubRelease: 'tag assets binaries notes changelog publish',
  releasePr: 'release-please version bump tag semver conventional commits changelog',
  attest: 'attestation provenance sbom slsa sigstore signature supply chain',
  buildImage: 'docker ghcr hub registry publish oci',
  scanImage: 'docker container grype trivy vulnerability cve security',
  signImage: 'docker container cosign sigstore signature',
  deployPages: 'website site static hosting docs',
  cloudLogin: 'aws amazon gcp google azure microsoft oidc credentials auth login deploy s3',
  notify: 'slack message alert notification broken red',
  dependabot: 'renovate upgrade update dependencies outdated',
};
export function blockFits(type: BlockType, words: readonly string[]): boolean {
  const b = BLOCKS[type], text = (b.title + ' ' + b.about + ' ' + (WORDS[type] ?? '')).toLowerCase();
  return words.every((w) => text.includes(w));
}

// Things that are a setting and not a block. The search says where they are.
const SETTINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:cron|sched\w*|night\w*|timer?|daily|weekly|hourly)$/, 'To run at a set time, open the settings of Start.'],
  [/^(?:trigger\w*|branch\w*|events?|dispatch)$/, 'When it runs is in the settings of Start.'],
  [/^(?:env\w*|variables?|approv\w*|secrets?|conditions?|if)$/, 'It is a setting of a job. Open the first block of the job, then More job settings.'],
  [/^(?:permissions?|tokens?)$/, 'What a job may do is in the settings of its first block, under Job permissions.'],
];
export function settingFor(words: readonly string[]): string { return SETTINGS.find(([re]) => words.some((w) => re.test(w)))?.[1] ?? ''; }
