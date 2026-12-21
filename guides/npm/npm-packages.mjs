#!/usr/bin/env node
// Finds the npm packages in this repository and looks each one up on npmjs.com.
// It reads only public registry data, so it needs no token.
//
//   node npm-packages.mjs plan --out plan.tsv [--packages dir1,dir2]
//   node npm-packages.mjs card --out card.json
//   node npm-packages.mjs render --in card.json --out card.md --outputs outputs.txt
//
// card runs on the pull request and saves only data. render runs in the comment
// workflow, from the default branch: it checks that data strictly and writes the
// comment. Repository, workflow file and environment come from the comment side.
//
// A package is every package.json that git tracks, except "private": true ones
// and the ones in test, fixture and example folders. To leave a package out,
// set "private": true in its package.json.
//
// Needs Node 20 or later. Put this file at .github/scripts/npm-packages.mjs.

import { execFileSync } from "node:child_process";
import { appendFileSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";

const REGISTRY = "https://registry.npmjs.org";
const PLACEHOLDER = "0.0.0-stage"; // what npm shows for a staged package that is not approved yet
const SKIP_FOLDERS = new Set(["node_modules", "test", "tests", "__tests__", "fixtures", "examples", "example"]);
const MARKER = "<!-- npm-setup-card -->";

const args = Object.fromEntries(
  process.argv.slice(3).reduce((pairs, arg, i, all) => (arg.startsWith("--") ? [...pairs, [arg.slice(2), all[i + 1] ?? ""]] : pairs), []),
);
const repo = process.env.GITHUB_REPOSITORY || args.repo || "";
const workflow = process.env.PUBLISH_WORKFLOW || args.workflow || "npm-publish.yml";
const environment = process.env.PUBLISH_ENVIRONMENT ?? args.env ?? "npm";

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

// Every package in the repository, dependencies before the packages that use them.
function findPackages() {
  const files = execFileSync("git", ["ls-files", "-z", "--", "package.json", "**/package.json"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  const found = new Map();
  for (const file of files) {
    const dir = posix.dirname(file);
    if (dir.split("/").some((part) => SKIP_FOLDERS.has(part))) continue;
    const json = JSON.parse(readFileSync(file, "utf8"));
    if (json.private === true || !json.name || !json.version) continue;
    if (found.has(json.name)) fail(`${json.name} is in both ${found.get(json.name).dir} and ${dir}.`);
    const raw = typeof json.repository === "string" ? json.repository : json.repository?.url || "";
    const url = raw.replace(/^github:/, "").replace(/^.*github\.com[:/]/i, "").replace(/\.git$/, "").replace(/\/$/, "");
    const deps = Object.keys({ ...json.dependencies, ...json.optionalDependencies, ...json.peerDependencies });
    found.set(json.name, { dir, name: json.name, version: json.version, deps, repoOk: url.toLowerCase() === repo.toLowerCase() });
  }
  const ordered = [];
  const state = new Map();
  const visit = (name, path) => {
    if (state.get(name) === "done") return;
    if (state.get(name) === "busy") fail(`dependency cycle: ${[...path, name].join(" -> ")}`);
    state.set(name, "busy");
    for (const dep of found.get(name).deps.filter((d) => found.has(d)).sort()) visit(dep, [...path, name]);
    state.set(name, "done");
    ordered.push(found.get(name));
  };
  [...found.keys()].sort().forEach((name) => visit(name, []));
  return ordered;
}

// A registry document, or null when npm has no such package. Asks again when npm is busy.
async function get(url, accept = "application/json") {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { accept }, signal: AbortSignal.timeout(30000) });
      if (response.status === 404) return null;
      if (response.ok) return await response.json();
      if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 4) fail(`npm answered HTTP ${response.status} for ${url}`);
    } catch (error) {
      if (attempt === 4) fail(`could not reach npm for ${url}: ${error.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000 * attempt));
  }
}

const path = (name) => name.replace("/", "%2F");

// Whether the latest version came from trusted publishing in this repository and workflow file.
// npm does not show trusted publisher settings, so one added but not used yet looks like none.
async function trusted(name, latest) {
  const version = await get(`${REGISTRY}/${path(name)}/${latest}`);
  if (!version?._npmUser?.trustedPublisher) return false;
  const attestations = version.dist?.attestations?.url && (await get(version.dist.attestations.url));
  for (const item of attestations?.attestations || []) {
    if (!item.predicateType?.startsWith("https://slsa.dev/provenance/")) continue;
    const statement = JSON.parse(Buffer.from(item.bundle.dsseEnvelope.payload, "base64").toString());
    const from = statement.predicate?.buildDefinition?.externalParameters?.workflow;
    if (from) return String(from.repository).toLowerCase() === `https://github.com/${repo}`.toLowerCase() && posix.basename(String(from.path)) === workflow;
  }
  return true; // A private repository gets no provenance, so the trusted publisher is all there is to check.
}

// published: this version is on npm. new: the package is not on npm. staged: only a staged first
// release that nobody approved yet. update: a new version of a package that is on npm.
async function lookUp(pkg) {
  const doc = await get(`${REGISTRY}/${path(pkg.name)}`, "application/vnd.npm.install-v1+json");
  if (!doc) return { ...pkg, status: "new", trust: "-" };
  const versions = Object.keys(doc.versions || {});
  if (versions.includes(pkg.version)) return { ...pkg, status: "published", trust: "-" };
  if (versions.every((v) => v === PLACEHOLDER)) return { ...pkg, status: "staged", trust: "no" };
  const latest = doc["dist-tags"]?.latest;
  return { ...pkg, status: "update", trust: latest && (await trusted(pkg.name, latest)) ? "yes" : "no" };
}

async function lookUpAll(packages) {
  const results = [];
  for (let i = 0; i < packages.length; i += 8) results.push(...(await Promise.all(packages.slice(i, i + 8).map(lookUp))));
  return results;
}

function trustCommand(names) {
  const flags = `--file ${workflow} --repo ${repo}${environment ? ` --env ${environment}` : ""} --allow-publish --allow-stage-publish --yes`;
  if (names.length === 1) return `npx --yes "npm@^11.15.0" trust github ${names[0]} ${flags}`;
  return [`for p in ${names.join(" ")}; do`, `  npx --yes "npm@^11.15.0" trust github "$p" ${flags}`, "  sleep 2", "done"].join("\n");
}

const NOTE = {
  published: "already on npm, skipped",
  new: "not on npm yet: staged, then approve it on npmjs.com",
  staged: "staged first release waits for approval on npmjs.com, skipped",
  update: "publishes with trusted publishing",
};

async function plan() {
  let packages = findPackages();
  if (args.packages?.trim()) {
    const wanted = args.packages.split(",").map((d) => posix.normalize(d.trim()).replace(/\/$/, "")).filter(Boolean);
    for (const dir of wanted) if (!packages.some((p) => p.dir === dir)) fail(`${dir} is not a package folder. Found: ${packages.map((p) => p.dir).join(", ")}`);
    packages = packages.map((p) => (wanted.includes(p.dir) ? p : { ...p, skip: true }));
  }
  const checked = await lookUpAll(packages.filter((p) => !p.skip));
  const rows = packages.map((p) => checked.find((c) => c.name === p.name) || { ...p, status: "not-selected", trust: "-" });
  if (!rows.length) fail("No npm packages found. Each needs a package.json with a name and a version, and no \"private\": true.");
  writeFileSync(args.out, rows.map((r) => [r.dir, r.name, r.version, r.status, r.trust].join("\t")).join("\n") + "\n");
  const summary = ["## npm", "", "| Package | Folder | Version | What happens |", "| --- | --- | --- | --- |"];
  for (const r of rows) {
    let note = NOTE[r.status] || "not selected, only built";
    if (r.status === "update" && r.trust === "no") note += ". ⚠️ Run once first: `" + trustCommand([r.name]) + "`";
    if (!r.repoOk && ["new", "update"].includes(r.status)) note += `. ⚠️ Set repository.url to https://github.com/${repo}`;
    summary.push(`| ${r.name} | ${r.dir} | ${r.version} | ${note} |`);
    if (r.status === "update" && r.trust === "no")
      console.log(`::warning::${r.name}: no trusted publisher found for ${workflow}. If npm refuses, run once (asks for 2FA): ${trustCommand([r.name])}`);
  }
  appendFileSync(process.env.GITHUB_STEP_SUMMARY || "/dev/stdout", summary.join("\n") + "\n");
}

// Saves what npm says about each package as data. No text for the comment here:
// a pull request can change this file, so render() trusts none of it.
async function card() {
  const rows = await lookUpAll(findPackages());
  const packages = rows.map((r) => ({ name: r.name, version: r.version, dir: r.dir, status: r.status, trust: r.trust, repo_ok: r.repoOk }));
  writeFileSync(args.out, JSON.stringify({ packages }, null, 2) + "\n");
  console.log(JSON.stringify({ packages }, null, 2));
}

// Rules for the card data. Anything else makes the whole card not valid.
const MAX_BYTES = 65536;
const MAX_PACKAGES = 200;
const NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/[a-z0-9._~-]+|[a-z0-9][a-z0-9._~-]*)$/;
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const DIR = /^[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/;
const FIELDS = ["dir", "name", "repo_ok", "status", "trust", "version"];
const TRUST = { new: ["-"], published: ["-"], staged: ["no"], update: ["yes", "no"] };

function readCard(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error("no card file");
  if (stat.size > MAX_BYTES) throw new Error(`card file is over ${MAX_BYTES} bytes`);
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("card file is not JSON"); // the parser's message would quote the file
  }
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!isObject(data) || Object.keys(data).join() !== "packages") throw new Error("card must have only a packages list");
  if (!Array.isArray(data.packages) || data.packages.length > MAX_PACKAGES) throw new Error(`packages must be a list of at most ${MAX_PACKAGES}`);
  const names = new Set();
  return data.packages.map((p, i) => {
    const where = `package ${i + 1}`;
    if (!isObject(p) || Object.keys(p).sort().join() !== FIELDS.join()) throw new Error(`${where} must have exactly: ${FIELDS.join(", ")}`);
    if (typeof p.name !== "string" || p.name.length > 214 || !NAME.test(p.name)) throw new Error(`${where} has a name npm does not allow`);
    if (names.has(p.name)) throw new Error(`${where} repeats a name`);
    names.add(p.name);
    if (typeof p.version !== "string" || p.version.length > 64 || !VERSION.test(p.version)) throw new Error(`${where} has a version that is not semver`);
    if (typeof p.dir !== "string" || p.dir.length > 255) throw new Error(`${where} has a bad folder`);
    if (p.dir !== "." && (!DIR.test(p.dir) || p.dir.split("/").some((part) => part === "." || part === ".."))) throw new Error(`${where} has a bad folder`);
    if (typeof p.status !== "string" || !Object.hasOwn(TRUST, p.status) || !TRUST[p.status].includes(p.trust)) throw new Error(`${where} has an unknown status or trust value`);
    if (typeof p.repo_ok !== "boolean") throw new Error(`${where} has a repo_ok that is not true or false`);
    return { name: p.name, version: p.version, dir: p.dir, status: p.status, trust: p.trust, repoOk: p.repo_ok };
  });
}

// Writes the comment from checked card data. Names and folders go in code spans,
// so they cannot mention anyone or add formatting.
function render() {
  let rows;
  try {
    rows = readCard(args.in);
  } catch (error) {
    console.log(`::warning::The card data was not valid: ${error.message}`);
    writeFileSync(args.out, [MARKER, "### npm publishing", "", "The card data from this pull request was not valid, so there is no card. See the npm setup card run.", ""].join("\n"));
    appendFileSync(args.outputs, "needed=true\n");
    return;
  }
  const pick = (...statuses) => rows.filter((r) => statuses.includes(r.status));
  const bold = (list) => list.map((r) => `- **\`${r.name}\`** \`${r.version}\``);
  const fresh = pick("new");
  const staged = pick("staged");
  const trust = [...staged, ...pick("update").filter((r) => r.trust === "no")];
  const ready = pick("update").filter((r) => r.trust === "yes");
  const badRepo = [...fresh, ...trust, ...ready].filter((r) => !r.repoOk);
  const lines = [MARKER, "### npm publishing", ""];
  if (!fresh.length && !trust.length && !badRepo.length)
    lines.push(ready.length ? "Nothing to set up. Merge to publish." : "Nothing to publish: every version is already on npm.", "");
  if (fresh.length)
    lines.push(
      "**New package. Nothing to do before merge.** After merge, CI stages it. Then on npmjs.com, open the **Staged Packages** tab and click **Approve** (asks for 2FA).",
      "",
      ...bold(fresh),
      "",
    );
  if (staged.length)
    lines.push(
      "**Approve first.** A staged first release is still waiting. On npmjs.com, open the **Staged Packages** tab and click **Approve** (asks for 2FA). Then run the command below.",
      "",
      ...bold(staged),
      "",
    );
  if (trust.length)
    lines.push(
      "**Set up trusted publishing, once.** The names come from this pull request: check that each one is a package of this repository. Then run this on your computer (asks for 2FA), and merge within 2 days:",
      "",
      "```sh",
      trustCommand(trust.map((r) => r.name)),
      "```",
      "",
      'Already ran it? Skip this. To check, run `npx --yes "npm@^11.15.0" trust list <package>`.',
      "",
    );
  if (badRepo.length)
    lines.push(`**Fix package.json.** Set \`repository.url\` to \`https://github.com/${repo}\` in:`, "", ...badRepo.map((r) => `- \`${r.dir === "." ? "" : `${r.dir}/`}package.json\``), "");
  if (ready.length) lines.push("**Publishes on merge:**", "", ...bold(ready), "");
  writeFileSync(args.out, lines.join("\n"));
  appendFileSync(args.outputs, `needed=${fresh.length + trust.length + badRepo.length + ready.length > 0}\n`);
  console.log(lines.join("\n"));
}

const command = { plan, card, render }[process.argv[2]];
if (!command || !args.out || (process.argv[2] === "render" && !(args.in && args.outputs)))
  fail("usage: npm-packages.mjs plan --out FILE [--packages dirs] | card --out FILE | render --in FILE --out FILE --outputs FILE");
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) fail("set GITHUB_REPOSITORY (owner/repo) or pass --repo.");
await command();
