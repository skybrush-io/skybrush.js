import skybrush from '@skybrush/eslint-config';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig(
  skybrush.configs.recommended,

  globalIgnores([
    '.*',
    '**/build',
    '**/dist',
    'packages/app-theme-material-ui',
    'packages/mavlink',
  ])
);
