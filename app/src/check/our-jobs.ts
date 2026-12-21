// Finds the parts of a workflow that a block of the builder makes: the jobs of our own guide files,
// which become one publish block, and the jobs and steps of the other blocks. A part counts only when
// it is the same. The version of an action may differ: that is said.
import type { Builder, RegistryData } from '../builder/core/compile.ts';
import { condText, plainIf } from '../builder/core/job-extra.ts';
import { CHECKS, GHCR, HUB, ISSUE, PACKAGE_JSON, PUSHED_TAG, repoOf, SLACK, TYPED_TAG, VERSION_FILE } from '../builder/core/more-blocks.ts';
import type { AnyProps, GraphNode, Lang, MoreType, StepInfo } from '../builder/core/types.ts';
import { pad } from '../builder/core/yaml.ts';
import type { Node } from 'yaml';
import { actionOf, commentWord, isPinned, readUses, readWorkflow } from './parse.ts';
import type { Job, Step, Workflow, Yaml } from './parse.ts';

export interface OurJobs {
  r: RegistryData;
  // In the order of the guide.
  jobs: Job[];
  // The names in env at the top of the file that the block brings itself.
  env: ReadonlySet<string>;
  // The inputs of workflow_dispatch, and concurrency, are the ones the block brings.
  sameInputs: boolean;
  sameQueue: boolean;
  lost: { at: number; text: string }[];
  changes: string[];
}

// The end of the group in concurrency, in the workflow of every guide.
const GUIDE_QUEUE = "-${{ (github.event_name == 'workflow_dispatch' && inputs.dry_run) && 'dry-run' || 'release' }}";
const MAX_NODES = 20_000;
// A value as one text: the order of keys, quotes and comments do not count. skip: keys to leave out
// at the top. A uses: loses its version.
function canon(wf: Workflow, node: Node | null | undefined, skip: readonly string[] = []): string {
  let left = MAX_NODES;
  const go = (n: Node | null | undefined, leave: readonly string[]): unknown => {
    if (--left < 0) return null;
    const t = wf.textOf(n);
    if (t) return t.value.trim();
    if (wf.isMap(wf.real(n))) {
      return { map: wf.entries(n).filter((e) => !leave.includes(e.key)).map((e): [string, unknown] => {
        if (e.key !== 'uses') return [e.key, go(e.value, [])];
        const v = wf.textOf(e.value)?.value ?? '', u = readUses(v);
        return [e.key, u.kind === 'repo' ? (u.owner + '/' + u.repo + u.path).toLowerCase() : v];
      }).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) };
    }
    return wf.items(n).map((x) => go(x, []));
  };
  const text = JSON.stringify(go(node, skip));
  return left < 0 ? '' : text;
}
const SKIP = ['needs', 'env'];
function envOf(wf: Workflow, map: Node | null | undefined): Map<string, { at: number; value: string }> {
  return new Map(wf.entries(wf.get(map, 'env')?.value).map((e) => [e.key, { at: e.from, value: wf.textOf(e.value)?.value ?? '' }]));
}
function tagOf(wf: Workflow, uses: { value: string; to: number }): string {
  const u = readUses(uses.value), ref = u.kind === 'repo' ? u.ref : '';
  return isPinned(ref) ? commentWord(wf, uses.to) || ref.slice(0, 7) : ref;
}

function match(Y: Yaml, wf: Workflow, b: Builder, r: RegistryData): OurJobs | null {
  const jobs: Job[] = [], changes = new Set<string>(), lost: OurJobs['lost'] = [], top = envOf(wf, wf.root), env = new Set<string>();
  for (const want of r.jobs) {
    // The ids can be the ones of the guide (build) or of the builder (npm-build).
    let body = want.body;
    jobs.forEach((j, i) => { body = body.split('needs.' + r.jobs[i]!.id + '.').join('needs.' + j.id + '.'); });
    const mine = readWorkflow(Y, 'jobs:\n  x:\n' + body + '\n'), guide = mine.jobs[0]!, text = canon(mine, guide.map, SKIP), guideEnv = envOf(mine, guide.map);
    const waits = guide.needs.map((n) => jobs[r.jobs.findIndex((x) => x.id === n.value)]?.id ?? n.value).sort().join();
    const found = wf.jobs.find((j) => {
      if (jobs.includes(j) || j.steps.length !== guide.steps.length || (jobs.length && j.needs.map((n) => n.value).sort().join() !== waits)) return false;
      const own = envOf(wf, j.map);
      return [...own.keys()].every((k) => guideEnv.has(k)) && [...guideEnv.keys()].every((k) => own.has(k) || top.has(k)) && canon(wf, j.map, SKIP) === text;
    });
    if (!found) return null;
    jobs.push(found);
    const own = envOf(wf, found.map);
    for (const [k, v] of guideEnv) {
      const now = own.get(k) ?? top.get(k)!;
      env.add(k);
      if (now.value !== v.value && !lost.some((l) => l.text.startsWith(k + ' '))) lost.push({ at: now.at, text: k + " is '" + now.value.slice(0, 40) + "'. The block uses '" + v.value + "'." });
    }
    found.steps.forEach((s, i) => {
      const ref = guide.steps[i]!.uses;
      if (!s.uses || !ref || s.uses.value.split('@')[1] === ref.value.split('@')[1]) return;
      changes.add(s.uses.value.split('@')[0] + ' ' + tagOf(wf, s.uses) + ' becomes ' + tagOf(mine, ref) + ', the version in the guides.');
    });
  }
  // The file the block makes has the same inputs as the guide's own file, and another queue.
  const file = readWorkflow(Y, b.compile({ nodes: [{ id: 'a', type: 'start', x: 0, y: 0 }, { id: 'b', type: r.type, x: 0, y: 0 }], edges: [{ from: 'a', to: 'b' }] }).files[0]!.text);
  const inputs = (w: Workflow): string => canon(w, w.events.find((e) => e.key === 'workflow_dispatch')?.value), queue = (w: Workflow): string => canon(w, w.get(w.root, 'concurrency')?.value);
  const guideQueue = canon(wf, Y.parseDocument(JSON.stringify({ group: r.workflow.replace(/\.ya?ml$/, '') + GUIDE_QUEUE, 'cancel-in-progress': false })).contents);
  const now = queue(wf), sameQueue = now === queue(file) || now === guideQueue;
  if (!wf.get(wf.root, 'concurrency')) changes.add('Two publish runs never run at the same time now (concurrency).');
  else if (now === guideQueue) changes.add('The group in concurrency gets another name.');
  return {
    r, jobs, env, lost, changes: [...changes],
    sameInputs: inputs(file) === inputs(wf), sameQueue,
  };
}

// Every set of our jobs in the file, the first one in the file first.
export function findPublish(Y: Yaml, wf: Workflow, b: Builder): OurJobs[] {
  return Object.values(b.PUBLISH).filter((r) => wf.text.includes(r.script)).map((r) => match(Y, wf, b, r)).filter((x) => x !== null)
    .sort((x, y) => x.jobs[0]!.from - y.jobs[0]!.from);
}

// ---------- the other blocks ----------
// A block without the versions of its actions is not finished. For a comparison any version will do.
const ANY = '0'.repeat(40);
export function withAnyPins(b: Builder, n: GraphNode): GraphNode {
  const pins = Object.fromEntries(b.lookups(n).map((u) => [repoOf(u.action), { ref: 'any', sha: ANY }]));
  return Object.keys(pins).length ? { ...n, props: { ...(n.props as Record<string, unknown>), pins } } : n;
}

export interface OurBlock {
  type: MoreType;
  props: Record<string, unknown>;
  // How many steps of the job it makes.
  steps: number;
  // The actions it uses. tag: the version in the guides, or '' when the builder looks up the newest.
  uses: { action: string; tag: string }[];
  // The if: of the job without the part that the block adds, and what the block's job may do.
  cond: string;
  perms: Record<string, 'read' | 'write'>;
  // The keys of the job that come from the block.
  keys: string[];
}
export interface Finder {
  // The block that makes the whole job, or its first steps. perms: what the job may do.
  job(j: Job, perms: Readonly<Record<string, string>>): OurBlock | null;
  // The block that makes this one step. many: the job runs once for each entry of a matrix.
  step(s: Step, many: boolean, saved: ReadonlySet<string>): OurBlock | null;
}

const SECRET = /^\$\{\{\s*secrets\s*\.\s*(\w+)\s*\}\}$/;
const PAGE_URL = '${{ steps.deployment.outputs.page_url }}';
const MANY = '-${{ strategy.job-index }}';

// timed: the workflow also runs at a set time.
export function finder(Y: Yaml, wf: Workflow, b: Builder, timed: boolean): Finder {
  const made = new Map<string, { texts: string[]; uses: OurBlock['uses'] }>();
  const stepText = (w: Workflow, s: Step): string => canon(w, s.map, ['name']);
  // The steps the block writes with these settings.
  const stepsOf = (type: MoreType, props: Record<string, unknown>, x: StepInfo): { texts: string[]; uses: OurBlock['uses'] } => {
    const key = JSON.stringify([type, props, x]), old = made.get(key);
    if (old) return old;
    const n = withAnyPins(b, { id: 'x', type, x: 0, y: 0, props }), mine = readWorkflow(Y, 'jobs:\n  x:\n    steps:\n' + pad(b.BLOCKS[type].step!(b.props(n), x), 6) + '\n');
    const looked = new Set(b.lookups(n).map((u) => repoOf(u.action).toLowerCase()));
    const got = {
      texts: mine.jobs[0]?.steps.map((s) => stepText(mine, s)) ?? [],
      uses: (mine.jobs[0]?.steps ?? []).filter((s) => s.uses).map((s) => ({ action: actionOf(s), tag: looked.has(actionOf(s)) ? '' : tagOf(mine, s.uses!) })),
    };
    made.set(key, got);
    return got;
  };
  const withOf = (s: Step | undefined, k: string): string => wf.str(wf.get(s?.map, 'with')?.value, k).trim();
  const envText = (s: Step | undefined, k: string): string => wf.str(wf.get(s?.map, 'env')?.value, k).trim();
  const block = (type: MoreType, props: Record<string, unknown>, x: StepInfo, list: Step[], whole: boolean): OurBlock | null => {
    const want = stepsOf(type, props, x), n = want.texts.length;
    if (!n || (whole ? list.length !== n : list.length < n) || want.texts.some((t, i) => !t || t !== stepText(wf, list[i]!))) return null;
    return { type, props, steps: n, uses: want.uses, cond: '', perms: {}, keys: [] };
  };

  // What the block would be, from the actions and commands of the job.
  function guess(j: Job): { type: MoreType; props: Record<string, unknown>; x: StepInfo } | null {
    const acts = j.steps.map(actionOf), by = (a: string): Step | undefined => j.steps[acts.indexOf(a)], last = j.steps.at(-1), run = last?.run?.value ?? '';
    const of = (type: MoreType, props: Record<string, unknown>, x: StepInfo = {}) => ({ type, props, x });
    // Files that a matrix job saved are asked for with a pattern.
    const got = by('actions/download-artifact'), pattern = withOf(got, 'pattern'), files = pattern ? pattern.replace(/-\*$/, '') : withOf(got, 'name'), x = pattern ? { many: true } : {};
    const image = (ref: string): StepInfo => ({ image: { ref, registry: withOf(by('docker/login-action'), 'registry') === GHCR ? GHCR : HUB } });
    if (by('actions/dependency-review-action')) return of('depReview', { severity: withOf(by('actions/dependency-review-action'), 'fail-on-severity') });
    if (by('github/codeql-action')) return of('codeScan', { scanLang: withOf(by('github/codeql-action'), 'languages') });
    if (by('googleapis/release-please-action')) { const s = by('googleapis/release-please-action'); return of('releasePr', { releaseType: withOf(s, 'release-type'), storedAs: SECRET.exec(withOf(s, 'token'))?.[1] ?? '' }); }
    if (by('actions/attest')) return of('attest', { artifact: files, sbom: !!by('anchore/sbom-action') }, x);
    if (by('actions/deploy-pages')) return of('deployPages', { artifact: files }, x);
    if (by('docker/build-push-action')) {
      const s = by('docker/build-push-action'), named = j.steps.find((o) => o.id === 'name'), name = envText(named, 'IMAGE');
      return of('buildImage', { registry: envText(named, 'REGISTRY'), imageName: name === '${{ github.repository }}' ? '' : name, context: withOf(s, 'context'), dockerfile: withOf(s, 'file'), latest: !!envText(named, 'DEFAULT_BRANCH') });
    }
    if (by('anchore/scan-action')) { const s = by('anchore/scan-action'); return of('scanImage', { cutoff: withOf(s, 'severity-cutoff') }, image(withOf(s, 'image'))); }
    if (by('sigstore/cosign-installer')) return of('signImage', {}, image(envText(last, 'IMAGE')));
    if (by('aws-actions/configure-aws-credentials')) { const s = by('aws-actions/configure-aws-credentials'); return of('cloudLogin', { cloud: 'AWS', role: withOf(s, 'role-to-assume'), region: withOf(s, 'aws-region') }); }
    if (by('google-github-actions/auth')) { const s = by('google-github-actions/auth'); return of('cloudLogin', { cloud: 'Google Cloud', provider: withOf(s, 'workload_identity_provider'), account: withOf(s, 'service_account') }); }
    if (by('azure/login')) { const s = by('azure/login'); return of('cloudLogin', { cloud: 'Azure', clientId: withOf(s, 'client-id'), tenantId: withOf(s, 'tenant-id'), subscription: withOf(s, 'subscription-id') }); }
    if (by('slackapi/slack-github-action')) return of('notify', { tell: SLACK, storedAs: SECRET.exec(withOf(last, 'webhook'))?.[1] ?? '' });
    if (run.includes('gh issue create')) return of('notify', { tell: ISSUE });
    if (run.includes('gh release create')) {
      const tag = envText(last, 'TAG'), from = tag === '${{ github.ref_name }}' ? PUSHED_TAG : tag ? TYPED_TAG : run.includes('package.json') ? PACKAGE_JSON : VERSION_FILE;
      return of('githubRelease', { tagFrom: from, tag: from === TYPED_TAG ? tag : '', attach: files, draft: run.includes('--draft') }, x);
    }
    return null;
  }

  function job(j: Job, perms: Readonly<Record<string, string>>): OurBlock | null {
    const g = j.steps.length ? guess(j) : null;
    if (!g) return null;
    const def = b.BLOCKS[g.type], p = { ...b.props({ id: 'x', type: g.type, x: 0, y: 0, props: g.props }), ...(g.x.image ? { registry: g.x.image.registry } : {}) } as AnyProps;
    if (def.solo && ['strategy', 'services', 'container', 'defaults'].some((k) => wf.get(j.map, k))) return null;
    // The block must not run more often, or may do more, than the job.
    const need = def.perms?.(p) ?? {}, cond = plainIf(wf.str(j.map, 'if')), own = def.cond ? condText(def.cond(p), timed) : '', end = ') && (' + own + ')';
    if (Object.entries(need).some(([k, v]) => perms[k] !== v && perms[k] !== 'write')) return null;
    if (own && cond !== own && !(cond.startsWith('(') && cond.endsWith(end))) return null;
    const keys: string[] = [];
    if (def.outputs) {
      const has = wf.entries(wf.get(j.map, 'outputs')?.value);
      if (has.length !== Object.keys(def.outputs).length || has.some((e) => def.outputs![e.key] !== wf.textOf(e.value)?.value.trim())) return null;
      keys.push('outputs');
    }
    if (g.type === 'deployPages') {
      const queue = wf.get(j.map, 'concurrency')?.value;
      if (wf.str(wf.get(j.map, 'environment')?.value, 'url').trim() !== PAGE_URL || wf.str(queue, 'group') !== 'pages' || wf.str(queue, 'cancel-in-progress') !== 'false') return null;
      keys.push('concurrency');
    }
    const got = block(g.type, g.props, g.x, j.steps, !!def.solo);
    return got && { ...got, keys, perms: need, cond: !own ? cond : cond === own ? '' : cond.slice(1, -end.length) };
  }

  const own = b.BLOCKS.cache.fields.find((f) => f.key === 'cacheKey')!.only!.is[0]!;
  function step(s: Step, many: boolean, saved: ReadonlySet<string>): OurBlock | null {
    const act = actionOf(s), one = (type: MoreType, props: Record<string, unknown>, x: StepInfo = {}): OurBlock | null => block(type, props, x, [s], true);
    if (act === 'actions/upload-artifact') {
      const name = withOf(s, 'name');
      return one('saveFiles', { artifact: many && name.endsWith(MANY) ? name.slice(0, -MANY.length) : name, path: wf.str(wf.get(s.map, 'with')?.value, 'path'), days: withOf(s, 'retention-days') }, { inMatrix: many });
    }
    if (act === 'actions/download-artifact') {
      const pattern = withOf(s, 'pattern'), name = pattern ? pattern.replace(/-\*$/, '') : withOf(s, 'name');
      return saved.has(name) ? one('getFiles', { artifact: name, path: withOf(s, 'path') }, pattern ? { many: true } : {}) : null;
    }
    if (act === 'actions/cache') {
      const kind = /^\$\{\{ runner\.os \}\}-(\w+)-/.exec(withOf(s, 'key'))?.[1] ?? '';
      return (kind && one('cache', { cacheFor: kind })) || one('cache', { cacheFor: own, cachePath: wf.str(wf.get(s.map, 'with')?.value, 'path'), cacheKey: withOf(s, 'key') });
    }
    if (s.run && wf.entries(s.map).every((e) => e.key === 'run' || e.key === 'name')) {
      const cmd = s.run.value.trim();
      for (const [language, list] of Object.entries(CHECKS) as [Lang, Readonly<Record<string, string>>][]) for (const [check, text] of Object.entries(list)) if (text === cmd) return one('checkCode', { language, check });
    }
    return null;
  }
  return { job, step };
}
