// Logs to try the page with. They are made up, with the messages that the tools really print.

export interface Example { id: string; label: string; text: string }

const stamp = (lines: string[]): string =>
  lines.map((l, i) => `2026-03-04T10:15:${String(10 + Math.floor(i / 4)).padStart(2, '0')}.${String(1204511 + i * 7919).padStart(7, '0')}Z ${l}`).join('\n');

export const EXAMPLES: readonly Example[] = [
  {
    id: 'npm', label: 'npm: old npm version',
    text: stamp([
      '##[group]Run actions/setup-node@v6', 'with:', '  node-version: 22', '  registry-url: https://registry.npmjs.org', '##[endgroup]',
      '##[group]Environment details', 'node: v22.14.0', 'npm: 10.9.2', 'yarn: 1.22.22', '##[endgroup]',
      '##[group]Run npm publish --access public', '\u001b[36;1mnpm publish --access public\u001b[0m', 'shell: /usr/bin/bash -e {0}', '##[endgroup]',
      'npm notice', 'npm notice package: @example/hello@1.2.0', 'npm notice Tarball Contents', 'npm notice 1.1kB LICENSE', 'npm notice 2.4kB README.md',
      'npm notice Publishing to https://registry.npmjs.org/ with tag latest and public access',
      'npm error code ENEEDAUTH', 'npm error need auth This command requires you to be logged in to https://registry.npmjs.org/',
      'npm error need auth You need to authorize this machine using `npm adduser`',
      'npm error A complete log of this run can be found in: /home/runner/.npm/_logs/2026-03-04T10_15_14_201Z-debug-0.log',
      '##[error]Process completed with exit code 1.',
    ]),
  },
  {
    id: 'pypi', label: 'PyPI: publisher does not match',
    text: stamp([
      '##[group]Run pypa/gh-action-pypi-publish@release/v1', 'with:', '  packages-dir: dist', '##[endgroup]',
      'Notice:  Attempting to perform trusted publishing exchange to retrieve a temporary short-lived API token for authentication against https://upload.pypi.org/legacy/ due to __token__ username with no supplied password field',
      '##[error]Trusted publishing exchange failure: ', 'Token request failed: the server refused the request for the following reasons:', '',
      '* `invalid-publisher`: valid token, but no corresponding publisher (Publisher with matching claims was not found)', '',
      "This generally indicates a trusted publisher configuration error, but could also indicate an internal error on GitHub or PyPI's part.", '',
      'The claims rendered below are **for debugging purposes only**. You should **not** use them to configure a trusted publisher unless they already match your expectations.', '',
      '* `sub`: `repo:example/hello:ref:refs/heads/main`', '* `repository`: `example/hello`', '* `repository_owner`: `example`',
      '* `workflow_ref`: `example/hello/.github/workflows/release.yml@refs/heads/main`', '* `environment`: `MISSING`',
    ]),
  },
  {
    id: 'push', label: 'GitHub: tag push refused',
    text: stamp([
      '##[group]Run git tag "v$VERSION"', '\u001b[36;1mgit tag "v$VERSION"\u001b[0m', '\u001b[36;1mgit push origin "v$VERSION"\u001b[0m', 'shell: /usr/bin/bash -e {0}', 'env:', '  VERSION: 1.4.0', '##[endgroup]',
      'remote: Permission to example/hello.git denied to github-actions[bot].',
      "fatal: unable to access 'https://github.com/example/hello/': The requested URL returned error: 403",
      '##[error]Process completed with exit code 128.',
    ]),
  },
];
