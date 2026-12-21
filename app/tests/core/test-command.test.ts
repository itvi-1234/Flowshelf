// Which commands count as tests: run with npm test, or `node tests/core/test-command.test.ts`.
import assert from 'node:assert/strict';
import { commandIsTest, looksLikeTest } from '../../src/builder/core/test-command.ts';
import { test } from '../harness.ts';

test('commands that run tests', () => {
  for (const c of [
    'npm test', 'npm t', 'npm ci\nnpm test', 'npm ci && npm test -- --coverage', 'npm run test:unit', 'npm --prefix web test', 'npm run test --workspaces', 'npm run unit-test', 'npm run e2e',
    'pnpm test', 'pnpm -r test', 'pnpm --filter web test:ci', 'pnpm run test', 'yarn test', 'yarn workspace a test', 'yarn jest', 'bun test', 'CI=true npm test', 'npm test || true',
    'npx vitest run', 'npx --yes jest', 'vitest', 'jest --ci', './node_modules/.bin/mocha', 'npx playwright test', 'npx nyc npm test', 'npx cross-env CI=1 jest', 'node --test', 'node --import tsx --test tests/*.ts',
    'pytest', 'python -m pytest -q', 'python3 -m unittest', 'uv run pytest', 'poetry run pytest', 'tox', 'nox -s tests', 'coverage run -m pytest', 'python manage.py test', 'hatch test',
    'mvn -B test', 'mvn verify', './mvnw -q verify', './gradlew test', 'gradle :app:test', './gradlew integrationTest', 'gradle check',
    'go test ./...', 'go -C tools test ./...', 'cd sub && go test ./...', 'cargo test', 'cargo +nightly test --workspace', 'cargo nextest run', 'make test', 'make -j4 check',
    '(cd a; npm test)', 'if [ -f x ]; then\n  npm test\nfi', 'for d in a b; do npm test; done', 'npm \\\n  test', 'bash -c "npm ci && npm test"', 'sudo npm test', 'timeout 60 npm test', 'xvfb-run -a npm test', 'npm ci\r\nnpm test\r\n',
    'npm test 2>&1 | tee log.txt', 'npm test add', 'yarn workspace a run test',
  ]) assert.equal(looksLikeTest(c), true, c);
});
test('commands that only have the word test in them', () => {
  for (const c of [
    '', 'npm run build', 'npm ci', 'echo npm test', "echo 'npm test'", 'echo "run npm test"', '# npm test', 'npm run build # then npm test', 'cat <<EOF\nnpm test\nEOF', 'node scripts/test/run.js', './build-test.sh', 'chmod +x test.sh', 'cat npm-test.log', 'node --check test.js', './latest.sh', './test/setup.sh',
    'cp -r test out', 'test -f a && make', '[ -d test ]', 'mkdir pytest', 'which pytest', 'pip install pytest tox', 'npm install jest', 'npm i -D vitest', 'pnpm add mocha', 'npm --prefix web install jest', 'yarn workspace a add jest', 'npx playwright install', 'npm run build:test', 'npm run lint', 'npm run test:build',
    'go build ./...', 'go vet ./...', 'cargo build --tests', 'cargo test --no-run', 'cargo nextest list', 'mvn -B package -DskipTests', 'mvn verify -DskipTests', 'mvn -Dmaven.test.skip=true verify', 'gradle build -x test', 'gradle assemble', 'jest --version', 'pytest --collect-only',
    'git commit -m "npm test"', 'make testdata', 'npm publish', 'npm run contest', 'npm run latest', 'npm run protest',
  ]) assert.equal(looksLikeTest(c), false, c);
});
test('a script file named like a test, and a step named like one', () => {
  for (const c of ['./test.sh', './scripts/run-tests.sh', 'bash test.sh', 'sh ./ci/test.sh', 'node test.js', 'python tests.py', 'script/test', 'npm ci\n./run_tests.sh --all']) assert.equal(looksLikeTest(c), true, c);
  for (const [name, is] of [['Run tests', true], ['Unit tests', true], ['Test', true], ['Set up the test database', false], ['Upload test report', false], ['Latest', false]] as const) assert.equal(commandIsTest({ name, command: './ci.sh' }), is, name);
  assert.equal(commandIsTest({ name: 'Run tests', command: './ci.sh', isTest: false }), false);
  assert.equal(commandIsTest({ name: 'Run tests', command: '' }), false);
});
test('what the user says wins', () => {
  assert.equal(commandIsTest({ command: 'npm test' }), true);
  assert.equal(commandIsTest({ command: 'npm test', isTest: false }), false);
  assert.equal(commandIsTest({ command: './check-all', isTest: true }), true);
  assert.equal(commandIsTest({ command: './check-all' }), false);
});
test('odd and long commands are read fast', () => {
  const start = performance.now();
  for (const x of ['test ', 'test;', '"test', "'", '$(test ', '`test', 'bash -c "test ', '<<test\n', 'npm test-', 'a:test', '${{ test', '\\', '\n', 'x-test-', ':test']) looksLikeTest('test ' + x.repeat(Math.ceil(100_000 / x.length)));
  assert.ok(performance.now() - start < 3000, String(performance.now() - start));
});
