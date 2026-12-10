# Felt design tokens

Design tokens for the Felt design system. The source is the DTCG-formatted Figma
export in `tokens/figma/`; the build generates layered CSS custom properties from it.

## Setup

```sh
npm ci
```

## Build

```sh
npm run build
```

Wireit type-checks and compiles the pipeline, then generates the CSS. A build starts by
removing `dist/css/`, so removed or renamed tokens cannot leave stale output.

## Source layout

The Figma export is kept verbatim: one folder per collection, one file per source mode.

```text
tokens/figma/
├── Primitives/Value.tokens.json
├── Semantic colors/{Light,Dark}.tokens.json
├── Semantic units/Default.tokens.json
├── Density/{Default,Compact,Spacious}.tokens.json
├── Semantic motion/Mode 1.tokens.json
├── High contrast colors/{Light,Dark}.tokens.json
├── Glass colors/{Light,Dark}.tokens.json
└── High contrast units/Default.tokens.json
```

`tokens.config.yaml` decides which collections are built and how. A collection with one
file needs no selector. Unit collections name their source files by `density` (or
`densities`); other roles use `source` (or `sources`). Light/Dark scheme pairs are
discovered automatically for `role: color`.

```yaml
base:
  - name: Primitives
    role: primitive
  - name: Semantic motion
    role: motion
  - name: Semantic colors
    role: color
  - name: Semantic units
    role: unit
    density: Default
  - name: Density
    role: density
    density: Default

modes:
  - name: glass
    collections:
      - name: Glass colors
        role: color
  - name: high-contrast
    collections:
      - name: High contrast colors
        role: color
      - name: High contrast units
        role: unit
        density: Default

densities:
  - name: compact
    collection: Density
    density: Compact
  - name: spacious
    collection: Density
    density: Spacious
```

`Density` is a source-only collection: it exports its tokens under `felt/density/*`, so
the density files define `--felt-density-*` properties. Its `Default` mode is used as the
comparison baseline but is not emitted — those values would only repeat the semantic
defaults. Without `data-felt-density`, components use the base tokens from `global.css`.

## Generated CSS

```text
dist/css/
├── global.css                 base package (primitives + semantics + schemes)
├── modes/
│   ├── glass.css
│   └── high-contrast.css
└── density/
    ├── compact.css
    └── spacious.css
```

Load `global.css` first. Modes override base tokens and density files define
`--felt-density-*` tokens, so both depend on it:

```css
@import "./dist/css/global.css";
@import "./dist/css/modes/glass.css";
@import "./dist/css/density/compact.css";
```

`global.css` declares the top-level cascade-layer order; mode and density files only
declare their own layer. Load `global.css` first so that order is established. The
`semantic.*` sublayers (`unit`, `motion`, `light`, `dark`) are created inside `semantic`
by `global.css`.

```css
@layer primitive, semantic, scheme, density, mode;
```

Unit tokens are grouped into sublayers by category:
`semantic.border-radius`, `semantic.border-width`, `semantic.font-size`,
`semantic.icon-size`, and so on. Categories that also hold tokens directly, such as
`semantic.space`, keep a single sublayer for the whole category. Primitives are grouped
one level deep:
`primitive.color`, `primitive.border`, `primitive.font`, `primitive.space`,
`primitive.effect`, `primitive.glyph`, `primitive.layout`, `primitive.opacity`,
`primitive.duration`, `primitive.easing`.

## Schemes, modes, and densities

These are independent axes:

| Axis | Values | Attribute |
|---|---|---|
| Scheme | light / dark | `color-scheme` |
| Mode | glass / high-contrast | `data-felt-mode` |
| Density | default / compact / spacious | `data-felt-density` |

Modes are mutually exclusive; density composes with either.

```css
:root {
  color-scheme: light dark;
}
```

```html
<html data-felt-mode="glass" data-felt-density="compact">
```

Modes are not namespaced: a mode file overrides the base tokens directly under
`[data-felt-mode="…"]`.

Density is namespaced by the Figma export itself. Each density file declares the
complete density-sensitive set under `--felt-density-*`: every token the density
changes, plus every token that aliases one (for example
`space.interactive.horizontal.action` → `space.lg`). Its references point at
`--felt-density-*` targets, so a scoped density resolves entirely through its own tokens
and never falls back to Default. There is no Default density file; without a
`data-felt-density` attribute components use the base tokens from `global.css`.

## Token values are references

Primitives are the only tokens with literal values. Semantic and mode tokens are
`var()` chains that end at a primitive, so changing a primitive updates everything that
depends on it. There are no fallback values in the generated CSS.

```css
--felt-color-surface-primary: light-dark(
  var(--felt-color-surface-primary-on-light),
  var(--felt-color-surface-primary-on-dark)
);
--felt-color-surface-primary-on-light: var(--felt-color-white);
```

Translucent tokens are composed from a color and an opacity primitive:

```css
--felt-color-fill-interactive-subtle-hover-on-light:
  color-mix(
    in srgb,
    var(--felt-color-gray-30) calc(var(--felt-opacity-25) * 1%),
    transparent
  );
```

## Using tokens

```css
.card {
  border-radius: var(--felt-border-radius-md);
  border-width: var(--felt-border-width-thin);
  background: var(--felt-color-surface-primary);
  color: var(--felt-color-text-primary);
  padding: var(--felt-space-fixed-md);
}
```

Primitive tokens remain available as `--felt-*` custom properties. Unit tokens use
semantic names such as `--felt-space-fixed-md`, `--felt-font-size-body-md`, and
`--felt-icon-size-md`.

## Data notes

- **Composed `$value`.** The build resolves `com.figma.composedColor` rather than `$value`
  for composed colors. Extended collections previously materialized `$value` from the
  Light mode; the current export is consistent, so the drift check reports zero. Any
  future divergence still prints a warning.
- **Cubic bezier values** arrive as DTCG arrays and are emitted as `cubic-bezier(…)`.
- **`figma-only` tokens** are excluded from CSS.
- **`$root` tokens** such as `felt.border.width.interactive.focus` are emitted with the
  group path as their name (`--felt-border-width-interactive-focus`).

## Build pipeline

```text
pipeline/
├── config.ts                # YAML config loading and validation
├── tokens.ts                # parsing, reference resolution, drift warnings
├── formats.ts               # Style Dictionary format and name transform
└── css/
    ├── base.ts              # base layers from collection/source files
    ├── variants.ts          # mode and density emitters
    └── post-process.ts      # global.css and layer composition
```

`sd.config.js` orchestrates the build. Generated CSS should not be edited directly;
update the Figma export or `tokens.config.yaml` and rebuild.

## Import variables from figma and export as JSON

Set your Figma token and file key (the identifier in the Figma file URL), then run the exporter:

```sh
export FIGMA_TOKEN="your-figma-token"
export FIGMA_FILE_KEY="your-file-key"

npm run export -- --output "./tokens/figma"
```

`npm run export` compiles the TypeScript sources first, then runs `node bin/figma-variables-to-dtcg.js`. The compiled JavaScript is generated output and is not committed.

The exporter writes one file per local collection and mode:

```text
tokens/figma/<collection>/<mode>.tokens.json
```

The exporter sources live in `figma-api/`: `figma-to-dtcg.ts` fetches and converts variables, `write-exports.ts` stages and prunes the output files. Both are TypeScript and compile to JavaScript next to the source (`npm run compile`); the compiled files are not committed.

Remote library collections, the `Figma-only` collection, and variables with `figma-only` anywhere in their name are excluded.

### Options

| Option | Description |
| --- | --- |
| `--output DIR` | Required output directory. |
| `--mode MODE` | Export only modes matching this name or ID. Defaults to all modes. |
| `--file FILE_KEY` | Override `FIGMA_FILE_KEY`. |
| `--token TOKEN` | Override `FIGMA_TOKEN`. Prefer the environment variable to avoid exposing the token in process arguments. |
| `--token-type personal\|oauth` | Token type. Defaults to `personal`; also configurable with `FIGMA_TOKEN_TYPE`. |

Full exports update generated files and remove obsolete files tracked by `.figma-variables-export.json`. Exports using `--mode` leave other modes in place. Files not tracked by the manifest are not removed.

## JSON format

- Variable names separated by `/` become nested token groups. Tokens use `$type` and `$value`, with descriptions and Figma metadata where available. Group and token names are sorted alphabetically so repeated exports produce stable diffs.
- Aliases to other exported tokens in the same collection remain token references; other aliases resolve to values.
- Length-scoped numbers export as `dimension` values in pixels. Other numbers, including opacity, font weight, z-index, and proportional line height, remain unitless.
- `felt/duration/*` and `felt/motion/duration/*` values are treated as seconds and exported as `duration` values in milliseconds. Ensure the source values use seconds.
- `felt/easing/*` and `felt/motion/easing/*` values export as `cubicBezier` arrays. Other duration or easing names need an explicit mapping in the exporter.
- Composed colors resolve the selected mode and its overrides, matching Figma's displayed color.

Invalid or duplicate token paths, missing values, unresolved aliases, and circular references cause the export to fail rather than write incomplete tokens.

## Tests

```sh
npm test
```

Tests run against the compiled JavaScript, so `npm test` compiles the TypeScript sources first.
