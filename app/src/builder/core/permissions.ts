// What the token of a job may do (permissions:). The list is the one of GitHub's docs, "Workflow
// syntax", with the values each scope can have. 'none' is not here: leave the scope out.
export type Access = 'read' | 'write';
const BOTH: readonly Access[] = ['read', 'write'];
export const PERMISSION_SCOPES: Readonly<Record<string, readonly Access[]>> = Object.freeze({
  actions: BOTH, 'artifact-metadata': BOTH, attestations: BOTH, checks: BOTH, 'code-quality': BOTH, contents: BOTH,
  'copilot-requests': ['write'], deployments: BOTH, discussions: BOTH, 'id-token': ['write'], issues: BOTH, packages: BOTH,
  pages: BOTH, 'pull-requests': BOTH, 'security-events': BOTH, statuses: BOTH, 'vulnerability-alerts': ['read'],
});

// The permissions: lines of a job, not indented. contents: read is always there: jobs need the code.
export function permissionLines(more: Readonly<Record<string, string>> | undefined): string[] {
  const all: Record<string, string> = { contents: 'read' };
  for (const k of Object.keys(PERMISSION_SCOPES)) if (more && Object.hasOwn(more, k) && allowed(k, more[k])) all[k] = more[k]!;
  return Object.keys(all).map((k) => k + ': ' + all[k]);
}
function allowed(scope: string, value: unknown): boolean { return Object.hasOwn(PERMISSION_SCOPES, scope) && (PERMISSION_SCOPES[scope] as readonly unknown[]).includes(value); }

// What is wrong with the permissions a user asked for, or ''.
export function permissionIssue(more: Readonly<Record<string, unknown>>): string {
  for (const k of Object.keys(more)) {
    if (allowed(k, more[k])) continue;
    if (!Object.hasOwn(PERMISSION_SCOPES, k)) return 'Job permissions: GitHub has no permission named "' + k.replace(/\s+/g, ' ').slice(0, 40) + '".';
    return 'Job permissions: ' + k + ' can only be ' + PERMISSION_SCOPES[k]!.join(' or ') + '.';
  }
  return '';
}
