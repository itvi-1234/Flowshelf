// Does a shell command run tests? A guess from the names of well known test tools, so the user can
// always say it is wrong (the isTest setting of Run a command). It looks at the commands the
// script runs: not at the words of an echo or at comments. The name of a script file that it runs
// counts, as in ./run-tests.sh.
import { bare, commands } from '../../check/shell.ts';
import type { CommandProps } from './types.ts';

// A script without any of these words is not read at all.
const HINT = /test|spec|jest|mocha|jasmine|karma|\bava\b|\btap\b|tox|nox|e2e|cypress|verify|check|tarpaulin|llvm-cov|ginkgo|\bunit|\bt\b/i;
const JS_TOOL = /^(?:npm|pnpm|yarn|bun)$/;
// What these do with a package named jest or a file named test is not a run of tests.
const JS_OTHER = /^(?:install|i|add|ci|remove|rm|uninstall|update|up|upgrade|link|unlink|publish|pack|view|info|why|ls|list|config|set|get|pkg|version|init|create|audit|outdated|cache|store|login|whoami|import|help)$/;
// The first or the last part of a script name says test: test, test:unit, unit-test. A script that
// only gets something ready for the tests, such as build:test, does not count.
const READY = /^(?:build|compile|clean|lint|format|fmt|setup|prepare|pre|post|install|generate|gen|typecheck|types|tsc|start|serve|watch|update)$/;
function isScript(name: string): boolean {
  const parts = name.toLowerCase().split(/[:._/-]+/).filter(Boolean), first = parts[0] ?? '', last = parts[parts.length - 1] ?? '';
  const says = (x: string): boolean => /^(?:tests?|e2e|spec)$/.test(x);
  return !parts.some((x) => READY.test(x)) && (says(first) || says(last) || name === 'unit');
}
const ALWAYS = /^(?:vitest|jest|mocha|ava|tap|jasmine|karma|pytest|py\.test|unittest|tox|nox|nose2|trial|rspec|phpunit|pest|ctest|bats|gotestsum|ginkgo|tarpaulin|web-test-runner|wtr)$/;
// Wrappers that measure or repeat the command behind them.
const WRAPS = /^(?:nyc|c8|cross-env|cross-env-shell|dotenv|timeout|nice|retry|stdbuf)$/;
const GRADLE = /^(?::?[\w.-]+:)*(?:test|verify|check|[a-z]\w*Tests?|test[A-Z]\w*)$/;

function base(w: string): string { return w.slice(w.lastIndexOf('/') + 1); }
const FILE = /\.(?:sh|bash|zsh|[cm]?[jt]s|py|rb|php|pl|ps1|bat|cmd)$/i;
const FILE_RUNNER = /^(?:(?:ba|da|z)?sh|node|bun|tsx|ts-node|python[\d.]*|ruby|php|perl|pwsh)$/;
// ./test.sh, scripts/run-tests, node test.js: a file named like a test script.
function isTestFile(w: string): boolean { return (w.includes('/') || FILE.test(w)) && isScript(base(w).replace(FILE, '')); }

function runsTests(given: string[], depth: number): boolean {
  const w = bare(given), tool = base(w[0] ?? ''), args = w.slice(1);
  if (args.some((x) => /^(?:--help|--version|--collect-only|--list|--listTests|--no-run)$/.test(x))) return false;
  // The words that are not options, up to a -- (what follows goes to the tool behind it).
  const end = args.indexOf('--'), rest = (end < 0 ? args : args.slice(0, end)).filter((x) => !x.startsWith('-')), sub = rest[0] ?? '';
  const has = (x: string): boolean => rest.includes(x);
  if (isTestFile(w[0] ?? '')) return true;
  // node --check test.js and python -m tool test.py do something else with the file.
  if (FILE_RUNNER.test(tool) && isTestFile(sub) && !args.some((x) => /^-(?:-check|c|m|n|e|p)$/.test(x))) return true;
  if (depth < 3) {
    if (/^(?:ba|da|z)?sh$/.test(tool) || tool === 'eval') {
      const at = args.findIndex((x) => /^-[a-z]*c$/.test(x));
      const script = tool === 'eval' ? args.join(' ') : at >= 0 ? args[at + 1] : undefined;
      return script !== undefined && looks(script, depth + 1);
    }
    if (WRAPS.test(tool)) {
      let k = 1;
      while (k < w.length && /^-|^\d+(?:\.\d+)?[smhd]?$|^[A-Za-z_]\w*=/.test(w[k]!)) k++;
      return k < w.length && runsTests(w.slice(k), depth + 1);
    }
    // coverage run -m pytest
    if (tool === 'coverage' && sub === 'run') {
      const m = args.indexOf('-m');
      return m >= 0 && m + 1 < args.length && runsTests(args.slice(m + 1), depth + 1);
    }
  }
  if (JS_TOOL.test(tool)) {
    // The script can follow an option with a value (--prefix web) or the name of a workspace.
    const run = rest.findIndex((x) => /^(?:run|run-script)$/.test(x)), other = rest.findIndex((x) => JS_OTHER.test(x));
    if (other >= 0 && (run < 0 || other < run) && !rest.slice(0, other).some((x) => /^tests?(?:[:_-]|$)/.test(x))) return false;
    if (run >= 0) return isScript(rest[run + 1] ?? '');
    if (tool === 'npm' && /^(?:t|tst|it|cit|install-test|install-ci-test)$/.test(sub)) return true;
    return rest.slice(0, 5).some((x) => ALWAYS.test(x) || /^tests?(?:[:_-]|$)/.test(x)) || ((tool === 'pnpm' || tool === 'yarn') && isScript(sub));
  }
  if (ALWAYS.test(tool)) return !/^(?:init|install)$/.test(sub);
  if (/^python[\d.]*$/.test(tool)) return /^(?:setup|manage)\.py$/.test(base(sub)) && rest[1] === 'test';
  switch (tool) {
    case 'node': return args.includes('--test');
    case 'go': case 'dotnet': case 'deno': case 'swift': case 'bazel': case 'hatch': case 'flutter': case 'dart': case 'mix': case 'zig': case 'composer': case 'rails': case 'sbt': case 'ng': case 'playwright': return has('test');
    case 'cypress': return sub === 'run';
    case 'cargo': case 'cross': {
      const first = sub.startsWith('+') ? rest[1] : sub;
      return /^(?:test|t|tarpaulin|llvm-cov)$/.test(first ?? '') || (first === 'nextest' && has('run'));
    }
    case 'mvn': case 'mvnw': return rest.some((x) => /^(?:test|verify|integration-test|surefire:test|failsafe:integration-test)$/.test(x)) && !skips(args);
    case 'gradle': case 'gradlew': return rest.some((x) => GRADLE.test(x) && !leftOut(args, x)) && !skips(args);
    case 'make': case 'just': case 'task': case 'rake': return rest.some((x) => x === 'check' || isScript(x));
    case 'turbo': case 'nx': case 'lerna': return rest.some((x) => isScript(x) || /:test$/.test(x)) || args.some((x) => /^--targets?=(?:.*,)?test(?:,|$)/.test(x));
    default: return false;
  }
}
function skips(args: string[]): boolean { return args.some((x) => /^-D(?:skipTests|maven\.test\.skip)(?:=true)?$/.test(x)); }
// gradle -x test: the task named after -x does not run.
function leftOut(args: string[], task: string): boolean { return args.some((x, i) => x === task && /^(?:-x|--exclude-task)$/.test(args[i - 1] ?? '')); }

function looks(command: string, depth: number): boolean { return HINT.test(command) && commands(command.replace(/\r\n?/g, '\n')).some((c) => runsTests(c.words, depth)); }

// The answers of the last commands: a graph asks for the same ones many times.
const known = new Map<string, boolean>();
export function looksLikeTest(command: string): boolean {
  const before = known.get(command);
  if (before !== undefined) return before;
  const is = looks(command, 0);
  if (known.size >= 200) known.clear();
  known.set(command, is);
  return is;
}

// The name of a step that says it runs the tests: Run tests, Unit tests.
const NAME = /^(?:run\s+)?(?:(?:all|the|unit|integration|e2e|smoke|npm|python|go|rust|java)\s+){0,3}tests?$/i;

// Does a Run a command block with these settings count as a test? What the user says wins.
export function commandIsTest(p: Pick<Partial<CommandProps>, 'command' | 'isTest' | 'name'>): boolean {
  const command = typeof p.command === 'string' ? p.command : '';
  return p.isTest ?? (looksLikeTest(command) || (!!command.trim() && typeof p.name === 'string' && NAME.test(p.name.trim())));
}
