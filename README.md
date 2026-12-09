# NOVA for webOS

An unofficial LG webOS TV app for [NOVA (novahd.cc)](https://novahd.cc/): browse, search and play
movies and series with the TV remote. It runs on **webOS 4.4 and newer** (Chromium 53 engine and up)
and installs from **Homebrew Channel** on rooted TVs.

| Home | Series | Player |
| --- | --- | --- |
| ![Home in Chromium 53](docs/novahd-webos-home-chromium53.png) | ![Series page](docs/novahd-webos-series.png) | ![Player](docs/novahd-webos-player.png) |

Screenshots come from the test suite (mock API data with generated posters); the home screen is rendered by Chromium 53.

## Install with Homebrew Channel

1. On the TV, open **Homebrew Channel**, then **Settings**.
2. Under **Add repository**, enter:

   ```
   https://github.com/gminor9/novahd-webos/releases/latest/download/apps.json
   ```

   This works as soon as a release exists and needs no repository settings. Once GitHub Pages is
   enabled (see [Releasing](#releasing)), this shorter URL serves the same index:

   ```
   https://gminor9.github.io/novahd-webos/apps.json
   ```

3. Go back to the package list, open **NOVA** and choose **Install**. Updates show up in Homebrew
   Channel whenever a new version is released.

## Manual install (fallback)

Download `io.github.gminor9.novahd_<version>_all.ipk` from the
[latest release](https://github.com/gminor9/novahd-webos/releases/latest), then either:

- **webOS CLI** (`npm install -g @webos-tools/cli`), with Developer Mode or a rooted TV registered
  through `ares-setup-device`:

  ```sh
  ares-install --device tv io.github.gminor9.novahd_1.0.0_all.ipk
  ares-launch --device tv io.github.gminor9.novahd
  ```

- **Rooted TV over SSH**: copy the file to `/tmp` and run

  ```sh
  luna-send-pub -i 'luna://com.webos.appInstallService/dev/install' \
    '{"id":"io.github.gminor9.novahd","ipkUrl":"/tmp/io.github.gminor9.novahd_1.0.0_all.ipk","subscribe":true}'
  ```

## Remote control

| Key | Action |
| --- | --- |
| Arrows / OK | Move focus / select |
| BACK | Close menu, go back; press twice on Home to exit |
| Play, Pause, Play/Pause | Playback control |
| Left / Right in the player | Seek 10 s (when the controls are hidden or the seek bar is focused) |
| Fast-forward / Rewind | Seek 30 s |
| Stop | Leave the player |
| Channel Up | Next episode |
| Red / Green / Blue | Home / Search / Settings |
| Yellow | Diagnostics overlay (press again or BACK to close) |

The Magic Remote pointer works everywhere too. If the remote is in pointer mode (cursor visible or
recently used), OK opens whatever has the focus ring, not what's under the cursor.

## Audio language and servers

NOVA returns every dub of a title at once. On many titles the Hindi, Tamil and other regional
dubs come first in that list. The app chooses audio the way the website does:

- It plays English (or the original-language track) by default. Dubbed servers are sorted last.
- If a server fails, the next server in the **same language** is tried before any other language.
- If a stream carries several audio tracks and marks a dub as the default, the English track is
  selected instead.
- If the site lists English only as an "on request" dub, it is requested automatically.

In the player, press DOWN to show the controls:

- **Audio** lists the languages available: the tracks in the current stream, other servers
  grouped by language, and dubs available on request.
- **Servers** lists every server with its quality, format and language. Dubs are labelled
  "Hindi dub", "Tamil dub" and so on. Servers that already failed are marked.

To change the default language, open **Settings > Preferred audio** (English, Original, Spanish,
French, Hindi).

## Troubleshooting

Press **Yellow** (or **Settings > Diagnostics**) to open the diagnostics overlay. It lists the app
version, the TV's browser engine, the focused item, the last key code received, and the latest
errors, API calls (with HTTP status and the start of any error response) and OK presses. The overlay
doesn't block the remote, so you can leave it open and press OK on a title to see what happens.
Errors also appear as on-screen messages; nothing fails silently.

## How it works

novahd.cc is a single-page app behind Cloudflare. The site itself can't be used on webOS 4.4: it
ships only `<script type="module">` bundles, which need Chrome 61+, and it isn't built for a
D-pad. It also sends `X-Frame-Options: DENY`, so it can't be framed, and its API is same-origin
behind Cloudflare, so an app can't call it from its own origin either.

The app therefore runs **on the site's origin with its own TV interface**:

1. The launcher (`index.html`) navigates to `https://novahd.cc/`.
2. A webOS user script (`webOSUserScripts/userScript.js`, injected by the web app manager)
   stops the site's own scripts, ad and pop-under scripts from loading. Cloudflare's challenge
   scripts are still allowed. It then replaces the page with a TV interface written in ES5.
3. That interface talks to the site's same-origin JSON API (`/api/trending`, `/api/movies`,
   `/api/shows/:id`, `/api/search`, `/api/sources`, ...), so it passes the site's Cloudflare
   session and `nova_vid` visitor id.
4. Playback uses a bundled **hls.js 1.5** (ES5 build). NOVA's HLS segments are MPEG-TS wrapped
   in a fake PNG header, so a custom fragment loader strips the wrapper before hls.js demuxes it.
   This is also why the TV's native HLS player can't play these streams. Servers are ordered
   like the site orders them, with the preferred audio language first (see
   [Audio language and servers](#audio-language-and-servers)). Within a language, progressive MP4
   comes before HLS, because it needs less memory on webOS 4.x. A server that errors or stalls
   fails over to the next one in the same language.

Watch progress, the last episode watched and "Continue watching" are stored locally on the TV.

## webOS 4.4 (Chromium 53) notes

- All shipped JavaScript is ES5. `npm run check` parses it with acorn in ES5 mode and rejects
  newer browser APIs. The CSS avoids features Chromium 53 doesn't have: flex `gap`, grid,
  `aspect-ratio`, `inset`, `position: sticky` and custom properties.
- The test suite runs the real UI in **Chromium 53.0.2785** (`test/e2e-chromium53.js`).
  Navigation, BACK, progressive playback, subtitles, search and exit all pass there. So do the
  PNG-segment unwrapping and hls.js's MPEG-TS demuxing.
- **Codecs:** H.264/AAC through Media Source Extensions works on webOS 4.4, which covers NOVA's
  HLS and MP4 streams. HEVC, AV1 and VP9 streams through MSE are generally not supported on
  4.4. Servers that declare such a codec are tried last. If one is played anyway, it fails over
  to the next server.
- **HLS** always goes through hls.js, because the PNG-wrapped segments can't be played by the
  native player on any webOS version.
- **Cloudflare/Turnstile:** if the site shows a "verify you are human" page, use the Magic Remote
  pointer to tick the box; the TV UI loads once it passes. Turnstile's support for Chromium 53
  isn't guaranteed. If the challenge never passes on a 4.4 TV, the site can't be used there.
- **Low memory mode** (Settings, on by default) keeps the app light on 4.x TVs. It uses:
  - small TMDB image sizes (`w185` posters, `w300` wide art, a `w780` hero, no backdrop on title pages);
  - posters that load only near the screen and are released when far away or on a hidden screen;
  - paged Movies/Series/Search grids instead of endless lists, and rows of at most 12 cards;
  - title pages that drop their DOM while the player covers them;
  - a short hls.js buffer (about 12 s ahead, 10 s behind, at most 20 MB);
  - no transitions, focus scaling or blurred shadows.

  In Chromium 53, a long session ends with about 94% fewer decoded image pixels, half the DOM
  nodes and about 30% less renderer memory than v1.0.0 (`test/measure-memory-c53.js`).
- 4K, HDR and Dolby Vision aren't available, since streams are played through MSE in the browser
  engine.

## Limitations

- Unofficial and unaffiliated with NOVA. It relies on the site's undocumented API, so site
  changes can break it until the app is updated.
- The site can block or rate-limit at any time. Its own limits are passed through as messages:
  sign-in/paywall (HTTP 402), stream limits and source timeouts (HTTP 429).
- No DRM is involved (none was observed on the site). If the site adds DRM, playback will stop
  working.
- The site's ads and pop-unders don't load, because the app doesn't run the site's scripts.
- English interface only. Tested in desktop Chrome and Chromium 53 against a local mock of the
  API, not yet on a physical TV.

## Development

```sh
npm ci
npm run build        # dist/ (app + user script)
npm run check        # Chromium 53 / ES5 compatibility checks
node test/e2e.js     # end-to-end test in Chrome against test/mock-server.js (needs ffmpeg)
CHROMIUM53=/path/to/chrome-linux/chrome node test/e2e-chromium53.js   # same, in Chromium 53
CHROMIUM53=/path/to/chrome node test/measure-memory-c53.js           # memory profile of a long session
node scripts/package.js   # out/io.github.gminor9.novahd_<version>_all.ipk
node scripts/gen-repo.js  # out/repo/ (Homebrew Channel index)
```

`test/e2e.js` accepts `--shots <dir>` and `--video <dir>`. The mock server serves the real
catalogue titles with generated posters and test streams, including PNG-wrapped HLS.

### Releasing

`.github/workflows/build.yml` builds, checks, tests and packages on every push and pull request.
On `main`, if `v<version>` from `package.json` isn't released yet, it creates the GitHub release
(`.ipk`, manifest and `apps.json`). It then deploys the Homebrew Channel index to GitHub Pages.
To ship an update, bump `version` in `package.json` and merge.

The release, and with it the `releases/latest/download/apps.json` mirror, never depends on GitHub
Pages. The Pages copy is optional:

- **Simplest:** in **Settings > Pages > Build and deployment**, set **Source** to **GitHub Actions**,
  then re-run the workflow on `main`.
- **Hands-off:** add a repository secret `PAGES_TOKEN` containing a fine-grained personal access token
  for this repository with **Pages: Read and write** and **Administration: Read and write**. The
  workflow then enables Pages itself. The built-in `GITHUB_TOKEN` is not allowed to turn Pages on.
