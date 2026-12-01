import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node24',
  clean: true,
  // Bundle everything (incl. shared TS source) so the runtime image needs no node_modules.
  noExternal: [/.*/],
  // CJS deps (fastify) call require() on node builtins; give the ESM bundle one.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
