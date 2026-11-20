import { defineConfig } from 'vite';
import { doppelDevApi } from './dev/api-plugin.mjs';
import { recordPackages } from './extension/notices.mjs';

export default defineConfig({
  base: './',
  // doppelDevApi only adds dev-server middleware (/api/state, /api/run) for the local dev
  // console (dev/console.html) — it does nothing at build time and ships nothing to dist/.
  // recordPackages lists the npm packages that end up in the bundle, so the extension can
  // ship their notices (extension/notices.mjs). It adds one small JSON file to dist/.
  plugins: [doppelDevApi(process.cwd()), recordPackages('third-party.json')],
  test: {
    include: ['test/**/*.test.ts'],
    // Auto lays a diagram out up to 20 ways and measures each (1-2 s for a dense one), and
    // tests run side by side: the 5 s default failed whole-diagram tests under load only.
    testTimeout: 20_000,
  },
});
