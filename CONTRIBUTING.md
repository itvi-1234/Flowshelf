# Contributing to Shipblocks

Thank you for helping. Small fixes, such as a typo, a broken link or a wrong line in a guide, can
go straight to a pull request. For a new registry, a new tool or a big change to the builder, open
an issue first, so we can agree on it before you spend time on it.

## Set up

You need Node (the version is under `engines` in `app/package.json`).

```sh
cd app
npm ci
npm run dev        # opens a dev server and prints its address
```

Add `?theme=dark` or `?theme=light` to an address to try a theme. It is not saved.

## Check your change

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

With `SITE_URL`, the full address of the home page, the build also adds canonical links and link
previews to the pages and writes `sitemap.xml`. The Site workflow sets it. Its path must be the
same as `BASE_PATH`:

```sh
BASE_PATH=/Shipblocks/ SITE_URL=https://itvi-1234.github.io/Shipblocks/ npm run build
```

## Folders

```
AGENTS.md              notes for coding agents (CLAUDE.md loads it)
guides/<registry>/     the files people copy: workflows, scripts. The site shows these same files
assets/                favicon, logos and the picture for link previews (og.png)
docs/                  the banner and the pictures in the README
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

## Rules for the text

- Use very simple English: short sentences and common words. Keep pages short.
- Every claim about a registry needs a link to an official page that you opened and read. If you
  could not check something, leave it out.
- Do not write that the site or a file was "tested", or that a publish ran for real.
- Never publish to a real registry to try a guide. Use dry runs and builds.
- Never put a token or another secret in an issue, a pull request or a log you paste.

## Pull requests

- One change per pull request.
- Start the title with its kind: `feat:`, `fix:`, `docs:`, `test:` or `chore:`.
- Say what you changed and how you checked it: the commands you ran and the pages you looked at.
- For a change you can see, add a screenshot in the dark and the light theme.
- The Site workflow must pass.

## Deploy

`.github/workflows/deploy.yml` checks and builds the site on every pull request. On `main` it
also puts the site on GitHub Pages. You can start it by hand from the Actions tab.

One time only: in the repo settings, open **Pages** and set **Source** to **GitHub Actions**.
Do this before the first push to `main`, or the deploy fails.
