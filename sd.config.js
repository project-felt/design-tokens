import { rmSync } from 'node:fs';
import { loadConfig } from './pipeline/config.js';
import { buildIndex } from './pipeline/tokens.js';
import { buildLayer } from './pipeline/css/base.js';
import { postProcess } from './pipeline/css/post-process.js';
import { emitVariants } from './pipeline/css/variants.js';

rmSync('./dist/css', { recursive: true, force: true });

const config = loadConfig();
const index = buildIndex(config);
const layers = [];

for (const collection of config.base) {
  // Density collections feed the density variants only; their Default values
  // would just repeat the semantic defaults in global.css.
  if (collection.role === 'density') continue;

  if (collection.role === 'primitive') {
    const mode = collection.sources[0];
    const destination = '.layers/primitive.css';
    await buildLayer(index, {
      collection: collection.name,
      mode: mode.name,
      file: mode.file,
      destination,
      layerName: 'primitive',
      groupBy: 1,
    });
    layers.push(destination);
    continue;
  }

  if (collection.role === 'motion' || collection.role === 'unit') {
    const mode = collection.sources[0];
    // One fragment per collection: several base collections can share a role,
    // and a fixed destination would let the last one overwrite the others.
    const destination = `.layers/${collection.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.css`;
    await buildLayer(index, {
      collection: collection.name,
      mode: mode.name,
      file: mode.file,
      destination,
      layerName: collection.role === 'unit' ? 'semantic' : `semantic.${collection.role}`,
      groupBy: collection.role === 'unit' ? 2 : undefined,
    });
    layers.push(destination);
    continue;
  }

  if (collection.role === 'color') {
    for (const mode of collection.sources) {
      const scheme = mode.name.toLowerCase();
      if (scheme !== 'light' && scheme !== 'dark') {
        throw new Error(`Color collection "${collection.name}" has unexpected mode "${mode.name}"`);
      }
      await buildLayer(index, {
        collection: collection.name,
        mode: mode.name,
        file: mode.file,
        destination: `.scheme/${scheme}.css`,
        layerName: `semantic.${scheme}`,
        nameSuffix: `-on-${scheme}`,
      });
    }
  }
}

postProcess(layers);

const emitted = emitVariants(config, index);

for (const warning of index.warnings) console.warn(`warning: ${warning}`);

console.log(`composed-color drift warnings: ${index.warnings.length}`);
for (const [name, count] of Object.entries(emitted.modes)) {
  console.log(`mode ${name}: ${count} tokens`);
}
for (const [name, count] of Object.entries(emitted.densities)) {
  console.log(`density ${name}: ${count} tokens`);
}
