// Long runs of spaces, tabs, quotes or colons must not make the reader slow: each case is
// 200,000 characters and must take less than 200 ms. A reader that takes time growing with
// the square of the length needs many seconds here.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { parseActionRef, parseActionYaml } from '../../src/builder/core/action-meta.ts';

const N = 200000, LIMIT_MS = 200;
const sp = (n: number): string => ' '.repeat(n);
const tabs = (n: number): string => '\t'.repeat(n);
const HEAD = 'runs:\n  using: node20\n';

export const YAML_CASES: Record<string, string> = {
  'spaces in a value': HEAD + 'name: x' + sp(N) + 'y\n',
  'spaces at the end of a value': HEAD + 'name: x' + sp(N) + '\n',
  'spaces in a key': HEAD + 'a' + sp(N) + 'b: x\n',
  'spaces before the colon of a key': HEAD + 'ab' + sp(N) + ': x\n',
  'tabs in a value': HEAD + 'name: x' + tabs(N) + 'y\n',
  'tabs after a key': HEAD + 'name:' + tabs(N) + 'x\n',
  'spaces in an input description': HEAD + 'inputs:\n  a:\n    description: x' + sp(N) + 'y\n',
  'spaces then # in a value': HEAD + 'name: x' + sp(N) + '#c\n',
  'space-# pairs in a value': HEAD + 'name: a' + ' #'.repeat(N / 2) + '\n',
  'spaces then : in a value': HEAD + 'name: a' + sp(N) + ':\n',
  'colons in a value': HEAD + 'name: a' + ':a'.repeat(N / 2) + '\n',
  'colons in a key': HEAD + 'a:'.repeat(N / 2) + ' x\n',
  'space-colon pairs': HEAD + 'a' + ' :'.repeat(N / 2) + ' x\n',
  'single quotes': HEAD + "name: '" + "''".repeat(N / 2) + "'\n",
  'double quotes with spaces': HEAD + 'name: "' + sp(N) + '"\n',
  'escaped double quotes': HEAD + 'name: "' + '\\"'.repeat(N / 2) + '"\n',
  'hex escapes': HEAD + 'name: "' + '\\x41'.repeat(N / 4) + '"\n',
  'an open quote': HEAD + 'name: "' + sp(N) + '\n',
  'a quoted key with spaces': HEAD + '"' + sp(N) + '": x\n',
  'quoted value over many lines': HEAD + 'name: "a' + '\n'.repeat(N) + 'b"\n',
  'spaces in a [ ] list': HEAD + 'name: [a' + sp(N) + 'b]\n',
  'new lines in a [ ] list': HEAD + 'name: [a' + '\n '.repeat(N / 2) + ']\n',
  'space-# in a [ ] list': HEAD + 'name: [a' + ' #'.repeat(N / 2) + '\n]\n',
  'many continued lines': HEAD + 'name: a\n' + '  b\n'.repeat(N / 4),
  'many empty lines in a block scalar': HEAD + 'name: |\n' + '\n'.repeat(N),
  'space-only lines in a block scalar': HEAD + 'name: |\n' + (sp(50) + '\n').repeat(N / 51) + 'x: y\n',
  'deep - lists on every line': HEAD + 'name:\n' + ('  ' + '- '.repeat(99) + 'x\n').repeat(N / 200),
  'many anchors': HEAD + 'name: ' + '&a '.repeat(N / 3) + 'x\n',
  'an alias then spaces': 'runs:\n  using: &u x\nname: *u' + sp(N) + 'x\n',
  'a tag line of # with a line separator': '--- !' + '#'.repeat(N) + '\u2028x\n' + HEAD,
  'an alias of # with a line separator': HEAD + 'name: *' + '#'.repeat(N) + '\u2028x\n',
  'many comment lines': HEAD + '#\n'.repeat(N / 2),
  'spaces-only lines': HEAD + (sp(99) + '\n').repeat(N / 100)
};

export const REF_CASES: Record<string, string> = {
  'spaces after the version': 'actions/cache@v4' + sp(N) + 'x',
  'tabs after the version': 'actions/cache@v4' + tabs(N) + 'x',
  'spaces then #': 'actions/cache@v4' + sp(N) + '#',
  'space-# pairs': 'a/b@v' + ' #'.repeat(N / 2),
  'spaces after uses:': 'uses:' + sp(N) + 'a/b@v4',
  'dash and spaces': '-' + sp(N) + 'usesx',
  'an open quote': "'" + sp(N),
  'quotes': '"'.repeat(N),
  'colons': ':'.repeat(N),
  'slashes': 'a/'.repeat(N / 2),
  '@ signs': '@'.repeat(N),
  'a link with many slashes': 'https://github.com/' + '/'.repeat(N) + 'a',
  'a link with a long path': 'https://github.com/a/b/tree/' + 'x/'.repeat(N / 2),
  'a link with spaces': 'https://github.com/a/b' + sp(N) + '@v4',
  'a long version': 'a/b@' + 'v'.repeat(N),
  '${ pairs': 'a' + '${'.repeat(N / 2)
};

function ms(f: () => unknown): number {
  const t = performance.now();
  try { f(); } catch { /* a refused file is fine here: only the time counts */ }
  return performance.now() - t;
}
// The best of two runs, so a pause of the machine does not fail the test.
function best(f: () => unknown): number {
  return Math.min(ms(f), ms(f));
}

test('parseActionYaml is fast on long runs', () => {
  ms(() => parseActionYaml(HEAD + 'name: x\n'));
  for (const [name, text] of Object.entries(YAML_CASES)) {
    assert.ok(text.length >= N, name + ' is long enough');
    const t = best(() => parseActionYaml(text));
    assert.ok(t < LIMIT_MS, name + ' took ' + t.toFixed(1) + ' ms');
  }
});

test('parseActionRef is fast on long runs', () => {
  ms(() => parseActionRef('actions/cache@v4'));
  for (const [name, text] of Object.entries(REF_CASES)) {
    assert.ok(text.length >= N, name + ' is long enough');
    const t = best(() => parseActionRef(text));
    assert.ok(t < LIMIT_MS, name + ' took ' + t.toFixed(1) + ' ms');
  }
});
