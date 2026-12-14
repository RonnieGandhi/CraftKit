import { defineConfig } from 'tsdown';
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  sourcemap: false,
  shims: true,
  dts: false,
  fixedExtension: false,
  external: [/^node:/],
  noExternal: ['commander'],
});
