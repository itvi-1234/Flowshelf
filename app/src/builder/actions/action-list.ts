// Well known actions, so one can be found by what it does. No versions here: the newest one is
// looked up on GitHub when an action is picked.

export interface KnownAction {
  // owner/repo or owner/repo/folder.
  action: string;
  // Other words people search for.
  words: string;
  about: string;
  // What the token of the job must be able to do, besides reading the code. From the action's own
  // README, or for ghcr.io and Pages from GitHub's starter workflows. when: only for this use.
  needs?: Readonly<Record<string, 'read' | 'write'>>;
  when?: string;
}
const a = (action: string, words: string, about: string, needs?: KnownAction['needs'], when?: string): KnownAction => ({ action, words, about, ...(needs ? { needs } : {}), ...(when ? { when } : {}) });
const RELEASE = { contents: 'write' } as const, OIDC = { 'id-token': 'write' } as const, SCAN = { 'security-events': 'write' } as const;
const NO_KEY = 'to sign in without a stored key', GHCR = 'to push an image to ghcr.io';

export const ACTION_LIST: readonly KnownAction[] = [
  // Code, files and caches. The first ones show before anything is typed.
  a('actions/cache', 'save restore dependencies speed fast', 'Keeps files between runs, so later runs are faster.'),
  a('actions/upload-artifact', 'save file files build output store', 'Saves files from a job, to download or use in another job.'),
  a('docker/build-push-action', 'image container registry publish dockerfile buildx', 'Builds a Docker image and can push it to a registry.', { packages: 'write' }, GHCR),
  a('actions/setup-python', 'install py pip version language', 'Installs a version of Python.'),
  a('softprops/action-gh-release', 'github release publish assets tag notes', 'Makes a GitHub release and adds files to it.', RELEASE),
  a('actions/github-script', 'javascript js api octokit comment', 'Runs a short script that can use the GitHub API.'),
  a('actions/checkout', 'code clone git repo source fetch', 'Gets the code of a repo.'),
  a('actions/download-artifact', 'get file files build output fetch', 'Gets files that another job saved.'),
  a('actions/cache/save', 'store dependencies', 'Only saves files to the cache.'),
  a('actions/cache/restore', 'load dependencies', 'Only gets files back from the cache.'),
  a('actions/upload-artifact/merge', 'join combine files', 'Joins several saved artifacts into one.'),
  a('dorny/paths-filter', 'changed files changes monorepo folder detect', 'Tells which files changed, to skip steps that are not needed.', { 'pull-requests': 'read' }, 'on pull requests'),
  a('actions/create-github-app-token', 'token login auth bot', 'Makes a short-lived token from a GitHub App.'),

  // Languages and tools.
  a('actions/setup-node', 'install nodejs javascript js npm yarn pnpm version language', 'Installs a version of Node.js.'),
  a('actions/setup-java', 'install jdk jvm maven gradle temurin kotlin version language', 'Installs a version of Java.'),
  a('actions/setup-go', 'install golang version language', 'Installs a version of Go.'),
  a('actions/setup-dotnet', 'install .net csharp c# nuget version language', 'Installs a version of the .NET SDK.'),
  a('ruby/setup-ruby', 'install bundler gem rails version language', 'Installs Ruby and can install your gems.'),
  a('shivammathur/setup-php', 'install composer laravel version language', 'Installs PHP with the extensions you name.'),
  a('dtolnay/rust-toolchain', 'install setup cargo rustup rustc language', 'Installs a Rust toolchain.'),
  a('actions-rust-lang/setup-rust-toolchain', 'install cargo rustup cache language', 'Installs Rust and keeps its build files cached.'),
  a('Swatinem/rust-cache', 'cargo target speed', 'Keeps Rust build files between runs.'),
  a('denoland/setup-deno', 'install javascript typescript runtime language', 'Installs Deno.'),
  a('oven-sh/setup-bun', 'install javascript typescript runtime language', 'Installs Bun.'),
  a('pnpm/action-setup', 'install setup node package manager', 'Installs the pnpm package manager.'),
  a('astral-sh/setup-uv', 'install python pip package manager', 'Installs uv, a fast Python package manager.'),
  a('prefix-dev/setup-pixi', 'install python conda package manager', 'Installs the pixi package manager.'),
  a('conda-incubator/setup-miniconda', 'install python anaconda conda environment', 'Installs conda and makes an environment.'),
  a('mamba-org/setup-micromamba', 'install python conda environment', 'Installs micromamba, a small conda.'),
  a('subosito/flutter-action', 'install setup dart mobile app', 'Installs Flutter.'),
  a('dart-lang/setup-dart', 'install language', 'Installs the Dart SDK.'),
  a('erlef/setup-beam', 'install erlang elixir gleam language', 'Installs Erlang, Elixir or Gleam.'),
  a('mlugg/setup-zig', 'install language', 'Installs a version of Zig.'),
  a('swift-actions/setup-swift', 'install ios language', 'Installs a version of Swift.'),
  a('julia-actions/setup-julia', 'install language', 'Installs a version of Julia.'),
  a('r-lib/actions/setup-r', 'install rlang cran language', 'Installs a version of R.'),
  a('haskell-actions/setup', 'install ghc cabal stack language', 'Installs Haskell tools.'),
  a('ocaml/setup-ocaml', 'install opam language', 'Installs OCaml and opam.'),
  a('gradle/actions/setup-gradle', 'install java kotlin build cache', 'Sets up Gradle and keeps its files cached.'),
  a('android-actions/setup-android', 'install sdk mobile app', 'Installs the Android SDK tools.'),
  a('maxim-lobanov/setup-xcode', 'install ios macos apple swift', 'Picks the Xcode version on a Mac runner.'),
  a('cachix/install-nix-action', 'setup nixos', 'Installs Nix.'),
  a('jdx/mise-action', 'install tools versions asdf', 'Installs the tools listed in your mise file.'),
  a('taiki-e/install-action', 'rust cargo tools binary', 'Installs ready-made developer tools, many for Rust.'),
  a('extractions/setup-just', 'install command runner make', 'Installs the just command runner.'),
  a('arduino/setup-protoc', 'install protobuf protocol buffers grpc', 'Installs the protobuf compiler.'),
  a('msys2/setup-msys2', 'install windows gcc shell', 'Sets up MSYS2 on a Windows runner.'),

  // Tests and checks of the code.
  a('codecov/codecov-action', 'test coverage report upload', 'Sends test coverage to Codecov.'),
  a('coverallsapp/github-action', 'test coverage report upload coveralls', 'Sends test coverage to Coveralls.'),
  a('SonarSource/sonarqube-scan-action', 'sonar sonarcloud quality lint scan', 'Checks code quality with SonarQube.'),
  a('golangci/golangci-lint-action', 'go lint check style', 'Checks Go code with golangci-lint.'),
  a('astral-sh/ruff-action', 'python lint format check style', 'Checks Python code with Ruff.'),
  a('psf/black', 'python format check style', 'Checks how Python code is formatted.'),
  a('super-linter/super-linter', 'lint format check style all languages', 'Runs linters for many languages.'),
  a('reviewdog/action-eslint', 'javascript lint check style comment', 'Runs ESLint and comments on the pull request.', { 'pull-requests': 'write' }),
  a('cypress-io/github-action', 'test browser e2e end to end web', 'Runs Cypress browser tests.'),
  a('dorny/test-reporter', 'test results report junit', 'Shows test results on the run page.', { actions: 'read' }),
  a('EnricoMi/publish-unit-test-result-action', 'test results report junit comment', 'Shows test results on a pull request.', { checks: 'write', 'pull-requests': 'write' }),
  a('mikepenz/action-junit-report', 'test results report java', 'Shows JUnit test results as a check.', { checks: 'write' }),
  a('browser-actions/setup-chrome', 'install test browser chromium', 'Installs Chrome for browser tests.'),
  a('ReactiveCircus/android-emulator-runner', 'test mobile app', 'Runs tests on an Android emulator.'),
  a('treosh/lighthouse-ci-action', 'test web speed performance', 'Checks web pages with Lighthouse.'),
  a('lycheeverse/lychee-action', 'broken links check docs', 'Finds broken links in your files.'),
  a('crate-ci/typos', 'spelling spell check words', 'Finds spelling mistakes in code.'),

  // Publishing and releases.
  a('pypa/gh-action-pypi-publish', 'python package upload twine', 'Publishes a Python package to PyPI.', OIDC, 'for trusted publishing'),
  a('pypa/cibuildwheel', 'python wheels build package', 'Builds Python wheels for many systems.'),
  a('PyO3/maturin-action', 'python rust wheels build package', 'Builds Python packages written in Rust.'),
  a('JS-DevTools/npm-publish', 'node package registry', 'Publishes a package to npm.'),
  a('changesets/action', 'npm release version monorepo changelog', 'Opens a version pull request and can publish packages.', { contents: 'write', 'pull-requests': 'write' }),
  a('googleapis/release-please-action', 'release version changelog tag', 'Opens release pull requests from your commit messages.', { contents: 'write', issues: 'write', 'pull-requests': 'write' }),
  a('goreleaser/goreleaser-action', 'go release binary publish', 'Builds and releases Go programs with GoReleaser.', RELEASE),
  a('release-drafter/release-drafter', 'release notes changelog draft', 'Writes a draft of the next release notes.', { contents: 'write', 'pull-requests': 'read' }),
  a('ncipollo/release-action', 'github release publish assets tag', 'Makes or updates a GitHub release.', RELEASE),
  a('orhun/git-cliff-action', 'changelog release notes', 'Writes a changelog from your commits.'),
  a('tauri-apps/tauri-action', 'desktop app build release', 'Builds and releases a Tauri desktop app.', RELEASE, 'to make a release'),
  a('rust-lang/crates-io-auth-action', 'rust cargo publish trusted token', 'Gets a short-lived token to publish to crates.io.', OIDC),
  a('rubygems/release-gem', 'ruby gem publish', 'Publishes a gem to RubyGems.org.', { 'id-token': 'write', contents: 'write' }),
  a('NuGet/login', 'dotnet publish trusted token', 'Gets a short-lived key to publish to NuGet.', OIDC),

  // Containers.
  a('docker/login-action', 'image container registry sign in ghcr hub', 'Signs in to a container registry.', { packages: 'write' }, GHCR),
  a('docker/metadata-action', 'image container tags labels', 'Makes tags and labels for a Docker image.'),
  a('docker/setup-buildx-action', 'image container build', 'Sets up Buildx, the Docker image builder.'),
  a('docker/setup-qemu-action', 'image container arm platform emulator', 'Lets a runner build images for other processors.'),
  a('docker/bake-action', 'image container build many', 'Builds several Docker images with Bake.'),
  a('docker/setup-compose-action', 'container install', 'Installs Docker Compose.'),
  a('redhat-actions/buildah-build', 'image container docker podman', 'Builds a container image with Buildah.'),
  a('hadolint/hadolint-action', 'docker dockerfile lint check', 'Checks a Dockerfile for mistakes.'),
  a('ko-build/setup-ko', 'go image container install', 'Installs ko, which builds images for Go programs.'),

  // Clouds, servers and web hosting.
  a('aws-actions/configure-aws-credentials', 'aws login amazon cloud sign in oidc role credentials', 'Signs in to AWS.', OIDC, NO_KEY),
  a('aws-actions/amazon-ecr-login', 'aws docker image container registry sign in', 'Signs in to Amazon ECR.'),
  a('aws-actions/amazon-ecs-deploy-task-definition', 'aws container deploy', 'Deploys to Amazon ECS.'),
  a('google-github-actions/auth', 'gcp cloud login sign in oidc', 'Signs in to Google Cloud.', OIDC, NO_KEY),
  a('google-github-actions/setup-gcloud', 'gcp cloud install cli', 'Installs the gcloud tool.'),
  a('google-github-actions/deploy-cloudrun', 'gcp cloud container deploy run', 'Deploys to Google Cloud Run.'),
  a('Azure/login', 'microsoft cloud sign in oidc', 'Signs in to Azure.', OIDC, NO_KEY),
  a('Azure/webapps-deploy', 'microsoft cloud app service deploy', 'Deploys to an Azure web app.'),
  a('cloudflare/wrangler-action', 'deploy workers pages', 'Deploys to Cloudflare with Wrangler.'),
  a('hashicorp/setup-terraform', 'install infrastructure cloud', 'Installs Terraform.'),
  a('opentofu/setup-opentofu', 'install infrastructure cloud terraform tofu', 'Installs OpenTofu.'),
  a('pulumi/actions', 'infrastructure cloud deploy', 'Runs Pulumi commands.'),
  a('Azure/setup-helm', 'install kubernetes k8s charts', 'Installs Helm.'),
  a('Azure/setup-kubectl', 'install kubernetes k8s', 'Installs kubectl.'),
  a('helm/kind-action', 'kubernetes k8s cluster test', 'Starts a small Kubernetes cluster for tests.'),
  a('helm/chart-releaser-action', 'kubernetes k8s publish release', 'Publishes Helm charts on GitHub Pages.', RELEASE),
  a('actions/configure-pages', 'github website site', 'Reads the settings of your GitHub Pages site.'),
  a('actions/upload-pages-artifact', 'github website site', 'Packs a folder for GitHub Pages.'),
  a('actions/deploy-pages', 'github website site publish', 'Puts a packed site on GitHub Pages.', { pages: 'write', 'id-token': 'write' }),
  a('peaceiris/actions-gh-pages', 'github website site publish deploy', 'Pushes a folder to your GitHub Pages branch.', RELEASE),
  a('JamesIves/github-pages-deploy-action', 'website site publish', 'Pushes a folder to your GitHub Pages branch.', RELEASE),
  a('appleboy/ssh-action', 'server remote command deploy', 'Runs commands on a server over SSH.'),
  a('webfactory/ssh-agent', 'key private repo git', 'Loads an SSH key for the next steps.'),

  // Security.
  a('github/codeql-action/init', 'security scan code analysis start', 'Starts a CodeQL security check. Use it before the analyze action.', SCAN),
  a('github/codeql-action/analyze', 'security scan code analysis', 'Ends a CodeQL security check and sends the results.', SCAN),
  a('github/codeql-action/upload-sarif', 'security scan results', 'Sends results of another security tool to GitHub.', SCAN),
  a('actions/dependency-review-action', 'security vulnerability license pull request', 'Checks new packages in a pull request for known problems.'),
  a('actions/attest', 'security provenance sbom sign slsa supply chain', 'Signs a record of how a file was built.', { 'id-token': 'write', attestations: 'write', 'artifact-metadata': 'write' }),
  a('sigstore/cosign-installer', 'security sign image container install', 'Installs cosign, which signs images.'),
  a('anchore/sbom-action', 'security syft supply chain list', 'Makes a list of the parts in your software (SBOM).', { contents: 'write', actions: 'read' }, 'to add its files to a release'),
  a('anchore/scan-action', 'security vulnerability grype image container', 'Looks for known security problems with Grype.'),
  a('aquasecurity/trivy-action', 'security vulnerability scan image container', 'Looks for known security problems with Trivy.'),
  a('ossf/scorecard-action', 'security supply chain score', 'Checks how well a repo follows security advice.', { 'security-events': 'write', 'id-token': 'write' }),
  a('step-security/harden-runner', 'security network monitor', 'Watches or limits what a job does on the network.'),
  a('gitleaks/gitleaks-action', 'security secrets scan passwords', 'Looks for secrets in your code.'),
  a('trufflesecurity/trufflehog', 'security secrets scan passwords', 'Looks for leaked secrets in your code.'),
  a('zizmorcore/zizmor-action', 'security workflow lint check', 'Looks for security problems in workflow files.', SCAN, 'to show the results on GitHub'),

  // Pull requests, issues and messages.
  a('peter-evans/create-pull-request', 'pr commit push branch', 'Opens a pull request with the changes a job made.', { contents: 'write', 'pull-requests': 'write' }),
  a('peter-evans/create-or-update-comment', 'pr issue message', 'Writes a comment on an issue or pull request.', { issues: 'write', 'pull-requests': 'write' }),
  a('marocchino/sticky-pull-request-comment', 'pr message', 'Keeps one comment on a pull request up to date.', { 'pull-requests': 'write' }),
  a('stefanzweifel/git-auto-commit-action', 'push changes save', 'Commits and pushes the files a job changed.', RELEASE),
  a('actions/labeler', 'pr label pull request', 'Adds labels to pull requests by the files they change.', { 'pull-requests': 'write' }),
  a('actions/stale', 'issue pr close old', 'Marks and closes old issues and pull requests.', { actions: 'write', issues: 'write', 'pull-requests': 'write' }),
  a('amannn/action-semantic-pull-request', 'pr title check conventional commits', 'Checks the title of a pull request.', { 'pull-requests': 'read' }),
  a('slackapi/slack-github-action', 'message notify chat', 'Sends a message to Slack.'),
  a('nick-fields/retry', 'try again flaky command', 'Runs a command again when it fails.'),
  a('mxschmitt/action-tmate', 'debug ssh terminal', 'Opens a terminal on the runner, to find a problem.'),
];
