import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Next conserva JSX para su compilador. Vitest necesita transformarlo al cargar componentes.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
