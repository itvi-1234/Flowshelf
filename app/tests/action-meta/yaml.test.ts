// parseActionYaml: what the builder keeps from an action.yml, and the files it refuses.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { parseActionYaml } from '../../src/builder/core/action-meta.ts';

const RUNS = 'runs:\n  using: node24\n  main: index.js\n';

function throwsMsg(text: string, msg: RegExp): void {
  assert.throws(() => parseActionYaml(text), (e: unknown) => e instanceof Error && msg.test(e.message), JSON.stringify(text));
}

test('a usual action.yml', () => {
  const r = parseActionYaml([
    "name: 'Cache'",
    'description: Cache files, like dependencies and build outputs, to make jobs faster',
    'inputs:',
    '  path:',
    '    description: |',
    '      A list of files.',
    '      One per line.',
    '    required: true',
    '  key:',
    '    description: "An explicit key"',
    "    required: 'TRUE '",
    '  enableCrossOsArchive:',
    '    description: >-',
    '      Archive on',
    '      any OS',
    '    default: false',
    '  lookup-only:',
    '    default: 10',
    '    deprecationMessage: Not used any more',
    'outputs:',
    '  cache-hit:',
    '    description: A boolean value',
    '  plain: x',
    RUNS
  ].join('\n'));
  assert.equal(r.name, 'Cache');
  assert.equal(r.using, 'node24');
  assert.deepEqual(Object.keys(r.inputs), ['path', 'key', 'enableCrossOsArchive', 'lookup-only']);
  assert.deepEqual(r.inputs.path, { description: 'A list of files.\nOne per line.\n', required: true, default: '', deprecated: '' });
  assert.equal(r.inputs.key.required, true);
  assert.deepEqual(r.inputs.enableCrossOsArchive, { description: 'Archive on any OS', required: false, default: 'false', deprecated: '' });
  assert.equal(r.inputs['lookup-only'].default, '10');
  assert.equal(r.inputs['lookup-only'].deprecated, 'Not used any more');
  assert.deepEqual(r.outputs, { 'cache-hit': { description: 'A boolean value' }, plain: { description: '' } });
});

test('%YAML and %TAG lines before --- are fine', () => {
  for (const head of ['%YAML 1.2\n---\n', '%YAML 1.1\n%TAG ! tag:example.com,2000:\n--- \n', '# c\n%YAML 1.2\n\n--- # start\n', '%YAML 1.2\n--- !map\n']) {
    const r = parseActionYaml(head + 'name: T\n' + RUNS);
    assert.equal(r.name, 'T', head);
  }
  // A % line needs a --- after it.
  throwsMsg('%YAML 1.2\nname: T\n' + RUNS, /^Line 1: A value cannot start with %/);
});

test('documents end at --- or ...', () => {
  assert.equal(parseActionYaml('---\nname: A\n' + RUNS + '...\nname: B\n').name, 'A');
  assert.equal(parseActionYaml('name: A\n' + RUNS + '---\nname: B\n').name, 'A');
});

test('names such as __proto__ and constructor are plain inputs', () => {
  const r = parseActionYaml('inputs:\n  __proto__:\n    default: a\n  constructor:\n    required: true\n  toString: {}\n' + RUNS);
  assert.deepEqual(Object.keys(r.inputs), ['__proto__', 'constructor', 'toString']);
  assert.equal(Object.getOwnPropertyDescriptor(r.inputs, '__proto__')?.value.default, 'a');
  const ctor: string = 'constructor';
  assert.equal(r.inputs[ctor].required, true);
  assert.equal(Object.getPrototypeOf(r.inputs), Object.prototype);
});

test('list items, flow lists and maps, anchors and aliases', () => {
  const r = parseActionYaml([
    'name: &n Shared',
    'description: *n',
    'runs:',
    '  using: composite',
    '  steps:',
    '    - run: echo',
    '      shell: bash',
    '    - - nested',
    '      - - a: 1',
    '          b: 2',
    'inputs: { a: { required: true, default: x }, b: {description: [1, 2]}, "c": }',
    'outputs:',
    '  - not a map'
  ].join('\n'));
  assert.equal(r.description, 'Shared');
  assert.equal(r.using, 'composite');
  assert.deepEqual(r.inputs, {
    a: { description: '', required: true, default: 'x', deprecated: '' },
    b: { description: '', required: false, default: '', deprecated: '' },
    c: { description: '', required: false, default: '', deprecated: '' }
  });
  assert.deepEqual(r.outputs, {});
});

test('quoted values', () => {
  const r = parseActionYaml('name: "a\\tb \\x41\\u00e9\\U0001F600 \\"q\\""\ndescription: \'it\'\'s\n\n  two\'\n' + RUNS);
  assert.equal(r.name, 'a\tb A\u00e9\u{1F600} "q"');
  assert.equal(r.description, "it's\ntwo");
  throwsMsg('name: "\\q"\n' + RUNS, /unknown \\ code/);
  throwsMsg('name: "\\x4"\n' + RUNS, /unknown \\ code/);
  throwsMsg('name: "open\n' + RUNS, /no closing "/);
});

test('null, true/false and numbers', () => {
  const r = parseActionYaml('name: ~\ndescription: True\ninputs:\n  a:\n    default: 1.0\n  b:\n    default: !!str null\n' + RUNS);
  assert.equal(r.name, '');
  assert.equal(r.description, 'true');
  assert.equal(r.inputs.a.default, '1.0');
  assert.equal(r.inputs.b.default, 'null');
});

test('BOM and CRLF line ends', () => {
  assert.equal(parseActionYaml('\uFEFFname: W\r\nruns:\r\n  using: node20\r\n').using, 'node20');
});

test('files that are refused, with a short message', () => {
  throwsMsg('', /^The file is empty\.$/);
  throwsMsg('# only a comment\n', /^The file is empty\.$/);
  throwsMsg('just text\n', /^This is not an action\.yml file/);
  throwsMsg('- a\n', /^This is not an action\.yml file/);
  throwsMsg('name: x\n', /^This file has no runs: part/);
  throwsMsg('runs: x\n', /^This file has no runs: part/);
  throwsMsg('name: x\n\truns: y\n', /^Line 2: Use spaces, not tabs/);
  throwsMsg('name: x\n   bad: y\n', /^Line 2: A value cannot hold ": "/);
  throwsMsg('a:\n  b:\n    c: 1\n   d: 2\n', /^Line 4: This line is indented too far/);
  throwsMsg('name: a: b\n', /^Line 1: A value cannot hold ": "/);
  throwsMsg('name: *nope\n', /^Line 1: The alias \*nope has no &nope/);
  throwsMsg('name: [a, b\n', /Expected , or \] in a \[ \] list/);
  throwsMsg('name: [a,\n', /no closing/);
  throwsMsg('name: x\x01\n', /^Line 1: The file has characters/);
  throwsMsg('a: |x\n', /^Line 1: This \| or > line/);
  throwsMsg('x'.repeat(1000001), /too big/);
  throwsMsg('a:\n' + '  '.repeat(0) + '- '.repeat(120) + 'x\n', /nested too deep/);
  throwsMsg('a: ' + '['.repeat(150) + '\n', /nested too deep/);
});

test('odd input types', () => {
  throwsMsg(null as unknown as string, /^The file is empty/);
  throwsMsg(undefined as unknown as string, /^The file is empty/);
});
