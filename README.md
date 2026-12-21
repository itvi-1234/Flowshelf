# flowshelf

Ready CI files for publishing packages with trusted publishing. Each guide
gives the GitHub Actions files to copy and only the steps you need, checked
against the registry's own docs.

The site is plain HTML, CSS and JavaScript. There is no build step and no
framework, so it can be served as is from GitHub Pages.

## View it locally

Open `index.html` in a browser. Everything works from disk.

Or serve the folder, which is closer to GitHub Pages:

```sh
python3 -m http.server 8790
# then open http://127.0.0.1:8790/
```

Force a theme with `?theme=dark` or `?theme=light` (handy for screenshots;
it is not saved). Without it, the page uses the saved choice from the toggle,
then the system setting.

## Folder layout

```
index.html                 homepage: hero and registry cards
builder.html               workflow builder: join blocks on a canvas, get a GitHub Actions file
guides/
  npm.html                 one page per registry: add the files, set up once, how a release goes
  pypi.html
  maven.html
  crates.html
  go.html
  npm/ pypi/ maven/ crates/ go/
                           the files shown on each page (also linked for download)
assets/
  site.css                 all styles; colour tokens for both themes at the top
  site.js                  theme toggle, dither field, code highlighting, copy, file tabs, table of contents
  diagrams/diagrams.js     the 240 x 118 line diagrams on the cards, drawn from small shapes
  builder/
    action-meta.js         reads a GitHub action's action.yml and checks owner/repo@version
    compile.js             the blocks, and graph to YAML (no DOM, so it also runs in Node)
    editor.js              the canvas, settings panel and file output
    builder.css            styles for the builder page
    blocks-data.js         made by tools/sync-blocks.py, do not edit
tools/
  sync-code.py             copies the files into the guide pages
  sync-blocks.py           builds assets/builder/blocks-data.js from the guide files
tests/
  run.sh                   runs every check below
  templates.mjs            every builder template compiles clean and passes actionlint
  browser/                 builder checks in headless Chrome (lib.mjs drives the browser)
```

## How to add a guide

1. Put the files in `guides/<registry>/`. Pin every action to a
   full commit SHA with the tag in a comment. Take the SHA from the real tag:

   ```sh
   git ls-remote https://github.com/<owner>/<repo> refs/tags/<tag> 'refs/tags/<tag>^{}'
   ```

   For an annotated tag, use the SHA on the `^{}` line. Check the file with
   `actionlint`.
2. Copy `guides/npm.html` to `guides/<registry>.html` and replace the text.
   Keep it to numbered steps: add the files, set up once, release. End with
   one `Sources:` line and the `Last checked` date.
3. Point each file tab at its file with the include markers (path relative
   to the page):

   ```html
   <pre tabindex="0"><code><!-- include: <registry>/<file> --><!-- /include --></code></pre>
   ```

   Then run `python3 tools/sync-code.py`. Use `--check` in CI to fail when a
   page is out of date.
4. On `index.html`, turn the registry's card into a link (`<a class="card" href="guides/<registry>.html">`)
   and replace the `Soon` tag with `Get the files`.
5. Every claim about a registry links to an official page that you opened and
   read. If you could not verify something, leave it out or say so plainly.

## Workflow builder

builder.html turns a graph of blocks into one workflow file. A line between two
blocks means "runs after". Small blocks are steps: a chain of them is one job,
and a new job starts where a chain splits or joins. A big block brings whole
jobs from a guide file, unchanged.

The builder keeps no copy of any workflow. The pinned action versions and the
npm jobs come from the files in `guides/`. After you change a guide file, run:

```sh
python3 tools/sync-blocks.py           # rewrite assets/builder/blocks-data.js
python3 tools/sync-blocks.py --check   # exit 1 if it is out of date
```

The script stops with an error when the npm guide file no longer has the shape
the builder expects, so a change there is never dropped without notice.

To add a small block, add an entry to `BLOCKS` in `assets/builder/compile.js`
(title, fields, and a `step()` that returns the step's YAML) and put its key in
`PALETTE`. Check the output of every template with `actionlint`.

## Checks

Serve the site (see above), then run:

```sh
./tests/run.sh                                   # all checks
ACTIONLINT=/path/to/actionlint ./tests/run.sh    # when actionlint is not on the PATH
SITE_URL=http://127.0.0.1:9000 ./tests/run.sh    # when the site is served elsewhere
```

It runs both sync checks, the template check and the browser checks (Node and
google-chrome). Browser screenshots go to `tests/browser/out/`, which git ignores.

## Code blocks

```html
<figure class="code" data-lang="yaml" data-lines>
  <figcaption class="code__bar">
    <span class="code__file">file name</span>
    <span class="code__actions"><button class="code__btn code__copy" type="button"><span class="label">Copy</span></button></span>
  </figcaption>
  <pre tabindex="0"><code>...</code></pre>
</figure>
```

`data-lang` is `yaml` (full highlighting), `js` (`//` comments) or anything
else (`#` comments).

Several files in one block: wrap the figures in `<div class="filetabs">` with a
`role="tablist"` row of `role="tab"` buttons, one per figure (`role="tabpanel"`).
See `guides/npm.html`. Without JavaScript every file shows.
`data-lines` adds line numbers; they are drawn by CSS, so they are never copied.

## Diagrams

`assets/diagrams/diagrams.js` builds each card drawing from a few shapes (box,
pin, wire, key, cube, clock and so on). Colours come from the `--dg-*` tokens,
so one drawing works in both themes. Add a drawing to the `D` object and use it
with `<div class="tile" data-diagram="name"></div>`. Diagrams are decorative
(`aria-hidden`): the card text must carry the meaning.

## Rename the site

The working name `flowshelf` appears in the `<title>` of each page and in the
wordmark in the header and footer, where `shelf` sits in a `wordmark__b`
span in the accent colour. The icon is
`assets/logo-dark.svg`, `assets/logo-light.svg` and `assets/favicon.svg`.
