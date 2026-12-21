// One log for each rule, with the messages the tools print. The names in them are made up.

const PUT = 'PUT https://registry.npmjs.org/@example%2fhello';
const step = (cmd: string, body: string[], code = 1): string =>
  [`##[group]Run ${cmd}`, `\u001b[36;1m${cmd}\u001b[0m`, 'shell: /usr/bin/bash -e {0}', '##[endgroup]', ...body, `##[error]Process completed with exit code ${code}.`]
    .map((l) => `2026-03-04T10:15:12.1204511Z ${l}`).join('\n');
// Text copied from the web page of a run: no time stamps, no marks.
const plain = (...lines: string[]): string => lines.join('\n');
const npm = (...lines: string[]): string => step('npm publish', ['npm notice package: @example/hello@1.2.0', ...lines, 'npm error A complete log of this run can be found in: /home/runner/.npm/_logs/x-debug-0.log']);
const central = (...lines: string[]): string => step('mvn --batch-mode deploy', [
  '[INFO] Uploaded bundle successfully, deployment name: Deployment, deploymentId: 07c45cb9-609b-4dcd-8281-4ba1e47d87dd. Deployment will require manual publishing',
  '[ERROR] ', '', 'Deployment 07c45cb9-609b-4dcd-8281-4ba1e47d87dd failed', 'pkg:maven/com.example/hello@1.0.0:', ...lines.map((l) => ' - ' + l),
  '[INFO] BUILD FAILURE']);
const pypiRefused = (reason: string): string[] => ['##[error]Trusted publishing exchange failure: ', 'Token request failed: the server refused the request for the following reasons:', '', '* ' + reason, '',
  "This generally indicates a trusted publisher configuration error, but could also indicate an internal error on GitHub or PyPI's part."];
const upload = (answer: string): string => plain('Uploading distributions to https://upload.pypi.org/legacy/', 'Uploading hello-1.0.0-py3-none-any.whl',
  '\u001b[31mERROR   \u001b[0m HTTPError: ' + answer.split('|')[0], '        ' + answer.split('|')[1]);
const cargo = (...lines: string[]): string => step('cargo publish', ['    Updating crates.io index', '   Packaging hello v0.3.0 (/home/runner/work/hello/hello)', ...lines], 101);
const cratesSays = (status: string, text: string): string => cargo('   Uploading hello v0.3.0 (/home/runner/work/hello/hello)', 'error: failed to publish hello v0.3.0 to registry at https://crates.io', '',
  'Caused by:', `  the remote server responded with an error (status ${status}): ${text}`);
const push = (...lines: string[]): string => step('git push origin HEAD:main', [...lines, "error: failed to push some refs to 'https://github.com/example/hello'"]);

export const LOGS: Record<string, string[]> = {
  'npm-too-old': [plain('Environment details', 'node: v22.14.0', 'npm: 10.9.2', 'Run npm publish', 'npm error code ENEEDAUTH', 'npm error need auth This command requires you to be logged in to https://registry.npmjs.org/', 'Error: Process completed with exit code 1.')],
  'npm-need-auth': [
    npm('npm error code ENEEDAUTH', 'npm error need auth This command requires you to be logged in to https://registry.npmjs.org/', 'npm error need auth You need to authorize this machine using `npm adduser`'),
    plain('npm ERR! code ENEEDAUTH', 'npm ERR! need auth This command requires you to be logged in to https://registry.npmjs.org/'),
  ],
  'npm-bad-token': [
    npm('npm error code E401', `npm error 401 Unauthorized - ${PUT}`),
    npm('npm notice Access token expired or revoked. Please try logging in again.', 'npm error code E404', `npm error 404 Not Found - ${PUT} - Not found`),
  ],
  'npm-otp': [npm('npm error code EOTP', 'npm error This operation requires a one-time password.', 'npm error Open this URL in your browser to authenticate:')],
  'npm-2fa-token': [npm('npm error code E403', `npm error 403 403 Forbidden - ${PUT} - Two-factor authentication or granular access token with bypass 2fa enabled is required to publish packages.`)],
  'npm-stage-required': [npm('npm error code E_STAGE_REQUIRED', 'npm error This credential can only stage packages. Run npm stage publish.')],
  'npm-version-exists': [
    npm('npm error code E403', `npm error 403 403 Forbidden - ${PUT} - You cannot publish over the previously published versions: 1.2.0.`, 'npm error 403 In most cases, you or one of your dependencies are requesting', 'npm error 403 a package version that is forbidden by your security policy, or', 'npm error 403 on a server you do not have access to.'),
    npm('npm error You cannot publish over the previously published versions: 1.2.0.'),
  ],
  'npm-no-rights': [
    npm('npm error code E403', `npm error 403 403 Forbidden - ${PUT} - You do not have permission to publish "hello". Are you logged in as the correct user?`),
    npm('npm error code E403', `npm error 403 403 Forbidden - ${PUT} - You may not perform that action with these credentials.`),
  ],
  'npm-name-similar': [npm('npm error code E403', "npm error 403 403 Forbidden - PUT https://registry.npmjs.org/expres5 - Package name too similar to existing package express5; try renaming your package to '@example/expres5' and publishing with 'npm publish --access=public' instead")],
  'npm-404-publish': [npm('npm error code E404', `npm error 404 Not Found - ${PUT} - Not found`, 'npm error 404', "npm error 404  '@example/hello@1.2.0' is not in this registry.")],
  'npm-scoped-private': [npm('npm error code E402', `npm error 402 402 Payment Required - ${PUT} - You must sign up for private packages`)],
  'npm-provenance-repo': [npm('npm error code E422', `npm error 422 422 Unprocessable Entity - ${PUT} - Error verifying sigstore provenance bundle: Failed to validate repository information: package.json: "repository.url" is "", expected to match "https://github.com/example/hello" from provenance`)],
  'npm-provenance-runner': [npm('npm error code E422', `npm error 422 422 Unprocessable Entity - ${PUT} - Error verifying sigstore provenance bundle: Unsupported GitHub Actions runner environment: "self-hosted". Only "github-hosted" runners are supported when publishing with provenance.`)],
  'npm-provenance-private': [npm('npm error code E422', `npm error 422 422 Unprocessable Entity - ${PUT} - Error verifying sigstore provenance bundle: Unsupported GitHub Actions source repository visibility: "private". Only public source repositories are supported when publishing with provenance.`)],
  'npm-provenance-permission': [npm('npm error code EUSAGE', 'npm error Provenance generation in GitHub Actions requires "write" access to the "id-token" permission')],
  'npm-dist-tag': [npm('npm error You must specify a tag using --tag when publishing a prerelease version.')],
  'npm-private-flag': [npm('npm error code EPRIVATE', 'npm error This package has been marked as private', "npm error Remove the 'private' field from the package.json to publish it.")],
  'npm-lock-out-of-sync': [step('npm ci', ['npm error code EUSAGE', 'npm error', 'npm error `npm ci` can only install packages when your package.json and package-lock.json are in sync. Please update your lock file with `npm install` before continuing.', 'npm error', 'npm error Missing: left-pad@1.3.0 from lock file'])],
  'npm-no-lock': [step('npm ci', ['npm error code EUSAGE', 'npm error', 'npm error The `npm ci` command can only install with an existing package-lock.json or', 'npm error npm-shrinkwrap.json with lockfileVersion >= 1. Run an install with npm@5 or', 'npm error later to generate a package-lock.json file, then try again.'])],
  'npm-missing-script': [step('npm run build', ['npm error Missing script: "build"', 'npm error', 'npm error To see a list of scripts, run:', 'npm error   npm run'])],
  'npm-eresolve': [step('npm install', ['npm error code ERESOLVE', 'npm error ERESOLVE unable to resolve dependency tree', 'npm error', 'npm error Found: react@19.0.0', 'npm error Could not resolve dependency:', 'npm error peer react@"^18.0.0" from old-lib@2.0.0'])],
  'npm-network': [step('npm ci', ['npm error code ECONNRESET', 'npm error network aborted', 'npm error network This is a problem related to network connectivity.'])],

  'pypi-invalid-publisher': [plain(...pypiRefused('`invalid-publisher`: valid token, but no corresponding publisher (Publisher with matching claims was not found)'), '* `repository`: `example/hello`', '* `environment`: `MISSING`')],
  'pypi-reusable-workflow': [plain(...pypiRefused('`invalid-publisher`: valid token, but no corresponding publisher (Publisher with matching claims was not found)'), 'The claims in this token suggest that the calling workflow is a reusable workflow.', '', 'In particular, this action was initiated by:', '    example/shared/.github/workflows/publish.yml@refs/heads/main')],
  'pypi-trigger': [plain(...pypiRefused('`invalid-publisher`: valid token, but no corresponding publisher (Publishing via an insecure trigger: pull_request_target)'))],
  'pypi-pending-publisher': [plain(...pypiRefused("`invalid-pending-publisher`: valid token, but project already exists"))],
  'pypi-name-mismatch': [upload('403 Forbidden from https://upload.pypi.org/legacy/|Non-user identities cannot create new projects. This was probably caused by successfully using a pending publisher but specifying the project name incorrectly')],
  'pypi-id-token': [plain('Error: Trusted publishing exchange failure: ', 'OpenID Connect token retrieval failed: GitHub: missing or insufficient OIDC token permissions, the ACTIONS_ID_TOKEN_REQUEST_TOKEN environment variable was unset', '', 'This generally indicates a workflow configuration error, such as insufficient', 'permissions. Make sure that your workflow has `id-token: write` configured', 'at the job level, e.g.:')],
  'pypi-fork': [plain('Error: Trusted publishing exchange failure: ', 'OpenID Connect token retrieval failed: GitHub: missing or insufficient OIDC token permissions, the ACTIONS_ID_TOKEN_REQUEST_TOKEN environment variable was unset', '', 'The workflow context indicates that this action was called from a', "pull request on a fork. GitHub doesn't give these workflows OIDC permissions,", 'even if `id-token: write` is explicitly configured.')],
  'pypi-bad-token': [
    upload('403 Forbidden from https://upload.pypi.org/legacy/|Invalid or non-existent authentication information. See https://pypi.org/help/#invalid-auth for more information.'),
    upload('403 Forbidden from https://upload.pypi.org/legacy/|Invalid API Token: malformed macaroon'),
  ],
  'pypi-no-rights': [upload("403 Forbidden from https://upload.pypi.org/legacy/|The user 'example' isn't allowed to upload to project 'hello'. See https://pypi.org/help/#project-name for more information.")],
  'pypi-file-exists': [upload("400 Bad Request from https://upload.pypi.org/legacy/|File already exists ('hello-1.0.0-py3-none-any.whl', with blake2_256 hash '0b1c'). See https://pypi.org/help/#file-name-reuse for more information.")],
  'pypi-description': [upload("400 Bad Request from https://upload.pypi.org/legacy/|The description failed to render for 'text/x-rst'. See https://pypi.org/help/#description-content-type for more information.")],
  'pypi-metadata': [plain('Checking dist/hello-1.0.0-py3-none-any.whl: ERROR    InvalidDistribution: Metadata is missing required fields: Name, Version.', '         Make sure the distribution includes the files where those fields are specified')],
  'pypi-no-files': [plain('Uploading distributions to https://upload.pypi.org/legacy/', "ERROR    InvalidDistribution: Cannot find file (or expand pattern): 'dist/*'")],

  'crates-no-token': [cargo('error: no token found, please run `cargo login`', 'or use environment variable CARGO_REGISTRY_TOKEN')],
  'crates-bad-token': [cratesSays('403 Forbidden', 'authentication failed'), cratesSays('403 Forbidden', 'this token does not have the required permissions to perform this action')],
  'crates-exists': [cargo('error: crate hello@0.3.0 already exists on crates.io index'), cratesSays('400 Bad Request', 'crate version `0.3.0` is already uploaded')],
  'crates-metadata': [cratesSays('400 Bad Request', 'missing or empty metadata fields: description, license. Please see https://doc.rust-lang.org/cargo/reference/manifest.html for more information on configuring these fields')],
  'crates-dirty': [cargo('error: 1 files in the working directory contain changes that were not yet committed into git:', '', 'Cargo.lock', '', 'to proceed despite this and include the uncommitted changes, pass the `--allow-dirty` flag')],
  'crates-not-owner': [cratesSays('403 Forbidden', "this crate exists but you don't seem to be an owner. If you believe this is a mistake, perhaps you need to accept an invitation to be an owner before publishing.")],
  'crates-trusted-publisher': [
    plain('Requesting token from: https://crates.io/api/v1/trusted_publishing/tokens', 'Error: Failed to retrieve token from Cargo registry. Status: 400. Error: No Trusted Publishing config found for repository `example/hello`.'),
    plain('Error: Failed to retrieve token from Cargo registry. Status: 400. Error: The Trusted Publishing config for repository `example/hello` does not match the workflow filename `ci.yml` in the JWT. Expected workflow filenames: `release.yml`'),
  ],
  'crates-first-release': [cratesSays('400 Bad Request', 'Trusted Publishing tokens do not support creating new crates. Publish the crate manually, first')],
  'crates-only-trusted': [cratesSays('403 Forbidden', 'New versions of this crate can only be published using Trusted Publishing (see https://crates.io/docs/trusted-publishing).')],
  'crates-email': [cratesSays('400 Bad Request', 'A verified email address is required to publish crates to crates.io. Visit https://crates.io/settings/profile to set and verify your email address.')],
  'crates-id-token': [plain('Run rust-lang/crates-io-auth-action@v1', "Error: Please ensure the 'id-token' permission is set to 'write' in your workflow. For more information, see: https://docs.github.com/en/actions/security-for-github-actions")],
  'crates-rate': [cratesSays('429 Too Many Requests', 'You have published too many new crates in a short period of time. Please try again after Wed, 04 Mar 2026 10:25:00 GMT or email help@crates.io to have your limit increased.')],
  'crates-dependency-version': [cargo('error: all dependencies must have a version requirement specified when packaging.', 'dependency `helper` does not specify a version', 'Note: The packaged dependency will use the version from crates.io,', 'the `path` specification will be removed from the dependency declaration.')],

  'maven-401': [step('mvn --batch-mode deploy', ['[INFO] Going to create /home/runner/work/hello/target/central-publishing/central-bundle.zip', '[ERROR] Failed to execute goal org.sonatype.central:central-publishing-maven-plugin:0.8.0:publish (injected-central-publishing) on project hello: Execution failed.: Invalid request. Status: 401 Response body: -> [Help 1]'])],
  'maven-no-server': [step('mvn --batch-mode deploy', ['[ERROR] Failed to execute goal org.sonatype.central:central-publishing-maven-plugin:0.8.0:publish: Unable to get publisher server properties for server id: central: Cannot invoke "org.apache.maven.settings.Server.clone()" because "server" is null -> [Help 1]'])],
  'maven-signature-missing': [central('Missing signature for file: hello-1.0.0.jar')],
  'maven-signature-invalid': [central('Invalid signature for file: hello-1.0.0.jar.asc - Could not find a public key by the key fingerprint. Please ensure it is uploaded to one of the PGP servers we support.')],
  'maven-exists': [central("Component with package url: 'pkg:maven/com.example/hello@1.0.0' already exists")],
  'maven-javadoc-sources': [central('Javadocs must be provided but not found in entries'), central('Sources must be provided but not found in entries')],
  'maven-pom': [central('Project name is missing', 'Project URL is not defined', 'License information is missing', 'SCM URL is not defined', 'Developers information is missing')],
  'maven-namespace': [central("Namespace 'com.example' is not allowed"), plain('Deployment 1b2c failed validation:', "  - Namespace 'com.example' is not allowed", '##[error]Process completed with exit code 1.')],
  'maven-gpg-key': [step('mvn --batch-mode deploy', ['[INFO] --- gpg:3.2.7:sign (sign-artifacts) @ hello ---', 'gpg: no default secret key: No secret key', 'gpg: signing failed: No secret key', '[INFO] BUILD FAILURE'])],
  'maven-gpg-passphrase': [step('mvn --batch-mode deploy', ['[INFO] --- gpg:3.2.7:sign (sign-artifacts) @ hello ---', 'gpg: signing failed: Inappropriate ioctl for device', '[INFO] BUILD FAILURE']), plain('gpg: signing failed: Bad passphrase')],

  'go-major-path': [step('go list -m github.com/example/hello@v2.0.0', ['go: github.com/example/hello@v2.0.0: invalid version: module contains a go.mod file, so module path must match major version ("github.com/example/hello/v2")'])],
  'go-wrong-path': [step('go install github.com/example/hello@latest', ['go: github.com/example/hello@latest: version constraints conflict:', '\tgithub.com/example/hello@v1.0.1: parsing go.mod:', '\tmodule declares its path as: github.com/old/hello', '\t        but was required as: github.com/example/hello'])],
  'go-unknown-revision': [step('go list -m github.com/example/hello@v1.4.0', ['go: github.com/example/hello@v1.4.0: invalid version: unknown revision v1.4.0'])],
  'go-checksum': [step('go mod download', ['verifying github.com/example/hello@v1.4.0: checksum mismatch', '\tdownloaded: h1:aaaa=', '\tgo.sum:     h1:bbbb=', '', 'SECURITY ERROR'])],
  'go-not-public': [plain('go: github.com/example/hello@v1.2.0: reading https://sum.golang.org/lookup/github.com/example/hello@v1.2.0: 404 Not Found', '\tserver response:', '\tnot found: github.com/example/hello@v1.2.0: invalid version: git ls-remote -q origin in /tmp/gopath/pkg/mod/cache/vcs/abc: exit status 128:', "\t\tfatal: could not read Username for 'https://github.com': terminal prompts disabled", '##[error]Process completed with exit code 1.')],
  'go-no-login': [step('go mod download', ['go: github.com/example/secret@v1.2.0: git ls-remote -q origin in /home/runner/go/pkg/mod/cache/vcs/abc: exit status 128:', "\tfatal: could not read Username for 'https://github.com': terminal prompts disabled"])],

  'gh-guide-secret': [step('node npm-packages.mjs', ['##[error]A package is not on npm yet. Add the NPM_STAGE_TOKEN secret to the npm environment. Nothing was published.'])],
  'gh-not-accessible': [step('gh release create v1.0.0', ['HTTP 403: Resource not accessible by integration (https://api.github.com/repos/example/hello/releases)'])],
  'gh-push-denied': [step('git push origin v1.0.0', ['remote: Permission to example/hello.git denied to github-actions[bot].', "fatal: unable to access 'https://github.com/example/hello/': The requested URL returned error: 403"], 128)],
  'gh-no-login': [step('git push', ["fatal: could not read Username for 'https://github.com': No such device or address"], 128)],
  'gh-push-protected': [push('remote: error: GH006: Protected branch update failed for refs/heads/main.', 'remote: - Changes must be made through a pull request.', ' ! [remote rejected] HEAD -> main (protected branch hook declined)'), push('remote: error: GH013: Repository rule violations found for refs/heads/main.', ' ! [remote rejected] HEAD -> main (push declined due to repository rule violations)')],
  'gh-tag-protected': [push('remote: error: GH013: Repository rule violations found for refs/tags/v1.2.0.', 'remote: - Cannot create ref due to creations being restricted.', ' ! [remote rejected] v1.2.0 -> v1.2.0 (push declined due to repository rule violations)')],
  'gh-pr-not-allowed': [step('gh pr create --fill', ['pull request create failed: GraphQL: GitHub Actions is not permitted to create or approve pull requests (createPullRequest)'])],
  'gh-push-workflow-file': [push(' ! [remote rejected] HEAD -> main (refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission)')],
  'gh-push-behind': [push(' ! [rejected]        HEAD -> main (fetch first)', 'hint: Updates were rejected because the remote contains work that you do not')],
  'gh-tag-exists': [step('git tag v1.0.0', ["fatal: tag 'v1.0.0' already exists"], 128), push(' ! [rejected]        v1.0.0 -> v1.0.0 (already exists)', 'hint: Updates were rejected because the tag already exists in the remote.')],
  'gh-action-not-found': [plain('Getting action download info', 'Error: Unable to resolve action `example/setup@v9`, unable to find version `v9`')],
  'gh-action-file': [plain("Error: Can't find 'action.yml', 'action.yaml' or 'Dockerfile' under '/home/runner/work/hello/hello/.github/actions/build'. Did you forget to run actions/checkout before running your local action?")],
  'gh-invalid-workflow': [plain('Invalid workflow file: .github/workflows/release.yml#L12', 'You have an error in your yaml syntax on line 12')],
  'gh-environment': [plain('Branch "feature" is not allowed to deploy to npm due to environment protection rules.')],
  'gh-oidc': [plain('Error: Error message: Unable to get ACTIONS_ID_TOKEN_REQUEST_URL env variable')],
  'gh-cache-lock': [plain('Run actions/setup-node@v6', 'Error: Dependencies lock file is not found in /home/runner/work/hello/hello. Supported file patterns: package-lock.json,npm-shrinkwrap.json,yarn.lock')],
  'gh-artifact': [plain('Downloading single artifact', 'Error: Unable to download artifact(s): Artifact not found for name: dist', '        Please ensure that your artifact is not expired and the artifact was uploaded using a compatible version of toolkit/upload-artifact.')],
  'gh-memory': [step('npm test', ['/home/runner/work/_temp/1.sh: line 1:  2154 Killed                  npm test'], 137)],
  'gh-disk': [step('docker build .', ['write /var/lib/docker/tmp/x: no space left on device'])],
  'gh-timeout': [plain('The job has exceeded the maximum execution time of 15m0s'), plain("Error: The action 'Run tests' has timed out after 10 minutes.")],
  'gh-billing': [plain('The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the "Billing & plans" section in your settings')],
};

// Runs that worked. They hold words that look like errors.
export const PASSING: string[] = [
  plain('Environment details', 'node: v24.4.0', 'npm: 11.5.2', '> hello@1.2.0 test', '# tests 41', '# pass 41', '# fail 0', '✔ shows an error when the token is missing (1.2ms)', 'npm notice Publishing to https://registry.npmjs.org/ with tag latest and public access', 'npm notice publish Signed provenance statement with source and build information from GitHub Actions', '+ @example/hello@1.2.0'),
  [
    '##[group]Run if [ -z "$NPM_STAGE_TOKEN" ]; then', '\u001b[36;1m  echo "::error::A package is not on npm yet. Add the NPM_STAGE_TOKEN secret to the npm environment. Nothing was published."\u001b[0m', '\u001b[36;1mfi\u001b[0m', '##[endgroup]',
    'npm warn deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported', 'added 212 packages, and audited 213 packages in 4s', 'found 0 vulnerabilities',
  ].map((l) => '2026-03-04T10:15:12.1204511Z ' + l).join('\n'),
  plain('    Updating crates.io index', 'warning: crate hello@0.3.0 already exists on crates.io index', '    Finished `dev` profile in 3.1s', '   Uploaded hello v0.3.0 to registry `crates-io`', '   Published hello v0.3.0 at registry `crates-io`'),
  plain('Uploading distributions to https://upload.pypi.org/legacy/', 'Uploading hello-1.0.0-py3-none-any.whl', '100% ━━━━━━━━━━━ 12.1/12.1 kB', 'View at:', 'https://pypi.org/project/hello/1.0.0/'),
  // Tests that passed, with the text of an error in their names.
  plain('##[group]Run npm test', '##[endgroup]', '  PASS test/http.test.js', '    ✓ returns Resource not accessible by integration when the token is read only (3 ms)', '##[group]Run npm publish', '##[endgroup]', '+ @example/hello@1.4.0'),
  plain('ok 3 - says npm error code EOTP', '--- PASS: TestNoSpace/no_space_left_on_device (0.00s)', 'test says_already_exists_on_crates.io_index ... ok', 'tests/test_a.py::test_x[File already exists pypi.org] PASSED [ 50%]'),
  plain('[INFO] Tests run: 12, Failures: 0, Errors: 0, Skipped: 0', '[INFO] BUILD SUCCESS', 'To https://github.com/example/hello', ' * [new tag]         v1.0.0 -> v1.0.0'),
];
