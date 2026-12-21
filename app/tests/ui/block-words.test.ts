// The search of the blocks list: other words for a block, and words that are a setting.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { PALETTE } from '../../src/builder/core/builder.ts';
import { blockFits, settingFor } from '../../src/builder/ui/block-words.ts';

const all = PALETTE.flatMap((g) => g.items), find = (text: string): string[] => all.filter((t) => blockFits(t, text.toLowerCase().split(' ')));

test('the usual words find a block', () => {
  for (const [text, type] of Object.entries({
    artifact: 'saveFiles', 'upload artifact': 'saveFiles', 'download artifact': 'getFiles', slack: 'notify', postgres: 'services', redis: 'services', 'node versions': 'matrix', 'windows macos': 'matrix',
    eslint: 'checkCode', docker: 'buildImage', ghcr: 'buildImage', cve: 'scanImage', cosign: 'signImage', sbom: 'attest', aws: 'cloudLogin', oidc: 'cloudLogin', website: 'deployPages', renovate: 'dependabot', codeql: 'codeScan', changelog: 'releasePr',
  })) assert.ok((find(text) as string[]).includes(type), text + ' -> ' + find(text).join());
  assert.deepEqual(find('zzz'), []);
  // Every word must fit.
  assert.deepEqual(find('docker slack'), []);
});

test('a word for a setting says where it is', () => {
  for (const w of ['cron', 'schedule', 'nightly']) assert.match(settingFor([w]), /Start/);
  for (const w of ['environment', 'env', 'secrets', 'if']) assert.match(settingFor([w]), /More job settings/);
  assert.match(settingFor(['permissions']), /Job permissions/);
  for (const w of ['docker', 'gifs', 'constructor', '']) assert.equal(settingFor([w]), '');
});
