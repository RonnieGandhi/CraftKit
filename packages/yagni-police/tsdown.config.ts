import { defineConfig } from 'tsdown';
export default defineConfig([{
  entry: ['src/index.ts', 'src/bin.ts'],
  format: 'esm', platform: 'node', target: 'node20', outDir: 'dist',
  clean: true, sourcemap: false, dts: false, fixedExtension: false,
  external: [/^node:/],
  noExternal: ['commander', /^@craftkit\//],
}, {
  entry: { index: 'types/index.d.ts' },
  format: 'esm', platform: 'node', target: 'node20', outDir: 'dist',
  clean: false, sourcemap: false, dts: { resolve: [/^@craftkit\//], dtsInput: true, emitDtsOnly: true }, fixedExtension: false,
  external: [/^node:/],
  noExternal: ['commander', /^@craftkit\//],
}]);
