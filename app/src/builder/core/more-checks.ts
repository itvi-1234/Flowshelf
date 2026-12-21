// The checks of the blocks in more-blocks.ts: settings GitHub cannot use, blocks that need each
// other, and things to set up on GitHub that the file cannot do.
import type { Part } from './job-extra.ts';
import { envNameIssue, leavesOut, readsSecret } from './job-extra.ts';
import {
  actionsIn, CACHES, HUB, HUB_TOKEN, HUB_USER, isMore, MATRIX_KEY, PACKAGE_JSON, PUSHED_TAG, repoOf, secretOk, serviceVersion, SLACK,
  systemsOf, TYPED_TAG, urlName, VERSION_FILE, versionsOf,
} from './more-blocks.ts';
import type { AnyProps, Problem, SetupLang, StartProps } from './types.ts';
import { list, oneLine } from './yaml.ts';
import { isPlain } from '../play/patterns.ts';

export type View = {
  parts: Part[];
  // Every job that must pass before this one, not only the ones right above.
  above: Set<View>;
};
export interface CheckInput {
  views: View[];
  start: StartProps;
  startId: string;
  // Publish block: its title, and the names of the files its jobs save. null without one.
  publish: { title: string; saved: string[] } | null;
  // Blocks that publishing must wait for: tests and checks.
  gates: Array<{ id: string; name: string; view: View }>;
  // The YAML of a block's steps.
  yaml(part: Part): string;
  versionOk(lang: SetupLang, version: string): boolean;
  // Is there a pinned version of this action in a guide file?
  pinned(action: string): boolean;
  add(level: Problem['level'], text: string, node: string): void;
}

const SETUP_OF: Readonly<Record<string, string>> = { node: 'setupNode', python: 'setupPython', java: 'setupJava', go: 'setupGo' };
const INSTALLS: ReadonlySet<string> = new Set(['npmCi', 'runTests', 'checkCode']);
// The blocks that sign, deploy or put something where other people get it.
const SHIPS: ReadonlySet<string> = new Set(['githubRelease', 'releasePr', 'attest', 'buildImage', 'signImage', 'deployPages', 'cloudLogin']);
const isExpr = (s: string): boolean => s.includes('${{') || s.includes('}}');
// GitHub does not take these signs in the name of saved files.
export function artifactIssue(name: string): string {
  if (!name) return 'Give the saved files a name.';
  if (isExpr(name)) return 'Name of the saved files: ${{ }} does not work here.';
  return /["':<>|*?\\/]/.test(name) || name.length > 200 ? 'Name of the saved files: leave out " \' : < > | * ? \\ and /.' : '';
}
// The Save files block above a job with this name.
export function savedAbove(view: View, name: string): { part: Part; view: View } | null {
  for (const v of view.above) for (const part of v.parts) if (part.type === 'saveFiles' && oneLine(part.p.artifact) === name) return { part, view: v };
  return null;
}
export function imageAbove(view: View): Array<{ part: Part; view: View }> {
  return [...view.above].flatMap((v) => v.parts.filter((x) => x.type === 'buildImage').map((part) => ({ part, view: v })));
}
export function matrixOf(view: View): Part | undefined { return view.parts.find((x) => x.type === 'matrix' && (versionsOf(x.p).length > 0 || systemsOf(x.p).length > 0)); }

// The runs a job is limited to: 'tag', 'main' or ''. The publish jobs, which have no parts, run only on the default branch.
function runsOnly(v: View): string { return v.parts.length ? v.parts.map((x) => x.b.cond?.(x.p) ?? '').find(Boolean) ?? '' : 'main'; }

export function moreChecks(c: CheckInput): void {
  const { views, start: sp, add } = c, all = views.flatMap((v) => v.parts.map((part) => ({ part, view: v })));
  const saved = new Map<string, string>();
  const shipping = new Set<View>(views.filter((v) => v.parts.some((x) => ['githubRelease', 'attest', 'deployPages', 'cloudLogin'].includes(x.type))));

  if (sp.onSchedule && c.publish) {
    // In a timed run inputs.dry_run is empty, and GitHub reads empty == false as true.
    add('error', 'Do not mix a schedule with ' + c.publish.title + ': a timed run could publish too. Put the schedule in another workflow.', c.startId);
  }

  for (const { part, view } of all) {
    const { type, p, id } = part, more = (level: Problem['level'], text: string): void => add(level, text, id);
    if (!isMore(type)) continue;

    // ---- versions of the actions ----
    const uses = actionsIn(c.yaml(part)).filter((u) => !c.pinned(u.action)), repos = [...new Set(uses.map((u) => repoOf(u.action)))];
    const none = repos.filter((r) => !p.pins?.[r]);
    if (none.length) more('error', 'No version yet of ' + none.join(', ') + '. It is looked up on GitHub. If this stays, open the block and press Look up.');
    for (const r of repos) { const gone = p.pins?.[r]?.gone; if (gone?.length) more('warn', r + ' ' + p.pins![r]!.ref + ' has no input named ' + gone.join(', ') + '. Read its page before you use this file.'); }

    // ---- wait for the tests ----
    if (SHIPS.has(type)) {
      const late = c.gates.filter((g) => g.view !== view && !view.above.has(g.view) && !(type === 'buildImage' && g.view.above.has(view)));
      if (late.length) more('warn', 'It does not wait for ' + late[0]!.name + '. Put it below that block, or it also runs when that block fails.');
      if (/\b(?:always|failure|cancelled)\s*\(|![\s(]*success\s*\(/i.test(oneLine(p.jobIf).replace(/'[^']*'/g, "''"))) more('warn', 'Run only if: this block runs only when all blocks above it passed. always(), failure() and cancelled() do not change that.');
    }

    // ---- when it can run ----
    const only = part.b.cond?.(p), never = (only === 'tag' && [...view.above].some((v) => runsOnly(v) === 'main')) || (only === 'main' && [...view.above].some((v) => runsOnly(v) === 'tag'));
    if (never) more('warn', 'It never runs: ' + (only === 'tag' ? 'it needs a pushed tag, and a block above it runs only on your default branch. Pick another tag here.' : 'it needs your default branch, and a block above it runs only for a pushed tag.'));
    else if (type === 'depReview') { if (!sp.onPR) more('warn', 'It works only on pull requests. Tick On a pull request in Start.'); }
    else if (part.b.cond && !sp.onPush && !sp.onTag && !sp.onManual && !sp.onSchedule) more('warn', 'It never runs: this workflow starts only on pull requests, and this block leaves those out.');
    else if (part.b.cond?.(p) === 'main' && !sp.onPush && !sp.onManual && !sp.onSchedule) more('warn', 'It never runs: it needs your default branch. Tick a push, or by hand, in Start.');

    // ---- files by name ----
    const wants = type === 'githubRelease' ? oneLine(p.attach) : type === 'getFiles' || type === 'attest' || type === 'deployPages' ? oneLine(p.artifact) : null;
    if (wants !== null && (wants || type !== 'githubRelease')) {
      const wrong = artifactIssue(wants), from = savedAbove(view, wants);
      if (wrong) more('error', wrong);
      else if (!from && [...view.above].some((v) => v.parts.some((x) => x.type === 'saveFiles'))) {
        const names = [...view.above].flatMap((v) => v.parts.filter((x) => x.type === 'saveFiles').map((x) => oneLine(x.p.artifact)));
        more('error', 'No Save files block above it has the name "' + wants + '". There is: ' + names.join(', ') + '.');
      } else if (from && matrixOf(from.view)) {
        if (type === 'deployPages') more('error', 'The files come from a job that runs many times. Save the site in a job without Run on many versions.');
        else if (type === 'githubRelease') more('info', 'The files come from a job that runs many times. Give the files of each run other names: a release takes each name only once.');
        else if (type === 'getFiles') more('info', 'The files come from a job that runs many times. Each run gets its own folder: ' + (oneLine(p.path) || '.') + '/' + wants + '-0, ' + wants + '-1 and so on.');
      }
    }

    if (sp.onSchedule && (type === 'buildImage' || type === 'deployPages' || type === 'cloudLogin') && !/schedule/.test(oneLine(view.parts[0]!.p.jobIf)) && !leavesOut(view.parts[0]!.p.jobIf, 'schedule')) {
      more('info', "It runs at the set time too, not only after a push. To stop that, fill in Run only if: github.event_name != 'schedule'.");
    }

    switch (type) {
      case 'matrix': matrixChecks(c, part, view, more); break;
      case 'services': {
        const twins = view.parts.filter((x) => x.type === 'services' && x.id !== id), wrong = p.envName && oneLine(p.envName) ? envNameIssue(oneLine(p.envName)) : '';
        if (twins.some((x) => x.p.service === p.service)) more('error', 'This job has two ' + p.service + ' blocks. Remove one.');
        else if (twins.some((x) => urlName(x.p) === urlName(p))) more('error', 'Two databases of this job use the name ' + urlName(p) + '. Give one of them another name.');
        if (wrong) more('error', 'Name of the variable: ' + wrong);
        if (!/^[A-Za-z0-9_][\w.-]{0,127}$/.test(serviceVersion(p))) more('error', 'Version: write a version of the ' + p.service + ' image, like ' + (p.service === 'MySQL' ? '8.4' : p.service === 'Redis' ? '8' : '18') + '.');
        const m = matrixOf(view);
        if (m && systemsOf(m.p).length) more('error', 'A database runs only on Linux. Untick Windows and macOS in Run on many versions.');
        if (Object.hasOwn(view.parts[0]!.p.jobEnv ?? {}, urlName(p))) more('info', 'The job settings already have ' + urlName(p) + ', so that value is used.');
        break;
      }
      case 'saveFiles': {
        const name = oneLine(p.artifact), wrong = artifactIssue(name), key = name.toLowerCase(), days = oneLine(p.days);
        if (wrong) more('error', wrong);
        else if (saved.has(key)) more('error', 'Another Save files block has the name "' + name + '" too. Give this one another name.');
        else if (c.publish?.saved.includes(key)) more('error', c.publish.title + ' uses the name "' + name + '" itself. Pick another name.');
        else if (matrixOf(view)) {
          // The later jobs ask for name-*.
          const near = all.filter((x) => x.part.type === 'saveFiles' && x.part !== part).map((x) => oneLine(x.part.p.artifact)).concat(c.publish?.saved ?? []).find((x) => x.toLowerCase().startsWith(key + '-'));
          if (near) more('error', 'The files of this job are saved as ' + name + '-0, ' + name + '-1 and so on. The name "' + near + '" starts the same, so they would be mixed. Pick another name.');
          else if (/[[\]{}()!+@]/.test(name)) more('error', 'Name of the saved files: in a job that runs many times, leave out [ ] { } ( ) ! + and @.');
        }
        saved.set(key, id);
        const paths = String(p.path ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
        if (!paths.length) more('error', 'Say which files or folder to save.');
        else if (paths.some((x) => /^(?:\.\/?|\*\*?|\/|~\/?)$/.test(x))) more('warn', 'This saves everything, maybe also files with secrets. Name only the folder you need.');
        if (!/^\d{1,2}$/.test(days) || +days < 1 || +days > 90) more('error', 'Keep for how many days: write a number from 1 to 90.');
        break;
      }
      case 'getFiles': if (/^~?\/|^\.\.(?:\/|$)/.test(oneLine(p.path))) more('warn', 'Put the files in a folder of the job, such as dist.'); break;
      case 'cache': {
        const at = view.parts.indexOf(part), kind = CACHES[p.cacheFor!];
        if (!kind && !String(p.cachePath ?? '').trim()) more('error', 'Say which folders to keep.');
        if (!kind && !oneLine(p.cacheKey)) more('error', 'Add a key.');
        if (!kind && readsSecret(p.cacheKey)) more('error', 'Key: do not use a secret in it. A key is not kept secret.');
        if (view.parts.some((x) => x.type === 'cloudLogin')) more('warn', 'This job signs in to a cloud. Take the cache out of it: someone who can write to the cache could run code in it.');
        if (view.parts.slice(0, at).some((x) => INSTALLS.has(x.type))) more('warn', 'Put it above the block that installs packages, or it does not help.');
        const twin = view.parts.findIndex((x) => x.type === 'cache' && x.p.cacheFor === p.cacheFor);
        if (kind && twin !== at) more('warn', 'This job already keeps the packages of ' + p.cacheFor + '. Remove one.');
        const m = matrixOf(view);
        if (kind && !kind.any && m && systemsOf(m.p).length) more('warn', 'These folders are the ones of Linux. On Windows and macOS this cache keeps nothing.');
        // The files of this job end up in a release.
        const names = view.parts.filter((x) => x.type === 'saveFiles').map((x) => oneLine(x.p.artifact));
        if ([...shipping].some((v) => v.above.has(view) && v.parts.some((x) => x.type !== 'saveFiles' && names.includes(oneLine(x.type === 'githubRelease' ? x.p.attach : x.p.artifact))))) {
          more('warn', 'The files of this job are released. Take the cache out of this job: someone who can write to the cache could change them.');
        }
        break;
      }
      case 'githubRelease':
        if (p.tagFrom === PUSHED_TAG && !sp.onTag && !never) more('warn', 'It runs only for a pushed tag. Tick On a pushed tag in Start, or pick another tag here.');
        if (p.tagFrom === TYPED_TAG && !oneLine(p.tag)) more('error', 'Type the name of the tag.');
        if (p.tagFrom === TYPED_TAG && readsSecret(p.tag)) more('error', 'Tag name: do not use a secret in it. Everyone can read a tag.');
        if (p.tagFrom === PACKAGE_JSON || p.tagFrom === VERSION_FILE) more('info', 'Each new version in ' + (p.tagFrom === PACKAGE_JSON ? 'package.json' : 'VERSION') + ' on your default branch gets one release. The same version again changes nothing.');
        if (all.some((x) => x.part.type === 'releasePr')) more('warn', 'Release pull request makes the GitHub release too. Keep one of the two.');
        break;
      case 'releasePr':
        if (oneLine(p.storedAs)) { if (!secretOk(p.storedAs)) more('error', 'Write only the name of the secret, like RELEASE_TOKEN. Never the token.'); }
        else more('info', 'GitHub starts no checks on a pull request made with the built-in token, and no workflow for its tag. For that, save a token of your own as a secret and write its name here.');
        more('info', 'It needs a repo setting: Settings, Actions, General, Allow GitHub Actions to create and approve pull requests.');
        break;
      case 'attest':
        if (all.some((x) => x.part.type === 'githubRelease' && oneLine(x.part.p.attach) === oneLine(p.artifact) && !x.view.above.has(view))) more('warn', 'Make a GitHub release has the same files and does not wait for this block, so files without a signature can go out. Put the release below this block.');
        more('info', 'In a private repo this needs GitHub Enterprise Cloud.');
        break;
      case 'codeScan': more('info', 'If your repo has the default setup of code scanning, turn it off first: GitHub takes only one of them. A private repo needs a paid plan.');
        if (p.scanLang === 'java-kotlin') more('info', 'It reads Java, but not Kotlin.');
        break;
      case 'buildImage': imageChecks(c, part, view, more); break;
      case 'scanImage': case 'signImage':
        if (imageAbove(view).length > 1) more('error', 'More than one image is built above it. It cannot tell which one you mean.');
        if (type === 'signImage' && !views.some((v) => view.above.has(v) && v.parts.some((x) => x.type === 'scanImage'))) more('info', 'Put Scan the image above it to sign only images that passed.');
        break;
      case 'deployPages':
        if (all.find((x) => x.part.type === type)!.part !== part) more('error', 'A repo has one Pages site, and another block deploys to it too. Remove one.');
        more('info', 'It needs a repo setting: Settings, Pages, Source, GitHub Actions.'); break;
      case 'cloudLogin': cloudChecks(c, part, view, more); break;
      case 'notify':
        if (!view.above.size) more('error', 'Put it below the blocks it must watch.');
        if (views.some((v) => v.above.has(view))) more('warn', 'The blocks below it never run: this one runs only after a failure. Put it last.');
        if (p.tell === SLACK && !secretOk(p.storedAs)) more('error', 'Write only the name of the secret, like SLACK_WEBHOOK_URL. Never the address itself.');
        break;
      default: break;
    }
  }
}

type More = (level: Problem['level'], text: string) => void;

function matrixChecks(c: CheckInput, part: Part, view: View, more: More): void {
  const { p } = part, versions = versionsOf(p), systems = systemsOf(p), lang = p.matrixLang!;
  if (view.parts.findIndex((x) => x.type === 'matrix') !== view.parts.indexOf(part)) { more('error', 'This job has two Run on many versions blocks. Remove one.'); return; }
  if (!versions.length && !systems.length) { more('error', 'Add versions, or tick a system.'); return; }
  if (versions.some(isExpr)) more('error', 'Versions: ${{ }} does not work here.');
  else if (Object.hasOwn(MATRIX_KEY, lang)) {
    const odd = versions.find((v) => !c.versionOk(lang as SetupLang, v));
    if (odd) more('warn', 'Versions: "' + odd.slice(0, 30) + '" does not look like a version.');
    if (versions.length) {
      const setups = view.parts.filter((x) => x.type === SETUP_OF[lang]);
      if (!setups.length) more('error', 'No block in this job sets up ' + lang + ', so the versions are not used. Add it to this job.');
    }
  }
  const runs = (versions.length || 1) * (systems.length || 1);
  if (runs > 256) more('error', 'This makes ' + runs + ' runs of the job. GitHub allows 256.');
  else if (runs > 20) more('warn', 'This makes ' + runs + ' runs of the job each time. In a private repo each one costs minutes.');
  else if (runs === 1) more('info', 'With one version and one system the job runs once. Add another one.');
  if (systems.length) more('info', 'In a private repo, macOS and Windows use up your free minutes faster than Linux.');
}

// Two images with one name get the same tags.
function imageKey(p: AnyProps): string { return (p.registry + '/' + (oneLine(p.imageName) || '${{ github.repository }}')).toLowerCase().replace(/\s/g, ''); }
function imageChecks(c: CheckInput, part: Part, view: View, more: More): void {
  const { p } = part, name = oneLine(p.imageName), images = c.views.flatMap((v) => v.parts.filter((x) => x.type === 'buildImage'));
  if (images.find((x) => imageKey(x.p) === imageKey(p)) !== part) more('error', 'Another block builds an image with the same name, so one would replace the other. Give this one another image name.');
  if (readsSecret(name)) more('error', 'Image name: do not use a secret in it. GitHub hides it from the jobs that scan and sign the image. Use a variable: ${{ vars.NAME }}.');
  if (name && !isExpr(name) && !/^[A-Za-z0-9]+(?:[._-]+[A-Za-z0-9]+)*(?:\/[A-Za-z0-9]+(?:[._-]+[A-Za-z0-9]+)*)*$/.test(name)) more('error', 'Image name: write it like owner/name, without the registry and without a tag.');
  else if (/^(?:ghcr\.io|docker\.io)\//i.test(name)) more('error', 'Image name: leave out the registry. It is set above.');
  if (p.registry === HUB) {
    if (!name) more('error', 'Image name: Docker Hub needs one, like owner/name.');
    more('info', 'Save your Docker Hub user name on GitHub as the variable ' + HUB_USER + ', and an access token as the secret ' + HUB_TOKEN + '. Do not use your password.');
  }
  for (const [label, v] of [['Folder to build', p.context], ['Dockerfile', p.dockerfile]] as const) if (/^~?\/|(?:^|\/)\.\.(?:\/|$)/.test(oneLine(v))) more('error', label + ': write a path inside your repo.');
  const later = p.latest && c.gates.find((g) => g.view.above.has(view));
  if (later) more('warn', 'latest moves before ' + later.name + ' is done, so people can get an image that fails it. Untick latest if you do not want that.');
  if (p.latest && !c.start.onPush && !c.start.onManual) more('info', 'latest moves only in runs on your default branch.');
}

function cloudChecks(c: CheckInput, part: Part, view: View, more: More): void {
  const { p } = part, set = view.parts[0]!.p;
  if (matrixOf(view)) more('warn', 'This job has Run on many versions, so it deploys once for each version, also when another one fails. Put Run on many versions in the job with your tests.');
  if (c.gates.some((g) => g.view === view)) more('warn', 'The tests in this job can use the cloud sign-in, and so can the packages they load. Put the tests above this block.');
  const wide = c.start.onPush ? list(oneLine(c.start.branches)).find((b) => !b.startsWith('!') && !isPlain(b)) : '';
  if (wide && !oneLine(set.jobIf) && !oneLine(set.jobEnvironment)) more('warn', 'It runs for every branch in Start, also the ones of "' + wide + '". To deploy from one branch, fill in Run only if: github.ref == \'refs/heads/' + (c.start.defaultBranch ?? 'main') + "'.");
  if (p.cloud === 'Google Cloud') more('info', 'The sign-in is kept in a file named gha-creds-*.json, next to your code. Add that name to .gitignore, .dockerignore and .gcloudignore, so it is not sent along.');
  const need: ReadonlyArray<readonly [string, unknown]> = p.cloud === 'Azure' ? [['the client id', p.clientId], ['the tenant id', p.tenantId], ['the subscription id', p.subscription]]
    : p.cloud === 'Google Cloud' ? [['the provider', p.provider], ['the service account', p.account]] : [['the role', p.role], ['the region', p.region]];
  const empty = need.filter(([, v]) => !oneLine(v)).map(([k]) => k);
  if (empty.length) more('error', 'Fill in ' + empty.join(' and ') + '.');
  if (p.cloud === 'AWS' && oneLine(p.role) && !isExpr(oneLine(p.role)) && !/^arn:aws[\w-]*:iam::\d{12}:role\/\S+$/.test(oneLine(p.role))) more('warn', 'This does not look like the ARN of a role. It looks like arn:aws:iam::123456789012:role/deploy.');
  more('info', 'In ' + p.cloud + ', trust only this repo and one branch or environment. If every repo is trusted, anyone on GitHub can sign in.' + (oneLine((p as AnyProps).jobEnvironment) ? '' : ' An environment in the job settings makes that easier.'));
}
