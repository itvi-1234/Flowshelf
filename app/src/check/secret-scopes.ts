// Which rights of the run token a job can use. It only says no when every step of the job is known.
import { actionOf } from './parse.ts';
import type { Job, Step, Workflow } from './parse.ts';
import { bare, base, isTest, publishes } from './shell.ts';
import type { Cmd } from './shell.ts';

export interface StepReader { wf: Workflow; cmds(s: Step): Cmd[]; env(s: Step): Map<string, string>; shellText(s: Step): string }

const TOKEN = /\bsecrets\s*\.\s*GITHUB_TOKEN\b|\bgithub\s*\.\s*token\b|\btojson\s*\(\s*(?:secrets|github)\s*\)|\$\{\{\s*secrets\s*\}\}/i;
// Actions by GitHub and the registries, with the rights they can use beside the ones they always need.
// Any other action can take the token by itself, so nothing is known about it.
const KNOWN: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  'actions/checkout': [], 'actions/cache': [], 'actions/upload-artifact': [], 'actions/download-artifact': [], 'actions/upload-pages-artifact': [],
  'actions/setup-node': [], 'actions/setup-python': [], 'actions/setup-java': [], 'actions/setup-go': [], 'actions/setup-dotnet': [],
  'actions/deploy-pages': [], 'actions/configure-pages': ['pages'], 'actions/dependency-review-action': ['pull-requests'],
  'actions/labeler': ['issues', 'contents'], 'actions/stale': ['actions', 'contents'],
  'actions/attest': ['packages', 'artifact-metadata', 'contents'], 'actions/attest-build-provenance': ['packages', 'artifact-metadata', 'contents'], 'actions/attest-sbom': ['packages', 'artifact-metadata', 'contents'],
  'pypa/gh-action-pypi-publish': ['id-token', 'attestations'], 'rust-lang/crates-io-auth-action': ['id-token'],
}));
// Programs that do not log in anywhere.
const QUIET = /^(?:echo|printf|cd|mkdir|ls|cp|mv|rm|cat|test|\[|\[\[|set|export|local|read|chmod|touch|pwd|true|false|exit|tar|unzip|zip|gzip|grep|sed|awk|cut|sort|head|tail|wc|tr|jq|sha256sum|shasum|find|diff|date|sleep|which|return|case|esac|for|eslint|prettier|tsc|ruff|black|mypy|flake8|isort|pylint|clippy|shellcheck|actionlint|twine|apt-get|apt|brew|pip3?|base64)$/;
const SCRIPT = /^(?:build|lint|types?|typecheck|type-check|format|fmt|check|coverage|compile)(?:[:_-].*)?$/;
const PLAIN_VERB: Readonly<Record<string, RegExp>> = {
  cargo: /^(?:build|check|fmt|clippy|doc|install|fetch|package|generate-lockfile)$/, go: /^(?:build|vet|mod|get|install|fmt|generate|version|env)$/,
  uv: /^(?:sync|lock|build|venv|pip|python)$/, poetry: /^(?:install|build|check|lock)$/, rustup: /./, corepack: /./, node: /^$/, npx: /^$/,
};

// The rights that the steps of a job could use, or 'all' when nothing is known.
export function mayUse(r: StepReader, j: Job): ReadonlySet<string> | 'all' {
  const { wf } = r, out = new Set<string>();
  if (j.uses) return 'all';
  // Without persist-credentials: false, any later program can push with the token of checkout.
  let kept = false;
  for (const s of j.steps) {
    if (s.uses) {
      const act = actionOf(s), known = KNOWN.get(act);
      if (!known) return 'all';
      for (const k of known) out.add(k);
      if (act === 'actions/checkout' && wf.str(wf.get(s.map, 'with')?.value, 'persist-credentials').toLowerCase() !== 'false') kept = true;
      continue;
    }
    if (!s.run) continue;
    if (/^(?:python|node|perl|ruby|deno|bun)/.test(r.shellText(s))) return 'all';
    const token = TOKEN.test(s.run.value) || [...r.env(s).values()].some((v) => TOKEN.test(v));
    for (const c of r.cmds(s)) {
      const w = bare(c.words), tool = base(w[0] ?? ''), rest = w.slice(1).filter((x) => !x.startsWith('-')), verb = rest[0] ?? '';
      const to = publishes(c);
      if (to) { out.add('id-token'); out.add('packages'); if (token && to.to !== 'npm') return 'all'; continue; }
      if (tool === 'git') { if (rest.includes('push')) out.add('contents'); continue; }
      if (tool === 'gh') {
        if (/^(?:auth|version|attestation)$/.test(verb)) continue;
        if (/^(?:run|workflow|cache)$/.test(verb)) { out.add('actions'); continue; }
        // What these need is in the list of what a job visibly does.
        if (/^(?:release|pr|issue|label)$/.test(verb)) { out.add('contents'); continue; }
        return 'all';
      }
      if (/^(?:docker|podman|buildah|helm|oras|skopeo)$/.test(tool)) { if (token && !/^(?:login|push|tag|build|pull)$/.test(verb)) return 'all'; out.add('packages'); continue; }
      if (QUIET.test(tool)) continue;
      const js = /^(?:npm|pnpm|yarn|bun)$/.test(tool), known = isTest(c) || PLAIN_VERB[tool]?.test(verb) || /^python[\d.]*$/.test(base(c.words[0]!)) && /^(?:pip|build|venv)$/.test(tool) ||
        (js && (/^(?:install|ci|i|add|pack|version|config|)$/.test(verb) || SCRIPT.test(verb === 'run' ? rest[1] ?? '' : verb)));
      if (token) return 'all';
      if (known) continue;
      out.add('id-token');
      if (kept) out.add('contents');
    }
  }
  return out;
}
