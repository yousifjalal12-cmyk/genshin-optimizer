# GO Rotation — mobile app

The Genshin Optimizer frontend (with the Team DPS / Rotation tab and its gcsim engine)
packaged for phones in two ways:

## 1. Installable web app (PWA) — Android & iPhone

`apps/frontend` ships a web manifest and a service worker (`public/sw.js`), so the site can be
installed from the browser and works offline after the first visit (the 43 MB gcsim engine is cached).

- Android (Chrome): open the site → menu → **Install app**
- iPhone (Safari): open the site → Share → **Add to Home Screen**

## 2. Android APK (Capacitor)

`android/` is a Capacitor project that bundles `dist/apps/frontend` inside the app (fully offline).

Build it with GitHub Actions: **Actions → "Build GO Rotation app" → Run workflow**.
It also runs on every push to `master`. It builds the gcsim WebAssembly engine, the frontend,
the APK (artifact + a GitHub release with the `.apk`) and publishes the PWA to the `gh-pages`
branch (Settings → Pages → **Deploy from a branch** → `gh-pages` / `(root)`).

Local build (needs JDK 21 + Android SDK 37):

```sh
libs/gi/page-team/scripts-build-gcsim.sh
yarn run nx run frontend:build:production
cd apps/android-app && npm ci && npm run apk:debug
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

The site's home page links to the APK of the latest release (`GO-Rotation.apk`,
`NX_URL_ANDROID_APP` in the workflow). The card is hidden inside the app and in builds without that link.

The APK is signed with the debug key: on the phone allow "install unknown apps" for the
browser/file manager you open it with. A Play Store release would need a release keystore.
Every GitHub build has a new debug key, so Android refuses to install one over another: back up the
data, uninstall, then install the new version.
