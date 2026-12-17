import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-non-null-assertion': 'off',
      eqeqeq: ['error', 'smart'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    // The simulation must give bit-identical results in every browser and on
    // the server (which replays throws), so it may only use exactly specified
    // maths: see packages/core/src/dmath.ts.
    files: ['packages/core/src/{sim,ballDynamics,contact,throw,lane,oil,topography,session,balls,namedPatterns,replay}.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...[
          'sin',
          'cos',
          'tan',
          'asin',
          'acos',
          'atan',
          'atan2',
          'sinh',
          'cosh',
          'tanh',
          'exp',
          'expm1',
          'log',
          'log1p',
          'log2',
          'log10',
          'pow',
          'hypot',
          'cbrt',
        ].map((property) => ({
          object: 'Math',
          property,
          message: 'Not bit-identical across browsers: use the d* functions in dmath.ts.',
        })),
      ],
      'no-restricted-syntax': ['error', { selector: "BinaryExpression[operator='**']", message: 'Use x * x or dpow() (dmath.ts).' }],
    },
  },
  {
    files: ['**/scripts/**', '**/test/**'],
    rules: { 'no-console': 'off' },
  },
);
