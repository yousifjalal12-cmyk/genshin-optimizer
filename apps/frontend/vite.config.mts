// viteStaticCopy contains some `require`, so we need to have our config as .mts instead of .ts.
// https://vitejs.dev/guide/troubleshooting.html#this-package-is-esm-only

import { resolve } from 'node:path'
import { nxViteTsPaths } from '@nx/vite/plugins/nx-tsconfig-paths.plugin'
/// <reference types="vitest" />
import react from '@vitejs/plugin-react'
import { defineConfig, normalizePath } from 'vite'
import { viteStaticCopy } from 'vite-plugin-static-copy'
import pkg from '../../package.json' with { type: 'json' }

export default defineConfig(() => ({
  base: '',
  root: __dirname,
  cacheDir: '../../node_modules/.vite/apps/frontend',

  server: {
    port: 4200,
    host: 'localhost',
  },

  preview: {
    port: 4300,
    host: 'localhost',
  },

  plugins: [
    react(),
    nxViteTsPaths(),
    // Nx executor for vite does not support `assets` prop for copying files.
    // So we need to do it with this plugin. This works for both `build` and `serve`.
    viteStaticCopy({
      targets: [
        {
          // only the shipped languages (see languageCodeList)
          src:
            normalizePath(
              resolve('../../libs/common/localization/assets/locales')
            ) + '/{en,ar}',
          dest: 'assets/locales',
        },
        {
          // only the shipped languages (see languageCodeList)
          src:
            normalizePath(
              resolve('../../libs/gi/localization/assets/locales')
            ) + '/{en,ar}',
          dest: 'assets/locales',
        },
        {
          // only the shipped languages (see languageCodeList)
          src:
            normalizePath(
              resolve('../../libs/gi/dm-localization/assets/locales')
            ) + '/{en,ar}',
          dest: 'assets/locales',
        },
        {
          // only the shipped languages (see languageCodeList)
          src:
            normalizePath(
              resolve('../../libs/gi/silly-wisher-names/assets/locales')
            ) + '/{en,ar}',
          dest: 'assets/locales',
        },
        {
          src: normalizePath(resolve('../../apps/frontend/assets/*')),
          dest: 'assets',
        },
        // gcsim engine for the team rotation tab (built by libs/gi/page-team/scripts-build-gcsim.sh)
        {
          src: normalizePath(resolve('../../libs/gi/page-team/assets/gcsim')),
          dest: 'assets',
        },
      ],
      // Force page to reload if we change any of the above files
      watch: {
        reloadPageOnChange: true,
      },
    }),
  ],

  define: {
    'process.env': process.env,
    __VERSION__: `"${pkg.version}"`,
  },

  // Uncomment this if you are using workers.
  worker: {
    // https://vitejs.dev/guide/migration#worker-plugins-is-now-a-function
    plugins: () => [nxViteTsPaths()],
  },

  build: {
    outDir: '../../dist/apps/frontend',
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true,
    },
  },

  test: {
    watch: false,
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../coverage/apps/frontend',
      provider: 'v8',
    },
  },
}))
