// What GitHub does for each block of more-blocks.ts, for the preview: the end of 'GitHub will ...'.
import { HUB, serviceVersion, SLACK, systemsOf, urlName, versionsOf } from '../core/more-blocks.ts';
import type { AnyProps, MoreType } from '../core/types.ts';
import { oneLine } from '../core/yaml.ts';

const SYSTEM: Readonly<Record<string, string>> = { ubuntu: 'Linux', windows: 'Windows', macos: 'macOS' };
const WORDS: Partial<Record<MoreType, (p: AnyProps) => string>> = {
  matrix(p) {
    const v = versionsOf(p), s = systemsOf(p).map((x) => SYSTEM[x.split('-')[0]!] ?? x), n = (v.length || 1) * (s.length || 1);
    return `run this whole job ${n} times at the same time, once for each of ${[v.length ? p.matrixLang + ' ' + v.join(', ') : '', s.join(', ')].filter(Boolean).join(' on ')}. All of them must pass`;
  },
  services: (p) => `start an empty ${p.service} ${serviceVersion(p)} before the steps of this job. Your tests find its address in ${urlName(p)}`,
  depReview: () => 'look up the packages this pull request adds, and stop when one has a known security problem. On other events this step is skipped',
  codeScan: () => 'scan your code with CodeQL and put the results in the Security tab. A finding does not stop the run',
  saveFiles: (p) => `keep the files as "${oneLine(p.artifact)}" for ${oneLine(p.days)} days, so later jobs can get them`,
  getFiles: (p) => `put the files saved as "${oneLine(p.artifact)}" in the folder ${oneLine(p.path) || '.'}`,
  cache: () => 'get the packages kept from an earlier run, if there are any, and keep them again at the end of the job',
  githubRelease: (p) => `make ${p.draft ? 'a draft' : 'the'} release on GitHub, or change nothing when it is already there`,
  releasePr: () => 'open or update the pull request with the next version. If you just merged that pull request, it makes the tag and the release',
  attest: () => 'sign a record of which commit and workflow made the saved files',
  buildImage: (p) => `build the image and push it to ${p.registry === HUB ? 'Docker Hub' : 'ghcr.io'}, with the commit as its tag`,
  scanImage: (p) => `look for known security problems in the image, and stop at ${p.cutoff} ones that have a fix`,
  signImage: () => 'sign the image with cosign',
  deployPages: () => 'put the saved site on GitHub Pages',
  cloudLogin: (p) => `get your code and sign in to ${p.cloud} for this job only, without a stored key`,
  notify: (p) => (p.tell === SLACK ? 'send a message to Slack' : 'open an issue, or add a comment when it is already open'),
};
// '' for the blocks whose own command says it best.
export function moreWords(type: string, p: AnyProps): string { return Object.hasOwn(WORDS, type) ? WORDS[type as MoreType]!(p) : ''; }
