// The names GitHub knows in a workflow file, from its page "Workflow syntax for GitHub Actions"
// and its page about events.
const set = (s: string): ReadonlySet<string> => new Set(s.split(' '));

export const TOP_KEYS = set('name run-name on permissions env defaults concurrency cache-mode jobs');
export const JOB_KEYS = set('name permissions needs if runs-on snapshot environment concurrency cache-mode outputs env defaults steps timeout-minutes strategy continue-on-error container services uses with secrets');
// A job that runs another workflow file can hold only these.
export const CALL_KEYS = set('name uses with secrets strategy needs if concurrency permissions cache-mode');
export const STEP_KEYS = set('id if name uses run working-directory shell with env continue-on-error timeout-minutes background wait wait-all cancel parallel');
export const EVENTS = set('branch_protection_rule check_run check_suite create delete deployment deployment_status discussion discussion_comment fork gollum image_version issue_comment issues label merge_group milestone page_build public pull_request pull_request_review pull_request_review_comment pull_request_target push registry_package release repository_dispatch schedule status watch workflow_call workflow_dispatch workflow_run');
export const SCOPES = set('actions artifact-metadata attestations checks code-quality contents copilot-requests deployments id-token issues discussions packages pages pull-requests repository-projects security-events statuses vulnerability-alerts models');
export const PUSH_KEYS = set('branches branches-ignore tags tags-ignore paths paths-ignore');

// How many letters differ (up to 3), counting two swapped letters as one.
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let two: number[] = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(one[j]! + 1, row[j - 1]! + 1, one[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, two[j - 2]! + 1);
      row.push(d);
    }
    two = one; one = row;
  }
  return Math.min(3, one[b.length]!);
}
// The known name that was probably meant, or ''.
export function meant(name: string, known: ReadonlySet<string>): string {
  if (name.length > 40) return '';
  const low = name.trim().toLowerCase().replace(/[_ ]/g, '-');
  let best = '', far = 3;
  for (const k of known) {
    const d = distance(low, k.replace(/_/g, '-'));
    if (d < far && (d < 2 || k.length > 5)) { best = k; far = d; }
  }
  return best;
}

// Machines that GitHub has removed, each with a label to use now ('' when there is no close one:
// macOS went from Intel to Apple chips). No address gives this list. It is from the posts on
// github.blog/changelog about each image, checked on 2026-12-21 against the labels in the docs.
const gone = (labels: string, now: string): [string, string][] => labels.split(' ').map((l) => [l, now]);
export const GONE: ReadonlyMap<string, string> = new Map([
  ...gone('ubuntu-16.04 ubuntu-18.04 ubuntu-20.04', 'ubuntu-24.04'), ...gone('windows-2016 windows-2019', 'windows-2022'),
  ...gone('macos-10.15 macos-11 macos-11.0 macos-12 macos-12-xl macos-13 macos-13-large macos-13-xlarge macos-13-xl macos-13-xl-arm64 macos-14 macos-14-large macos-14-xlarge macos-latest-xl macos-latest-xl-arm64', ''),
]);
