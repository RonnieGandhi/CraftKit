import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
export default tseslint.config(
  { ignores: ['**/dist/**', '**/types/**', '**/assets/**', '**/node_modules/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  { files: ['packages/*/src/**/*.ts'], languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
  { languageOptions: { globals: globals.node } },
  { files: ['**/*.js', '**/*.mjs', '**/*.test.ts', '**/test/**/*.ts', '**/tests/**/*.ts', 'vitest.config.ts', '**/tsdown.config.ts'], ...tseslint.configs.disableTypeChecked },
  { rules: { '@typescript-eslint/no-explicit-any': 'off', '@typescript-eslint/no-unsafe-assignment': 'off', '@typescript-eslint/no-unsafe-member-access': 'off', '@typescript-eslint/no-unsafe-argument': 'off' } },
  { files: ['**/*.test.ts', 'test/**/*.ts', 'tests/**/*.ts'], ...tseslint.configs.disableTypeChecked }
);
