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

## See it work

**Workflow builder:** add blocks, change their settings, then press Play.

![Blocks added one by one to make an npm publish workflow, its settings opened, then Play shows the run step by step](docs/demos/builder.webp)

**Check a workflow:** see the risky parts of a file and fix them.

![An example workflow is checked, problems are fixed one by one and all at once, then the file opens as blocks](docs/demos/check.webp)

**Explain an error:** paste a failed log and see how to fix it.

![An npm log and a PyPI log are explained, then the list of known errors opens](docs/demos/errors.webp)

## How it is made

The site is made with React, Vite, TypeScript and Tailwind. Every page is built to
plain HTML, so GitHub Pages can serve it. There is no server.

## Run it

```sh
cd app
npm ci
npm run dev        # opens a dev server and prints its address
```

## Contributing

Fixes and new guides are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to set up, check a
change and add a guide. Notes for coding agents are in [AGENTS.md](AGENTS.md).
