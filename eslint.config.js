/* eslint-env node */
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'plugins/**/*.js'],
  },
  {
    rules: {
      'react/display-name': 'off',
      // These React Compiler diagnostics were enabled by the SDK 57 lint
      // upgrade. The codebase is migrated file by file (list below). Setting
      // state in an effect draws twice: derive it, or see libs/utils/use-changed
      // and use-keyed-async; a real side effect says why in its disable comment.
      'react-hooks/immutability': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/purity': 'off',
    },
  },
  {
    // Migrated: keep these clean, and add a file here once it passes.
    files: [
      'app/_layout.tsx',
      'app/index.tsx',
      'app/anime/*.tsx',
      'app/(tabs)/bangumi.tsx',
      'app/(tabs)/(rate)/index.tsx',
      'components/FloatingTabBar.tsx',
      'components/anime/**/*.tsx',
      'components/brand/LaunchOverlay.tsx',
      'components/collection/AddToCollectionSheet.tsx',
      'components/rate/useRateData.ts',
      'hooks/useAnimeDetail.ts',
      'hooks/useBangumiData.ts',
      'libs/services/anilist-cast.ts',
      'libs/services/atlas-work-details.ts',
    ],
    rules: {
      'react-hooks/immutability': 'error',
      'react-hooks/refs': 'error',
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/purity': 'error',
    },
  },
  {
    // Machine enforcement of CLAUDE.md rules 2 & 4 (warn first; raise to error once clean).
    files: ['**/*.{ts,tsx}'],
    ignores: [
      'constants/**',
      'context/ThemeContext.tsx',
      'components/themed/**',
      '__tests__/**',
      'scripts/**',
    ],
    rules: {
      'no-restricted-syntax': [
        'warn',
        {
          selector: 'Literal[value=/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]',
          message:
            'Raw hex color — use useTheme() palette or DesignSystem tokens (CLAUDE.md rule 4).',
        },
        {
          selector: "Property[key.name='fontSize'] > Literal.value",
          message: 'Raw fontSize — use Typography tokens via ThemedText (CLAUDE.md rule 2).',
        },
      ],
    },
  },
]);
