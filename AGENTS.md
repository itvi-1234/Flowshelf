# Notes for coding agents

Shipblocks is a static site with ready GitHub Actions files that publish packages to npm, PyPI,
Maven Central, crates.io and Go. It also has a workflow builder, a workflow checker and an error
explainer. The site is a React app in `app/`. Every page is pre-rendered to plain HTML and served
by GitHub Pages. There is no server.

[CONTRIBUTING.md](CONTRIBUTING.md) has the folders, how to add a guide and how to change the
builder. Read it before a change in those parts.

## Commands

Run them in `app/`:

```sh
npm ci
npm run typecheck
ACTIONLINT=/path/to/actionlint npm test   # unit tests; without actionlint the lint parts are skipped
npm run build                             # app/dist
npm run dev                               # dev server
```

Browser tests need `google-chrome` and a served build:

```sh
npm run build && npm run preview -- --port 8791 --strictPort --host 127.0.0.1
node tests/browser/smoke.mjs              # one file; SITE_URL=<address> for another server
```

Run only the browser tests for the pages you changed, a few at a time. Each one starts Chrome.

## Rules

### Facts

- Every claim about a registry needs a link to an official page that you opened and read. If you
  could not check something, leave it out.
- Never write that the site or a file was "tested", or that a publish ran for real.
- Do not call the project open source.

### Safety

- Never publish to a real registry, not even to try a guide. Dry runs and builds only.
- Never read, print or ask for tokens or other secrets.

### Actions and versions

- Pin every action in `guides/` to a full commit SHA, with the version in a comment. Get the SHA
  from the real tag with `git ls-remote`, as CONTRIBUTING.md shows. All guides pin an action to
  the same version.
- Do not write action versions in the app code. They come from the guide files, or are looked up
  on GitHub when a block is added.
- `guides/` is the only copy of the guide files. The build reads it. Do not copy them into `app/`.

### Code

- Pages are rendered on Node at build time, then in the browser. Code that runs when a module
  loads must not use `window`, `document` or `localStorage`. Use them in effects and handlers.
- Colours come from `app/src/styles/tokens.css`. Check a change in the light and the dark theme.
- Storage keys start with `flowshelf-`, the old name of the project. Keep them: a new key would
  lose the work people saved in the builder.
- `index.html`, `builder.html`, `guides/*.html`, `tools/`, `tests/` and most of `assets/` at the
  top of the repo are the old site. It is not deployed. Do not change these files.
- A test that measures speed can fail when the computer is busy. Run it again alone before you
  trust the failure.

### Words

- Use very simple English: short sentences and common words. Pages stay short. The site is a
  shelf of ready files, not a manual.
- Headings in sentence case.

## When you finish

Run the typecheck, the unit tests and the browser tests of the pages you touched. Say what you
checked and what you did not.
