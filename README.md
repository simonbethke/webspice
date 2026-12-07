# webspice

Open LTspice schematic viewer and simulator that runs entirely in your browser.
webspice parses LTspice (`.asc`) schematic files with a Rust library, exports
the AST to WebAssembly, and renders it as interactive SVG with a
[Stencil](https://stenciljs.com/)-based web frontend.

**Live demo:** <https://simonbethke.github.io/webspice/>

![webspice running on GitHub Pages](web/screenshots/gh-pages-live.png)

## Features

- **LTspice schematic parsing** — `.asc` files (schematics, symbols, directives)
  parsed into a JSON AST; `.asy` symbol support with a bundled symbol corpus.
- **High-fidelity SVG rendering** — LTspice-like colors, fonts, grids, and
  component styling, all driven by a central render configuration.
- **In-browser simulation** — DC/AC/transient analysis via
  [rgspice](https://github.com/simonbethke/rgspice) (an ngspice port to Rust),
  compiled to WebAssembly, with plotted results.
- **Interactive viewer** — pan, zoom, component library browser, import/export
  of plans and models, settings with persistence, dark/light themes, and a
  multi-language UI (English/German).
- **Fully client-side** — no server, no uploads; your schematics stay in the
  browser.

## Architecture

| Layer | Tech | Location |
| --- | --- | --- |
| Parser & simulation | Rust (library) | `src/` |
| WebAssembly export | wasm-bindgen / wasm-pack | `src/wasm_api.rs`, built to `web/wasm/` |
| Web frontend | Stencil + TypeScript, AST → SVG | `web/src/` |
| Deployment | GitHub Pages via `gh-pages` branch | `web/www/` |

The complete project knowledge — file formats, AST contract, rendering rules,
build pipeline, and test cases — lives in
[`docs/documentation.md`](docs/documentation.md).

## Building from source

Prerequisites: Rust (stable), Node.js/npm, [wasm-pack](https://rustwasm.github.io/wasm-pack/).

```sh
# Rust side: check, build, test
cargo clippy --all-targets -- -D warnings
cargo test

# Web side (from web/): unit tests and full build
cd web
npm install
npm run test
.\build.ps1        # builds WASM + Stencil bundle into web/www/
```

The build script (`web/build.ps1`) produces the deployable site in `web/www/`
(including `.nojekyll`). Deployment to GitHub Pages is done with
`git subtree push --prefix web/www origin gh-pages` (see
`docs/documentation.md`, section "Deployment").

## Project structure

```
src/                  Rust parser library (+ WASM API)
tests/                Rust integration tests and .asc fixtures
sym/                  LTspice symbol corpus (read-only reference)
web/                  Stencil/TypeScript web frontend
  src/                components, renderer, config
  www/                generated build output (deployed to gh-pages)
  wasm/               generated WASM artifacts
docs/documentation.md single source of truth for the project
```

## License

webspice is released under the [MIT License](LICENSE).

The WebAssembly bundle includes [rgspice](https://github.com/simonbethke/rgspice)
(BSD 3-Clause, a port of [ngspice](https://ngspice.sourceforge.io/)); see
[THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md) for the full notices.