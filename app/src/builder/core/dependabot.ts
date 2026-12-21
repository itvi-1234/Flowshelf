// The text of .github/dependabot.yml.
// https://docs.github.com/code-security/reference/supply-chain-security/dependabot-options-reference
import type { AnyProps, Lang } from './types.ts';

export const DEPENDABOT_PATH = '.github/dependabot.yml';
const ECOSYSTEM: Readonly<Record<Lang, string>> = { node: 'npm', python: 'pip', java: 'maven', go: 'gomod', rust: 'cargo' };

// langs: the languages the workflow uses. docker: it builds an image.
export function dependabotFile(p: AnyProps, langs: ReadonlySet<Lang>, docker: boolean): string {
  const kinds = ['github-actions'];
  if (p.packages) kinds.push(...(Object.keys(ECOSYSTEM) as Lang[]).filter((l) => langs.has(l)).map((l) => ECOSYSTEM[l]), ...(docker ? ['docker'] : []));
  const out = [
    '# Put this file at ' + DEPENDABOT_PATH + '. If you have one already, add the parts under updates: to it.',
    '# GitHub reads it from your default branch, and then opens pull requests with new versions.',
    'version: 2', 'updates:',
  ];
  kinds.forEach((kind, i) => {
    if (i) out.push('');
    out.push('  - package-ecosystem: ' + kind);
    if (kind === 'github-actions') out.push('    # The actions in .github/workflows. The commit and the version after # change together.');
    out.push("    directory: '/'", '    schedule:', '      interval: ' + p.interval);
    if (!i) out.push('    # A new version waits a week, so a bad one is often found before you get it. Security fixes do not wait.');
    out.push('    cooldown:', '      default-days: 7');
    if (p.grouped) out.push('    groups:', '      ' + kind + ':', "        patterns: ['*']");
  });
  return out.join('\n') + '\n';
}
