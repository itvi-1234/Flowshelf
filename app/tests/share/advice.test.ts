// The setup list against docs.npmjs.com and docs.github.com.
import assert from 'node:assert/strict';
import { makeBuilder } from '../core/guide-files.ts';
import { test } from '../harness.ts';
import { makeChecklist } from '../../src/builder/share/checklist.ts';

const B = makeBuilder();

test('the npm and environment texts say what the docs say', () => {
  const g = B.fromTemplate('testNpm'), { items } = makeChecklist(g, B.compile(g), { owner: 'Octo', repo: 'lib' }, B.PUBLISH);
  const why = (id: string): string => items.find((i) => i.id.startsWith(id))!.why!;
  assert.match(why('npm-trust'), /within 2 days\. After that the setting expires: delete it and add it again/);
  assert.match(why('npm-token'), /0\.0\.0-stage/);
  assert.match(why('npm-env'), /free GitHub plan, environments work only in public repos/);
});

test('a variable: which buttons to press', () => {
  const g = { nodes: [['a', 'start'], ['b', 'checkout'], ['c', 'runCommand', { command: 'echo "${{ vars.REGION }}"' }]].map(([id, type, props]) => ({ id: id as string, type: type as string, x: 0, y: 0, props: (props ?? {}) as Record<string, unknown> })), edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }] };
  const v = makeChecklist(g, B.compile(g), null, B.PUBLISH).items.find((i) => i.id.startsWith('vars'))!;
  assert.match(v.steps!.join(' '), /New repository variable.*Add variable/);
});
