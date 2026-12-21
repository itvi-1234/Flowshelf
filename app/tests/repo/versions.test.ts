// Picking a version from a range or a file, and reading TOML.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { isLower, nodeForRange, nodeFromFile, pythonForRange, pythonFromFile } from '../../src/builder/repo/versions.ts';
import { parseToml } from '../../src/builder/repo/toml.ts';

test('a Node.js version for a range', () => {
  const rows: Array<[string, string]> = [
    ['>=18', '24'], ['>= 20.11.0', '24'], ['*', '24'], ['', '24'], ['20', '20'], ['20.x', '20'], ['^20.3.1', '20'], ['^18 || ^20', '20'], ['^18.18.0 || ^20.9.0 || >=21.1.0', '24'],
    ['>=16 <21', '20'], ['>=16, <21', '20'], ['14 - 18', '18'], ['>=25', '26'], ['^25.1.0', '25'], ['18.17.0', '18.17.0'], ['~20.4', '20.4.0'], ['<=22', '22'], ['x || y', ''], ['workspace:*', ''],
  ];
  for (const [range, want] of rows) assert.equal(nodeForRange(range, '24'), want, range);
});
test('a Node.js version from a file', () => {
  for (const [text, want] of [['v20.11.0\n', '20.11.0'], ['22', '22'], ['# pin\nlts/iron', 'lts/iron'], ['lts/*', 'lts/*'], ['node', 'node'], ['${{ x }}', ''], ['', ''], ['20; rm -rf /', '']] as const) assert.equal(nodeFromFile(text), want, text);
});
test('a Python version', () => {
  const rows: Array<[string, string]> = [['>=3.9', '3.x'], ['>=3.9,<4', '3.x'], ['>=3.9, <3.13', '3.12'], ['~=3.10', '3.x'], ['==3.11.*', '3.11'], ['~=3.10.2', '3.10'], ['>=3.8,!=3.9.1', '3.x'], ['>=3.8,<=3.12', '3.12'], ['what', '']];
  for (const [range, want] of rows) assert.equal(pythonForRange(range, '3.x'), want, range);
  assert.equal(pythonFromFile('3.12.4\n'), '3.12.4');
  assert.equal(pythonFromFile('pypy3'), '');
});
test('a lower version', () => {
  assert.ok(isLower('1.2.9', '1.3.0'));
  assert.ok(!isLower('2.0.0', '1.9.9') && !isLower('x', '1.0.0'));
});
test('odd ranges do not take long', () => {
  const at = Date.now();
  for (const t of [' '.repeat(150) + '-', '1 '.repeat(90), '|'.repeat(190), 'x'.repeat(100000)]) { nodeForRange(t, '24'); pythonForRange(t, '3.x'); }
  assert.ok(Date.now() - at < 300);
});

test('TOML: the parts a pyproject.toml uses', () => {
  const t = parseToml('# top\n[project]\nname = "demo" # x\nrequires-python=">=3.9"\nclassifiers = [\n  "A :: B", # c\n  \'C\',\n]\n[project.optional-dependencies]\ntest = ["pytest>=8", "x[y]"]\n[tool."a.b"]\nn = 1_000\nok = true\nt = { a = 1, b.c = "d" }\ns = """\nline # no\n\\"q\\" \\u0041"""\n[[tool.list]]\nx = 1\n[[tool.list]]\nx = 2\n');
  assert.deepEqual(JSON.parse(JSON.stringify(t)), {
    project: { name: 'demo', 'requires-python': '>=3.9', classifiers: ['A :: B', 'C'], 'optional-dependencies': { test: ['pytest>=8', 'x[y]'] } },
    tool: { 'a.b': { n: '1_000', ok: true, t: { a: '1', b: { c: 'd' } }, s: 'line # no\n"q" A' }, list: [{ x: '1' }, { x: '2' }] },
  });
});
test('TOML: broken text gives null, and names such as __proto__ are only names', () => {
  for (const t of ['[a', 'a = ', 'a = [1', 'a = "x', 'a b = 1', 'a = 1\na = 2', '= 1', 'a = ' + '['.repeat(5000)]) assert.equal(parseToml(t), null, t.slice(0, 20));
  const t = parseToml('[__proto__]\npolluted = "x"\n[constructor]\na = 1\n');
  assert.ok(t && Object.hasOwn(t, '__proto__'));
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
