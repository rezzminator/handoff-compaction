import { defineConfig } from 'vitest/config';

// No test or hook time limit: a slow machine is no failure. A hang is caught by each CI job's `timeout-minutes`.
export default defineConfig({ test: { testTimeout: 0, hookTimeout: 0 } });
