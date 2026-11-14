import path from 'path';
import { defineConfig } from 'vitest/config';

// D3 (Code Review and Change Report, Phase 0, P0): "Unit tests and RLS tests -- new test suite."
// This project had no test tooling at all before this change -- every fix landed in this
// engagement (the DOA approval engine, the atomic counters, the capitalisation threshold guard,
// depreciation math) shipped on manual QA and a clean `tsc`/`vite build` alone. Vitest is the
// natural fit for a Vite project: zero extra config beyond this file, same TS/ESM pipeline Vite
// already uses, and `npm test` fits directly into the existing `typecheck`/`build` check
// described in this repo's engagement notes.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    passWithNoTests: false,
  },
});