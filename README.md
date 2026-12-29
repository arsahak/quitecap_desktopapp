# Quitecap

Quitecap is a desktop app for Mac and Windows that takes screenshots, records your screen, and records your voice. Videos can also include your webcam, your microphone, and the sound playing on your computer.

It is made for tutorials, online classes, product demos, meetings, and showing someone a problem on your screen. All recordings stay on your computer; nothing is uploaded.

## Releasing a new version

The app looks for newer versions on the website. On Windows it installs them by itself, on a Mac it leads to the download.

1. Raise `version` in `package.json`, then run `npm run dist:mac` and `npm run dist:win`.
2. Copy the installers and their `.blockmap` files from `release/` to the assets folder of the website's server.
3. Copy `latest.yml` and `latest-mac.yml` last. From then on the apps see the new version.
4. Raise `site.version` in `lib/site.ts` of the website, so that its download buttons lead to the new installers.
