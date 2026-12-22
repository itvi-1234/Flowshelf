<p align="center">
  <a href="https://itvi-1234.github.io/Shipblocks/">
    <picture>
      <source media="(prefers-color-scheme: light)" srcset="docs/banner-light.svg">
      <img alt="Shipblocks" src="docs/banner-dark.svg" width="100%">
    </picture>
  </a>
</p>

<p align="center"><strong>Ready CI files for publishing packages with trusted publishing.</strong></p>

<p align="center">
  <a href="https://github.com/itvi-1234/Shipblocks/actions/workflows/deploy.yml"><img alt="Site build" src="https://github.com/itvi-1234/Shipblocks/actions/workflows/deploy.yml/badge.svg?branch=main"></a>
  <img alt="React" src="https://img.shields.io/badge/React-161b22?style=flat&logo=react&logoColor=5B9DFF">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-161b22?style=flat&logo=typescript&logoColor=5B9DFF">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-161b22?style=flat&logo=vite&logoColor=5B9DFF">
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind%20CSS-161b22?style=flat&logo=tailwindcss&logoColor=5B9DFF">
</p>

<p align="center">
  <a href="https://itvi-1234.github.io/Shipblocks/"><strong>Open the site</strong></a> ·
  <a href="https://itvi-1234.github.io/Shipblocks/builder.html">Workflow builder</a> ·
  <a href="https://itvi-1234.github.io/Shipblocks/check.html">Check a workflow</a> ·
  <a href="https://itvi-1234.github.io/Shipblocks/errors.html">Explain an error</a>
</p>

<p align="center">
  <a href="https://itvi-1234.github.io/Shipblocks/"><img alt="The home page: guides for five registries, and three tools" src="docs/screenshots/hero.webp" width="100%"></a>
</p>

- **Guides** for npm, PyPI, Maven Central, crates.io and Go: the GitHub Actions files to copy,
  and only the steps you need.
- **Workflow builder:** join blocks on a canvas, or start from a public repo, and copy the
  workflow file. **Play** shows which jobs would run and why. Nothing runs on GitHub.
- **Check a workflow:** finds risky parts in a workflow file and offers fixes.
- **Explain an error:** finds known failures in a publish log and says how to fix them.

## Screenshots

**Workflow builder**

![The workflow builder while Play runs: blocks on the canvas, the workflow file beside them](docs/screenshots/play.webp)

**Check a workflow**

![A workflow file with the problems found in it and a fix for each](docs/screenshots/check.webp)

**Explain an error**

![A publish log, the known error in it and how to fix it](docs/screenshots/errors.webp)

## How it is made

The site is made with React, Vite, TypeScript and Tailwind. Every page is built to
plain HTML, so GitHub Pages can serve it. There is no server.

## Run it

You need Node (the version is under `engines` in `app/package.json`).

```sh
cd app
npm ci
npm run dev        # opens a dev server and prints its address
```

Add `?theme=dark` or `?theme=light` to an address to try a theme. It is not saved.

## Test it

In `app/`:

```sh
npm run typecheck
npm test                                    # unit tests
ACTIONLINT=/path/to/actionlint npm test     # when actionlint is not on the PATH
```

Without `actionlint`, the tests skip the lint parts and say so. When `shellcheck` is installed,
`actionlint` runs it too, as on GitHub's machines. Some tests measure speed and can fail when the
computer is busy.

The browser tests need `google-chrome` and a built site. Build and serve it in one terminal:

```sh
npm run build
npm run preview -- --port 8791 --strictPort --host 127.0.0.1
```

Then run them in another one:

```sh
for t in tests/browser/*.mjs; do node "$t"; done
SITE_URL=http://127.0.0.1:9000 node tests/browser/smoke.mjs    # when the site is served elsewhere
```

Their screenshots go to `app/tests/browser/out/`, which git ignores.

## Build it

```sh
cd app
npm run build                          # makes app/dist
BASE_PATH=/Shipblocks/ npm run build    # when the site is served from a sub-path
npm run preview                        # serves app/dist (use the same BASE_PATH)
```

## Folders

```
guides/<registry>/     the files people copy: workflows, scripts. The site shows these same files
assets/                favicon, logos and the picture for link previews (og.png)
docs/                  the banner and the pictures in this file
app/
  src/routes.ts        the list of pages
  src/pages/           the pages, with one file per guide in pages/guides/
  src/components/      parts the pages share
  src/builder/core/    the builder's logic: blocks, templates, graph to YAML. No page code
  src/builder/ui/      the builder's screen
  src/builder/play/    the preview run
  src/builder/repo/    Start from a repo
  src/builder/share/   the share link, Open in GitHub and the setup checklist
  src/builder/actions/ the search for actions
  src/check/           Check a workflow
  src/errors/          Explain an error
  src/styles/          colours for both themes are in tokens.css
  scripts/             used by the build: copies the guide files, writes the HTML pages
  tests/               unit tests, and the browser tests in tests/browser/
```

The old site is still here, but it is not deployed: `index.html`, `builder.html`,
`guides/*.html`, `tools/`, `tests/`, and everything in `assets/` other than the favicon, the
logos and og.png. The new site does not use these files.

## Add a guide

1. Put the files in `guides/<registry>/`. Pin every action to a full commit SHA, with
   the version in a comment. Get the SHA from the real tag:

   ```sh
   git ls-remote https://github.com/<owner>/<repo> refs/tags/<tag> 'refs/tags/<tag>^{}'
   ```

   If there is a line that ends with `^{}`, use the SHA on that line. Check the files with
   `actionlint`. All guides must pin an action to the same version.
2. Add the registry to `GUIDES` in `app/src/routes.ts`. The build stops when a folder in
   `guides/` has no page, or a page has no folder.
3. Copy `app/src/pages/guides/NpmGuide.tsx` to a new file, change the text and import your
   files with `?raw`. Keep it short: add the files, set up once, how a release goes.
4. Add the new page to `app/src/pages/load.ts`, a card to `app/src/pages/HomePage.tsx`, and a
   drawing to `app/src/components/diagrams.ts`. The sidebar finds the page by itself.
5. Every claim about a registry needs a link to an official page that you opened and read.
   If you could not check something, leave it out.

Do not copy a guide file into the app. The pages and the builder read `guides/` when the
site is built.

## Change the builder

The basic blocks and the templates are in `app/src/builder/core/compile.ts`. The blocks for
checks, files, releases, images, deploys and upkeep are in `more-blocks.ts` beside it. For a new
block of that kind:

1. Add its name to `MoreType` in `types.ts`, its entry to `moreBlocks()` and its key to a group
   in `MORE_GROUPS`, both in `more-blocks.ts`.
2. Put its checks in `more-checks.ts`. The settings of a job (environment, condition, variables,
   matrix, database) are in `job-extra.ts`.
3. Add what Play says to `play/more-words.ts`, its setup steps to `share/more-items.ts`, and other
   words for the search to `ui/block-words.ts`.

The jobs of the five publish blocks (npm, PyPI, Maven Central, crates.io, Go) come from the files
in `guides/`. If a file changes in a way the builder does not know, the build stops with an error.

Do not write action versions in the code. An action that a guide file pins gets that version. The
others are looked up on GitHub when the user adds the block, and are kept in the block with their
commit.

The words of each publish block are in `app/src/builder/core/registries.ts`. For a new registry,
add an entry there and its type in `types.ts`. Then `npm run typecheck` shows the other places
that need it: the template, the setup checklist and Start from a repo.

Run `npm test` in `app/` with `actionlint`: it lints every template and many graphs with the other
blocks.

## Deploy

`.github/workflows/deploy.yml` checks and builds the site on every pull request. On `main` it
also puts the site on GitHub Pages. You can start it by hand from the Actions tab.

One time only: in the repo settings, open **Pages** and set **Source** to **GitHub Actions**.
Do this before the first push to `main`, or the deploy fails.
