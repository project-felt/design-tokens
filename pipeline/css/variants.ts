import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  Density,
  Mode,
  ResolvedCollection,
  ResolvedConfig,
  SourceFile,
} from '../config.js';
import { header } from '../formats.js';
import {
  collectionKey,
  comparePaths,
  cssName,
  cssValue,
  findToken,
  isFigmaOnly,
  tokenKey,
  tokenReferences,
  tokenSignature,
  toPath,
  type CollectionMode,
  type Token,
  type TokenIndex,
} from '../tokens.js';

const isOverride = (token: Token): boolean =>
  token.token.$extensions?.['com.figma.isOverride'] === true;

/**
 * Writes a public CSS file. Mode and density files contain only their own
 * layer; `global.css` must be loaded first to establish the cascade order.
 * @param path - Path relative to `dist/css/`.
 * @param body - Layer block.
 */
function writeVariant(path: string, body: string): void {
  const destination = `./dist/css/${path}`;
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, `${header}\n\n${body}\n`);
}

/**
 * Resolves a mode token to a primitive reference, falling back to the base
 * collection for source modes where the token is not overridden.
 * @param collection - Mode collection.
 * @param sourceMode - Figma mode within the collection.
 * @param path - Logical token path.
 * @param index - Token index.
 * @returns CSS value.
 */
function modeValue(
  collection: ResolvedCollection,
  sourceMode: SourceFile,
  path: string[],
  index: TokenIndex,
): string {
  const token = findToken(index, collection.name, sourceMode.name, path);
  if (token && isOverride(token)) return cssValue(token, index);

  const parent = sourceMode.parent ?? collection.sources[0]?.parent;
  if (!parent) {
    throw new Error(`Mode collection "${collection.name}" has no parent collection`);
  }
  const base = findToken(index, parent, sourceMode.name, path);
  if (!base) {
    throw new Error(
      `Cannot resolve ${parent}/${sourceMode.name} ${tokenKey(path)} for mode ${collection.name}`,
    );
  }
  return cssValue(base, index);
}

/**
 * Resolves the density name for a mode unit.
 * @param densityByMode - Map of source mode name to density name.
 * @param mode - Mode being built.
 * @param sourceMode - Figma mode within the unit collection.
 * @returns The density selector value.
 */
function densityNameFor(
  densityByMode: Map<string, string>,
  mode: Mode,
  sourceMode: SourceFile,
): string {
  const name = densityByMode.get(sourceMode.name);
  if (!name) {
    throw new Error(
      `Mode "${mode.name}" unit mode "${sourceMode.name}" has no matching density in tokens.config.yaml`,
    );
  }
  return name;
}

/**
 * Builds one mode file from the union of overridden tokens in its source modes.
 * Unit overrides are emitted per source mode; non-default source modes use a
 * compound selector such as
 * `[data-felt-mode="high-contrast"][data-felt-density="compact"]`.
 * @param mode - Mode configuration.
 * @param index - Token index.
 * @param densityByMode - Map of source mode name to density name.
 * @returns Number of distinct token paths emitted.
 */
function buildMode(
  mode: Mode,
  index: TokenIndex,
  densityByMode: Map<string, string>,
): number {
  const selector = `[data-felt-mode="${mode.name}"]`;
  type Entry = { value: string; path: string[] };
  const blocks = new Map<string, Map<string, Entry>>();

  const add = (
    blockSelector: string,
    name: string,
    value: string,
    path: string[],
  ): void => {
    let declarations = blocks.get(blockSelector);
    if (!declarations) {
      declarations = new Map();
      blocks.set(blockSelector, declarations);
    }
    const existing = declarations.get(name);
    if (existing && existing.value !== value) {
      throw new Error(`Mode "${mode.name}" defines --${name} twice`);
    }
    declarations.set(name, { value, path });
  };

  const overrides = new Map<string, Set<string>>();
  for (const collection of mode.collections) {
    for (const sourceMode of collection.sources) {
      const keys = new Set<string>();
      for (const token of index.collections.get(
        collectionKey(collection.name, sourceMode.name),
      )?.tokens ?? []) {
        if (isFigmaOnly(token.path)) continue;
        if (isOverride(token)) keys.add(token.key);
      }
      overrides.set(collectionKey(collection.name, sourceMode.name), keys);
    }
  }

  const overrideKeys = (
    collection: ResolvedCollection,
    sourceMode: SourceFile,
  ): Set<string> =>
    overrides.get(collectionKey(collection.name, sourceMode.name)) ?? new Set<string>();

  const paths = new Set<string>();

  for (const collection of mode.collections) {
    if (collection.role === 'color') {
      const light = collection.sources.find(
        (sourceMode) => sourceMode.name.toLowerCase() === 'light',
      );
      const dark = collection.sources.find(
        (sourceMode) => sourceMode.name.toLowerCase() === 'dark',
      );
      if (!light || !dark) {
        throw new Error(`Mode color collection "${collection.name}" needs Light and Dark modes`);
      }
      const keys = new Set([
        ...overrideKeys(collection, light),
        ...overrideKeys(collection, dark),
      ]);
      for (const key of keys) {
        paths.add(key);
        const path = key.split('.');
        const scoped = findToken(index, collection.name, light.name, path);
        const darkScoped = findToken(index, collection.name, dark.name, path);
        if (!scoped && !darkScoped) continue;

        const name = cssName(path);
        const onLight = `${name}-on-light`;
        const onDark = `${name}-on-dark`;
        add(selector, onLight, modeValue(collection, light, path, index), path);
        add(selector, onDark, modeValue(collection, dark, path, index), path);
        add(selector, name, `light-dark(var(--${onLight}), var(--${onDark}))`, path);
      }
    } else if (collection.role === 'unit') {
      const defaultMode =
        collection.sources.find((sourceMode) => sourceMode.name.toLowerCase() === 'default') ??
        collection.sources[0];
      if (!defaultMode) {
        throw new Error(`Mode unit collection "${collection.name}" has no modes`);
      }

      for (const sourceMode of collection.sources) {
        const blockSelector =
          sourceMode === defaultMode
            ? selector
            : `${selector}[data-felt-density="${densityNameFor(
                densityByMode,
                mode,
                sourceMode,
              )}"]`;
        for (const key of overrideKeys(collection, sourceMode)) {
          paths.add(key);
          const path = key.split('.');
          if (!findToken(index, collection.name, sourceMode.name, path)) continue;
          add(
            blockSelector,
            cssName(path),
            modeValue(collection, sourceMode, path, index),
            path,
          );
        }
      }
    }
  }

  const rules = [...blocks].map(([blockSelector, declarations]) => {
    const lines = [...declarations]
      .sort(([, left], [, right]) => comparePaths(left.path, right.path))
      .map(([name, { value }]) => `    --${name}: ${value};`);
    return `  ${blockSelector} {\n${lines.join('\n')}\n  }`;
  });
  const body = `@layer mode.${mode.name} {\n${rules.join('\n\n')}\n}`;
  writeVariant(`modes/${mode.name}.css`, body);
  return paths.size;
}

/**
 * Returns the token keys whose value differs between a density and the base
 * density.
 * @param mode - Density collection mode.
 * @param base - Base density collection mode.
 * @returns Changed token keys.
 */
function densityOverrides(mode: CollectionMode, base: CollectionMode): Set<string> {
  const overrides = new Set<string>();
  for (const token of mode.tokens) {
    if (isFigmaOnly(token.path)) continue;
    const baseToken = base.byPath.get(token.key);
    if (baseToken && tokenSignature(baseToken) === tokenSignature(token)) continue;
    overrides.add(token.key);
  }
  return overrides;
}

/**
 * Expands density overrides with every token that transitively aliases one.
 * A token such as `space.interactive.horizontal.action` keeps the same
 * reference in every density, so it never appears as a direct override, yet it
 * still resolves to a density-sensitive value. Each density file emits the
 * complete closure so it never relies on the base tokens being redefined.
 * @param seed - Directly overridden token keys.
 * @param sources - Collections to search for referencing tokens.
 * @returns Complete density-sensitive token key set.
 */
function expandDensityClosure(
  seed: Set<string>,
  sources: CollectionMode[],
): Set<string> {
  const tokens = new Map<string, Token>();
  for (const source of sources) {
    for (const token of source.tokens) {
      if (!tokens.has(token.key)) tokens.set(token.key, token);
    }
  }

  const closure = new Set(seed);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [key, token] of tokens) {
      if (closure.has(key) || isFigmaOnly(token.path)) continue;
      const references = tokenReferences(token);
      if (references.some((reference) => closure.has(tokenKey(toPath(reference))))) {
        closure.add(key);
        changed = true;
      }
    }
  }
  return closure;
}

/**
 * Builds one density file from the complete density-sensitive set. Values are
 * emitted under their exported `--felt-density-*` names, so a scoped density
 * resolves entirely through its own tokens.
 * @param density - Density configuration.
 * @param base - Base density collection mode.
 * @param mode - Density collection mode.
 * @param closure - Density-sensitive token keys shared by every density.
 * @param index - Token index.
 * @returns Number of emitted token paths.
 */
function buildDensity(
  density: Density,
  base: CollectionMode,
  mode: CollectionMode,
  closure: Set<string>,
  index: TokenIndex,
): number {
  const orderedTokens = (keys: Set<string>): Token[] => {
    const result: Token[] = [];
    const seen = new Set<string>();
    const push = (token: Token): void => {
      if (!keys.has(token.key) || isFigmaOnly(token.path) || seen.has(token.key)) return;
      seen.add(token.key);
      result.push(token);
    };
    for (const token of mode.tokens) push(token);
    for (const token of base.tokens) push(token);
    return result;
  };

  const declarations = orderedTokens(closure)
    .sort((left, right) => comparePaths(left.path, right.path))
    .map((token) => `    --${cssName(token.path)}: ${cssValue(token, index)};`);

  const selector = `[data-felt-density="${density.name}"]`;
  writeVariant(
    `density/${density.name}.css`,
    `@layer density {\n  ${selector} {\n${declarations.join('\n')}\n  }\n}`,
  );
  return declarations.length;
}

/**
 * Emits all mode and density files.
 * @param config - Resolved build configuration.
 * @param index - Token index.
 * @returns Emitted path counts for logging.
 */
export function emitVariants(
  config: ResolvedConfig,
  index: TokenIndex,
): { modes: Record<string, number>; densities: Record<string, number> } {
  const densityByMode = new Map(
    config.densities.map((density) => [density.source.name, density.name]),
  );

  const modes: Record<string, number> = {};
  for (const mode of config.modes) {
    modes[mode.name] = buildMode(mode, index, densityByMode);
  }

  const baseModeFor = (collection: string): string => {
    const source = config.base.find((entry) => entry.name === collection);
    if (!source) throw new Error(`Density source "${collection}" is not a base collection`);
    const baseMode = source.sources[0]?.name;
    if (!baseMode) throw new Error(`Density source "${collection}" has no base mode`);
    return baseMode;
  };

  const collectionMode = (collection: string, mode: string): CollectionMode => {
    const entry = index.collections.get(collectionKey(collection, mode));
    if (!entry) throw new Error(`Missing tokens for ${collection}/${mode}`);
    return entry;
  };

  // Every density file shares the union of what either density overrides, plus
  // everything that aliases those tokens, so the key set is stable across
  // density values.
  const clusters = new Map<string, Density[]>();
  for (const density of config.densities) {
    const entries = clusters.get(density.collection) ?? [];
    entries.push(density);
    clusters.set(density.collection, entries);
  }

  const closures = new Map<string, Set<string>>();
  for (const [collection, entries] of clusters) {
    const base = collectionMode(collection, baseModeFor(collection));
    const sources: CollectionMode[] = [base];
    const seed = new Set<string>();
    for (const density of entries) {
      const mode = collectionMode(collection, density.source.name);
      sources.push(mode);
      for (const key of densityOverrides(mode, base)) seed.add(key);
    }
    closures.set(collection, expandDensityClosure(seed, sources));
  }

  const densities: Record<string, number> = {};
  for (const density of config.densities) {
    const base = collectionMode(density.collection, baseModeFor(density.collection));
    const mode = collectionMode(density.collection, density.source.name);
    const closure = closures.get(density.collection);
    if (!closure) throw new Error(`Missing density closure for "${density.collection}"`);
    densities[density.name] = buildDensity(density, base, mode, closure, index);
  }

  return { modes, densities };
}
