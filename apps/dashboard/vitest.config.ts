import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * No @vitejs/plugin-react here: its only job would be Fast Refresh, which no
 * test uses, and it pins a different major of vite than vitest carries — the
 * kind of conflict that turns one added test into a dependency negotiation.
 * esbuild does the JSX transform on its own.
 */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  // tsconfig sets jsx: 'preserve' for Next's own pipeline, so esbuild needs
  // telling that these files use the automatic runtime.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.tsx', 'test/**/*.test.ts', 'components/**/__tests__/*.test.tsx'],
    globals: true,
    setupFiles: ['./test/setup.ts'],
  },
});
