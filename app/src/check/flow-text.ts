// Text from other people that runs as code in a second place: eval, bash -c, ssh, and actions that
// take a script. And how each shell reads a value from env.
import { ANY_TEXT, at, TEXT } from './flow-values.ts';
import type { Origin } from './flow-values.ts';
import { actionOf } from './parse.ts';
import type { Step } from './parse.ts';
import { placeFrom, placeOf, runsOn, short } from './rules.ts';
import type { Ctx } from './rules.ts';
import { base, RAN } from './shell.ts';
import type { Cmd } from './shell.ts';
import { findExprs } from './taint.ts';

// ---------- how to read a value from env ----------
// name: a variable for the example.
export function envAdvice(c: Ctx, s: Step, name = 'TEXT'): string {
  const start = 'Put it under env: in this step, for example as ' + name + '. ';
  if (actionOf(s) === 'actions/github-script') return start + 'Then write process.env.' + name + ' in the script, without quotes.';
  const sh = c.shellText(s), names = runsOn(c.wf, s.job);
  if (/^python/i.test(sh)) return start + 'Then write os.environ["' + name + '"] in the script, with import os at the top.';
  if (/^cmd/i.test(sh)) return start + 'cmd would still run %' + name + '% as a command, so also set shell: pwsh and write $env:' + name + '.';
  if (/^(?:pwsh|powershell)/i.test(sh) || (!sh && /windows/i.test(names) && !/ubuntu|macos|linux|\$\{\{/i.test(names))) return start + 'Then write $env:' + name + ' in the script. In PowerShell, $' + name + ' alone is empty.';
  if (c.shell(s) === 'bash') return start + 'Then write "$' + name + '" in the script, with the quotes.';
  if (sh) return start + 'Then read that variable in the script.';
  return start + 'Then write "$' + name + '" in the script on Linux and macOS, or $env:' + name + ' on Windows.';
}

// ---------- text that is read as code once more ----------
const SHELL = /^(?:ba|z|da|k)?sh$/, CODE = /^(?:python[\d.]*|node|ruby|perl|php|pwsh|powershell|deno|bun)$/;
const NAME = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;
// The words that a command runs as code, with only what the shell fills in.
// feeds: the command that sends its output to this one.
function asCode(cmds: readonly Cmd[], i: number, feeds: ReadonlyMap<number, Cmd>): string[] {
  const c = cmds[i]!, tool = base(c.words[0]!), rest = c.live.slice(1);
  if (tool === 'eval') return rest;
  if (tool === 'ssh') return [...rest, c.doc];
  if (!SHELL.test(tool) && !CODE.test(tool)) return [];
  const k = c.words.findIndex((w, n) => n > 0 && (SHELL.test(tool) ? /^-[a-z]*c[a-z]*$/ : /^(?:-\w*[ce]|--eval|-Command)$/i).test(w));
  if (k > 0) return [c.live[k + 1] ?? ''];
  // With no file of its own, it runs what comes in.
  if (c.words.slice(1).some((w) => w !== '-' && !/^-[a-z]+$/.test(w)) && !c.doc && !c.here) return [];
  const before = feeds.get(i);
  return [c.doc, c.here, ...(before && /^(?:echo|printf)$/.test(before.words[0]!) ? before.live.slice(1) : [])];
}

export function runAgain(c: Ctx, risky: boolean): void {
  const { wf, add, flow } = c;
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    if (!s.run || /^python/.test(c.shellText(s))) continue;
    const cmds = c.cmds(s), feeds = new Map<number, Cmd>(), hits: { cmd: Cmd; name: string; what: string; origin: Origin }[] = [];
    for (const x of cmds) if (x.into >= 0 && !feeds.has(x.into)) feeds.set(x.into, x);
    cmds.forEach((cmd, i) => {
      for (const word of asCode(cmds, i, feeds)) {
        for (const m of word.replaceAll(RAN, ' ').matchAll(NAME)) {
          const name = (m[1] ?? m[2])!, origin = flow.shell(s, name, TEXT);
          if (origin !== 'no') hits.push({ cmd, name, what: base(cmd.words[0]!), origin });
        }
      }
    });
    for (const m of s.run.value.matchAll(/^[^#\n]*\b(iex|Invoke-Expression)\b[^\n]*?\$(?:env:(\w+)|\{env:(\w+)\})/gim)) {
      const name = (m[2] ?? m[3])!, origin = flow.shell(s, name, TEXT);
      if (origin !== 'no') hits.push({ cmd: { ...EMPTY, at: m.index }, name, what: m[1]!, origin });
    }
    const first = hits.find((h) => h.origin === 'yes') ?? hits[0];
    if (!first) continue;
    const sure = first.origin === 'yes', place = placeFrom(wf, s.run, first.cmd.at, first.what);
    add({
      rule: 'untrusted-text', severity: !sure ? 'medium' : risky ? 'high' : 'medium', ...place,
      title: (sure ? '' : 'Maybe: ') + first.what + ' runs $' + short(first.name) + ' as code' + (hits.length > 1 ? ' (and ' + (hits.length - 1) + ' more in this step)' : ''),
      why: (sure ? 'Other people can write this text. ' : 'It is made from text that other people can write, and this page cannot tell what is left of it. ') + 'Quotes do not help here: ' + first.what + ' reads the text once more, so it can become a command.',
      how: SHELL.test(first.what) ? "Give it as an argument: bash -c 'echo \"$1\"' _ \"$" + short(first.name) + '".' : first.what === 'ssh' ? 'Do not send it as a part of the command. Send it through the input of ssh, and read it there as text only.' : 'Do not build a command from this text. Use the variable in a normal command, in quotes.',
      fix: null,
    });
  }
}
const EMPTY: Cmd = { words: ['iex'], live: ['iex'], at: 0, piped: false, to: '', into: -1, reads: false, doc: '', lines: '', here: '', subs: [], host: -1, gives: '' };

// ---------- actions that take a script ----------
// These inputs are commands, by the action.yml of each one.
const RUNS_INPUT: ReadonlyMap<string, readonly string[]> = new Map([
  ['appleboy/ssh-action', ['script']], ['nick-fields/retry', ['command', 'on_retry_command']], ['azure/cli', ['inlinescript']],
  ['reactivecircus/android-emulator-runner', ['script']], ['addnab/docker-run-action', ['run']], ['uraimo/run-on-arch-action', ['run']],
  ['vmactions/freebsd-vm', ['run', 'prepare']], ['cross-platform-actions/action', ['run']],
]);
const LIKE_CODE = /^(?:(?:inline|pre|post)?[-_]?(?:script|run|commands?|cmd|exec)|(?:shell|bash)[-_]?(?:script|commands?))$/i;

export function scriptInputs(c: Ctx, risky: boolean): void {
  const { wf, add, flow } = c;
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    const act = actionOf(s);
    if (!act || act === 'actions/github-script') continue;
    for (const e of wf.entries(wf.get(s.map, 'with')?.value)) {
      const known = !!RUNS_INPUT.get(act)?.includes(e.key.toLowerCase());
      if (!known && !LIKE_CODE.test(e.key)) continue;
      const t = wf.textOf(e.value), hit = t && findExprs(t.value).map((x) => ({ x, origin: flow.expr(at(s), x.body, TEXT) })).filter((h) => h.origin !== 'no').sort((a, b) => Number(b.origin === 'yes') - Number(a.origin === 'yes'))[0];
      if (!t || !hit) continue;
      const sure = known && hit.origin === 'yes', text = '${{ ' + short(hit.x.body) + ' }}';
      add({
        rule: 'untrusted-text', severity: sure && risky ? 'high' : 'medium', ...placeOf(wf, t, t.value.slice(hit.x.from, hit.x.to)),
        title: text + (known ? ' goes into a script of ' : ' may go into a script of ') + short(act),
        why: (hit.origin === 'yes' ? 'Other people can write this text. ' : 'It is made from text that other people can write, and this page cannot tell what is left of it. ') +
          (known ? 'The action runs its input ' + e.key + ' as commands, so the text can become a command.' : 'By its name, the input ' + short(e.key) + ' can be code that runs. This page cannot see what the action does with it.'),
        how: 'Do not paste it into that input. Look in the README of the action for a way to pass it as a variable, and use it in quotes there.', fix: null,
      });
    }
  }
}

// ---------- values that nobody can follow ----------
// One line under the result for a script that gets a value this page cannot read.
export function unreadText(c: Ctx): void {
  const { wf, flow } = c;
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    const js = actionOf(s) === 'actions/github-script', script = js ? wf.textOf(wf.get(wf.get(s.map, 'with')?.value, 'script')?.value) : s.run;
    if (!script?.value.includes('${{')) continue;
    const e = findExprs(script.value).find((x) => flow.expr(at(s), x.body, ANY_TEXT) === 'unsure' && flow.expr(at(s), x.body, TEXT) === 'no');
    if (!e) continue;
    c.unsure.push('Line ' + wf.lineAt(placeOf(wf, script, script.value.slice(e.from, e.to)).from) + ' puts ${{ ' + short(e.body) + ' }} into a script. This page cannot tell if other people can write that text.');
    return;
  }
}
