import skybrush from '@skybrush/eslint-config';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig(
  skybrush.configs.recommended,

  {
    // These packages support React 18 as a peer dependency. Lint them against
    // React 18 to skip rules that only apply to React 19 (e.g., the rule
    // against forwardRef()).
    files: [
      'packages/app-theme-mui/**',
      'packages/electron-app-updater-integration/**',
      'packages/mui-components/**',
    ],
    settings: {
      'react-x': {
        version: '18.3.0',
      },
    },
  },

  globalIgnores([
    '.*',
    '**/build',
    '**/dist',
    'packages/app-theme-material-ui',
    'packages/mavlink',
  ])
);
