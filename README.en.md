<div align="center">

<img src="assets/hero.svg" alt="dsh-video-preview — once the model finishes a screen recording or voiceover, a player appears right under its reply" width="760" />

<p>
  <a href="https://github.com/OrderG-X/dsh-video-preview/releases"><img src="https://img.shields.io/github/v/release/OrderG-X/dsh-video-preview?label=release&color=4D6BFE" alt="release" /></a>
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT" />
  <a href="https://github.com/awesome-dsh-plugin/awesome-dsh-plugin"><img src="https://img.shields.io/badge/DSH-plugin-4D6BFE" alt="DSH plugin" /></a>
</p>

<p>
  <a href="README.md">简体中文</a> ·
  <a href="README.en.md"><b>English</b></a>
</p>

</div>

![hero](assets/hero.png)

Play local video and audio right in the DSH (DeepSeek Harness) chat. When the model records the screen, transcodes a file or generates a voiceover, a player appears right under its reply at the end of the turn, in the same spot as in the Claude desktop app and Codex. Nothing to click, and the model doesn't have to call a special tool. You can also just say "Play ~/Movies/a.mp4".

A subtitle file sitting next to the video (`.vtt` / `.srt`) is attached automatically, so you don't have to add it by hand. And when DSH can't decode the file (MKV / HEVC / AVI), or the file is big and you'd rather not scrub in a web page, one click hands it to your system player.

The model can "look" too: `look_video` accepts a finished video — it grabs a few frames across the timeline and tiles them into one image for the model, and also checks for black frames, frozen stretches, silence and whether phones can play it. After making a video, the model can check its own work, and when you say "that's not right" it can see which part you mean.

> **In one line:** a DeepSeek Harness (DSH) plugin that plays local video and audio right in the chat. Files the model makes by recording the screen, transcoding or generating voiceovers get a player under its reply automatically; a subtitle file next to the video is attached on its own; codecs DSH can't decode open in your system player with one click; with `look_video` the model accepts a finished video itself.
>
> **Use it for:** after "Record my screen", "Convert this video to mp4" or "Generate a voiceover", when you want to watch or listen right in the chat.
>
> **Install:** on the DSH Plugins page, click Add plugin and enter `@orderg-x/dsh-video-preview` (an npm package; if npm can't be reached it switches to a mirror in China automatically), then restart DSH.

![demo](assets/demo.gif)

## Install

On the DSH Plugins page, click Add plugin and enter the package name:

```
@orderg-x/dsh-video-preview
```

This is an npm package. When you install by package name and DSH can't reach the official npm registry, it switches to a mirror in China (npmmirror) automatically, without going through GitHub. You can also enter the release package URL `https://github.com/OrderG-X/dsh-video-preview/releases/latest/download/dsh-video-preview.tgz`, but then GitHub must be reachable.

**Restart DSH** after installing (the client code is bundled when DSH starts, so the player won't show up until you restart). The plugin appears as "Video Player" on the DSH Plugins page.

**Compatibility:** keeps the existing DSH 0.1 / 0.2 / 0.3 installation ranges and admits the 0.4 series (including previews but excluding 0.5). Without the host's `documentPreviews` service, inline and fallback players remain available without taking over the sidebar.

**Updating:** on DSH 0.2.2 or later, open it on the Plugins page and click "Update to …". On older DSH, uninstall it and add it again as above. A new version can be installed about a day after release, because the pnpm that DSH uses skips brand-new versions by default. To get it right away, uninstall it and add the release tarball instead (a tarball install can't use Update later).

> **Upgrading from 0.3.x:** since 0.4.0 the package is named `@orderg-x/dsh-video-preview` (`dsh-video-preview` on npm is someone else's package). After installing the new version, remove the old "dsh-video-preview" on the Plugins page and restart DSH. While the old version is still installed, the new one won't start and the old one keeps working as usual; video links in earlier conversations still play.

For development you can link a local directory: enter this repo's absolute path in Add plugin. It installs as `link:`, and code changes also need a restart.

## What it solves

DSH's message renderer only has text / image / file / table blocks, **no video**, and tool call blocks are collapsed by default. This plugin adds inline playback using only the official plugin API (zero `@deepseek-ai/*` dependencies, the same mechanism as the official `present` tool).

After one `play_video` call, the user sees:

1. **A player under the reply** (the main spot) — unified custom cards with a responsive 2-column grid for multiple videos:
   - **Video cards:** sized to the video's true aspect ratio (~236px tall for landscape, up to 320px for portrait) with a persistent info bar underneath (file name, format badge, duration, size, CC badge). Hover for 250ms to preview muted; click for custom frosted-glass controls (buffered scrubber with hover timestamp, `0.5×–2×` speed, volume slider, CC toggle, PiP, fullscreen, full keyboard shortcuts). Top bar switches smoothly between **enlarge**, **theater lightbox**, **sidebar**, **floating window**, **open externally**, and download.
   - **Audio cards:** round play button + on-demand 64-bar real waveform scrubber (for files ≤15 MB and ≤8 min, falling back cleanly to a sleek track) + ±10s skip, `1×–2×` speed, volume, loop, sidebar / floating window, open externally, and download.
   - More than 4 are folded into "N more media files"; only one plays sound across the whole app at a time.
   - Colors, corner radius and fonts use DSH's own `--dsw-*` design tokens in both inline cards and sidebar/floating panes, following light/dark themes seamlessly.
2. **Sidebar & floating window:** open any video or audio full-size in DSH's right sidebar or a draggable floating panel (docked themed video controls and a centered waveform audio stage; DSH itself marks mp4/mp3 as not previewable).
3. **A small player inside the tool block** (fallback): visible once you expand the tool call block

Media files the model hands over with its built-in `present` tool get a player automatically too.

## Subtitles attached automatically

A subtitle file sitting next to the video is attached on its own, with no manual step and no tool call:

- **Which ones:** next to `a.mp4` it looks for `a.vtt` / `a.srt`; language suffixes work too (`a.zh.vtt`, `a.zh-CN.srt`, `a.en.vtt`), and `.vtt` wins
- **How it's attached:** the player simply gets a default subtitle track, and a very light "CC" badge shows in the corner of the card; with no subtitle nothing is shown and nothing is logged
- **No need to convert `.srt`:** the server rewrites the timings into WebVTT as it reads the file, so you don't convert anything yourself
- **Too big is skipped:** a subtitle file over 5 MB isn't attached (that's not a subtitle, it's something else)

## Open in the system player

DSH's player runs on Chromium, so it can't decode MKV / HEVC / AVI, and for some large files you'd rather not scrub a progress bar in a web page. One click hands the file to your computer's default player:

- **On the error card** (playback failed / format not supported): a clean unsupported notice with a prominent "Open in system player" button
- **On a working player:** an "Open externally" button in the video top bar, audio controls, and sidebar bottom bar, so you can switch over any time
- **It says why when it fails:** if the file can't be opened, the reason appears next to the button instead of failing silently

## Automatic players (no tool call needed)

Video / audio the model generates during the turn (screen recordings, ffmpeg / avconvert transcodes, `say` voiceovers…) gets a player attached automatically when the turn wraps up:

- **How it finds them:** it digs media file paths out of this turn's command arguments, command output and reply text (paths with spaces, Chinese characters, `~`, relative paths and shell escapes all work)
- **Which ones:** only files newly written during this turn (files just downloaded or extracted count too); files that were already there are skipped. Files the reply text mentions come first, and files from commands are used only when the reply mentions none, so intermediate files don't flood the chat; at most 8 per turn
- **No duplicates:** files already played with `play_video` / `present` aren't attached again
- **Stopped midway:** if there's no time to attach them at wrap-up, they're added after the turn ends (visible when you reopen the conversation)

## Usage

Just say "Play /Users/me/Movies/a.mp4" in the chat, and the model calls `play_video`. Parameters:

| Parameter | Required | Description |
| --- | --- | --- |
| `path` | Yes | Local file path (`~` works; relative paths are resolved against the conversation's working directory) |
| `title` | No | Player title, defaults to the file name |
| `autoplay` | No | Start playing automatically (browsers usually block this) |
| `loop` | No | Loop playback |

## The model accepts a finished video (look_video)

The model can't read a video file directly, so `look_video` watches it for the model — it checks its own work after making a video:

- **Contact sheet:** grabs 4–12 frames spread evenly across the duration and tiles them into one image for the model, each tile labeled with its time. It can also look at just one stretch (`from` / `to`), or get full-size frames at specific moments (`at`, up to 6)
- **Silence check:** almost silent throughout, silence at the start / end / middle, too quiet, clipping, sound on only one channel
- **Black / frozen frames:** black frames (a black first frame makes the cover black), a picture that never moves, a long frozen stretch in the middle
- **Will phones play it:** reads the mp4 / mov header (no decoding) and checks codecs (H.264 10-bit / 4:4:4, hev1, AC-3, ALAC…), a header at the end of the file (a web page has to download the whole file before playing), above 4K, an unfinished recording; for each problem it gives the ffmpeg fix

How it works: the video is opened in an invisible Chrome / Edge on your machine to grab frames and decode the audio (the same setup as Design Studio's design check), about a second per look. Without Chrome / Edge installed, it gives only the file header info.

| Parameter | Required | Description |
| --- | --- | --- |
| `path` | Yes | Local file path (video or audio) |
| `at` | No | Times to see as full-size frames, e.g. `["0:12", "1:05.5"]` |
| `from` / `to` | No | Look at this stretch only |
| `frames` | No | How many frames go into the contact sheet (based on duration by default, up to 16) |

## What it can play

DSH's player runs on Chromium, so Chromium decides what plays:

| | Formats |
| --- | --- |
| Plays | Video mp4 / m4v / mov / webm / ogv, audio mp3 / wav / ogg / m4a / aac / flac / opus |
| Depends on codec | mkv / 3gp: depends on the codecs inside the file; if it can't play, a short notice says it isn't supported and offers "Open in system player" |
| Won't play | avi / flv / wmv / wma / ts / mpg / rmvb and so on: shown as unsupported with "Open in system player" (`play_video` still tells the model how to transcode if needed) |

To convert (requires [ffmpeg](https://ffmpeg.org/); on macOS, `brew install ffmpeg`):

```sh
ffmpeg -i in.avi -c:v libx264 -c:a aac -movflags +faststart out.mp4   # video
ffmpeg -i in.wma -c:a aac out.m4a                                      # audio
```

When playback fails, a short note under the player tells you which case it is: the file was moved away, there's no permission, your DSH login has expired (sign in again), the plugin isn't loaded (restart DSH), or the format isn't supported. Just click "Open in system player" when a format can't play in-app.

## Security

DSH's local web server does no authentication of its own, and any web page in a browser can reach `127.0.0.1`, so the playback routes guard themselves:

- **Media files only:** decided by extension, and a symlink counts as the real file it points to; everything else gets 403. Subtitles are limited to `.vtt` / `.srt` and 5 MB.
- **Against DNS rebinding and cross-site requests:** Host must be a local name or DSH's own address; cross-site requests and any Origin other than DSH's own are rejected.
- **Signed URLs** (`/dsh-video-preview/media`): token = HMAC(key, absolute file path). The key is stored in `~/.dsh/cache/dsh-video-preview.secret` (0600), and tokens stay valid across restarts and hosts on the same machine.
- **Sidebar / under-the-reply URLs** (`/dsh-video-preview/preview`, no token): the login cookie is checked by DSH's own `connection` service. Older DSH versions without that service accept only local connections.
- **Subtitles** (`/dsh-video-preview/subtitle`) and **open in the system player** (`/dsh-video-preview/open`) need the same login as playback; `open` accepts only `POST` + JSON + same-origin requests, and re-checks the file type, existence and owner before opening anything.

Versions before v0.3.0 only checked the cookie name, so a web page could forge the cookie and read any file. Please upgrade.

## Architecture

```
server  play_video tool ──validate file──▶ return a signed URL
            │
            └─append deliverables/presented event (same channel as the official present tool)
auto    session/event collects this turn's paths → picks new files at agent/turn-stopping → same channel
look    look_video ──read file header (probe)──▶ temporary local server (random token, local only, Range)
            └─headless Chrome / Edge grabs frames + decodes audio ──▶ contact sheet saved to DSH attachments; image and check results go to the model together
routes  /dsh-video-preview/media    signed token · HTTP Range streaming (large files never loaded into memory)
        /dsh-video-preview/preview  DSH login · for the sidebar / under-the-reply player
        /dsh-video-preview/subtitle sibling .vtt / .srt · .srt rewritten to WebVTT · 404 when there is none
        /dsh-video-preview/direct   desktop only · swaps in a short-lived direct local URL, subtitle URL included
        /dsh-video-preview/open     POST · open this file in the system's default player
client  turnTail slot / documentPreviews renderer (optional) / toolview slot
```

- `lib/index.js` — server: tools + deliverables events + the streaming routes + subtitles + system open (a disk read error only drops the current request and never takes DSH down)
- `lib/look.js` — look_video: picking frame times, grabbing and tiling frames and measuring audio in the browser, audio / picture problems, the text for the model
- `lib/probe.js` — reads mp4 / mov boxes (no decoding): codecs, duration, frame rate, rotation, header position, phone compatibility rules
- `lib/browser.js` — headless Chrome / Edge (CDP over a pipe, closed automatically when idle)
- `lib/auto-present.js` — automatic players: digging out paths, picking new files, presenting them before the turn wraps up (anything appended after the turn ends only shows up once the conversation is reopened)
- `lib/client.js` — the client: player under the reply / sidebar preview / tool block fallback / sibling subtitles / system open / error diagnosis (`exports.inject` is the client **short service name**; the package name there stays pending forever, and `documentPreviews` is optional so the inline players still mount without it)
- `locale/*.json`, `icon.svg` — the card title, description and icon on the DSH Plugins page
- `cordis.patch.yml` — bundle patch (the `name` on the insert line must be the full package name; the client resolves the bundle by it)

## Tests

```sh
node test/test-routes.mjs          # gatekeeping, Range, HEAD, disk read errors, the tool's format hints
node test/test-media-services.mjs  # dual-gen auth, sibling subtitles, desktop loopback direct server, system player open, FD pinning
node test/test-client.mjs          # three mount points, video card / audio strip, folding, error diagnosis (401/403 split & strict inject)
node test/test-client-desktop.mjs  # desktop direct URL, falling back when direct fails, subtitle mounted as the default track
node test/test-auto.mjs            # automatic players: new / old files, reply text first, path spellings, no duplicates, replays don't act
node test/test-look.mjs            # look_video: hand-built mp4s for the codec rules; with Chrome / Edge, samples in test/fixtures for black frames, mono, silence, frozen picture
node test/test-browser.mjs         # headless browser concurrent startup, graceful shutdown, CDP frame cap, queue cancellation
```

## Verified

The declared 0.4 installation range is `>=0.4.0-0 <0.5.0-0`; the previous 0.1/0.2/0.3 ranges remain unchanged. DSH's validator includes prereleases, admitting 0.4.x previews and stable builds. Standard npm peer checks have additional restrictions on prereleases of other patch versions and need follow-up testing. The admission range is not a claim that unreleased builds have passed testing. The only 0.4 host tested to date is 0.4.0-alpha.1, alongside the 0.3.0-rc.4 and rc.5 baselines. Daily CI follows the npm `next` tag and logs the resolved host version. Run `node e2e/video.mjs --dsh 0.4.0-alpha.1`: it installs the actual packed plugin into an isolated DSH Web profile, uses a local model stub to invoke real `play_video`, clicks both inline and sidebar players, and checks playback time and frames of a 320×180 WebM. Requires npm and Chrome or Edge.

Previously on macOS, both `0.3.0-rc.1` and `0.2.2-rc.5` were tested with a local model stub driving a real DSH Web conversation. `play_video` displayed a player below the reply and `look_video` returned a four-frame contact sheet. In headless Chrome the inline player played, paused, sought to 60% and resumed a WebM clip; a Range request returned 206. This check did not cover the desktop shell.

Verified against real DeepSeek Harness `0.2.2-rc.5` and `0.2.3-alpha.3` installations (`dsh-compat.mjs`: install, backend boot, zero frontend errors in headless Chrome) plus the automated test suites above: inline players under the reply, sidebar preview and playback, transcode hints + system-player button for unsupported containers (AVI/WMV/MKV/HEVC), automatic sibling subtitles (`.vtt`/`.srt` with language suffixes), desktop loopback Range seeking, separated 401 vs 403 diagnostics, optional `documentPreviews` degradation, and headless Chrome `look_video` checks for black frames, silence, frozen frames and phone compatibility.

Reference implementations: [@goodandready/dsh-image-gen](https://www.npmjs.com/package/@goodandready/dsh-image-gen) (the client plugin pattern) and the official `dsh-tool-present` (the deliverables channel).

## Feedback

Hit a problem or want a new feature? [Open an issue](https://github.com/OrderG-X/dsh-video-preview/issues/new/choose). When reporting a problem, include your DSH version and plugin version so it can be fixed faster.
