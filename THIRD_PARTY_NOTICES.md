# Third-Party Notices & Open-Source Attribution (`ffpgXui`)

`ffpgXui` is distributed under the **GNU General Public License v3.0 (`GPL-3.0-only`)**. See the bundled `LICENSE` file for the full license text.

This application bundles prebuilt static **FFmpeg** and **ffprobe** binaries licensed under **GPLv3** (incorporating GPL components including `x264` and `x265`) and integrates open-source desktop/UI libraries listed below.

---

## 1. Embedded Static FFmpeg & ffprobe (GPLv3)

### 1.1 Upstream Binary Distributions

- **macOS (`darwin-arm64`)**:
  - Provider: Martin Riedl macOS Static FFmpeg Builds (`https://ffmpeg.martin-riedl.de`)
  - Pinned Build ID: `1796396154_N-129481-gfd77d02270` (`ffmpeg version 9.1.git`)
  - `ffmpeg.zip` SHA-256: `e8d059f4af59554ff390a8d3038841bb78cf1f5bd66b83e0cf899f55999e3b65`
  - `ffprobe.zip` SHA-256: `dba5aa27f2004f5f1f0ce3c715dd23ea6ae7ae52c9f981ff60702bec7a662d1d`
- **macOS (`darwin-x64`)**:
  - Provider: Martin Riedl macOS Static FFmpeg Builds (`https://ffmpeg.martin-riedl.de`)
  - Pinned Build ID: `1767299902_N-122320-g38e89fe502`
  - `ffmpeg.zip` SHA-256: `6f0736d424b7426f8cbb7bba5c5448d94c976c138c669593b1f40ba534ed192f`
  - `ffprobe.zip` SHA-256: `46852ce00ae6f722ed30be269f310ea96c106a4246f2905d3147c5e02293081c`
- **Windows (`win32-x64`)**:
  - Provider: BtbN/FFmpeg-Builds (`https://github.com/FFmpeg-Builds/FFmpeg-Builds`)
  - Artifact: `ffmpeg-master-latest-win64-gpl.zip` (verified against upstream `checksums.sha256` at fetch time)

### 1.2 Included Libraries & Codecs

The static FFmpeg / ffprobe builds bundled with `ffpgXui` include the following major third-party codecs and filter libraries:

- **Video Encoders / Decoders**: `libx264` (GPL), `libx265` (GPL), `libsvtav1` (BSD-3-Clause-Clear), `libaom` (BSD-2-Clause), `libdav1d` (BSD-2-Clause), `libvpx` (BSD-3-Clause), `libopenh264` (BSD-2-Clause), `libopenjpeg` (BSD-2-Clause), `librav1e` (ISC), `libvvenc` (BSD-3-Clause), `libtheora` (BSD-3-Clause), `libwebp` (BSD-3-Clause), Apple VideoToolbox / Windows NVENC / QSV / AMF interfaces.
- **Audio Codecs**: `libmp3lame` (LGPL), `libopus` (BSD-3-Clause), `libvorbis` (BSD-3-Clause).
- **Subtitles, Text & Video Filters**: `libass` (ISC), `libfreetype` (FTL / GPLv2+), `fontconfig` (MIT-like), `harfbuzz` (Old MIT), `fribidi` (LGPLv2.1+), `libvidstab` (GPLv2+), `libvmaf` (BSD-2-Clause-Patent), `libzimg` (WTFPL), `libsnappy` (BSD-3-Clause), `libsrt` (MPL-2.0), `openssl` (Apache-2.0).

### 1.3 Representative Static Build Configuration (macOS arm64)

```text
--prefix=/Volumes/ffmpeg_arm64/out --pkg-config-flags=--static --extra-version='https://www.martin-riedl.de' --enable-gray --enable-libxml2 --enable-version3 --enable-gpl --enable-openssl --enable-libfreetype --enable-fontconfig --enable-libharfbuzz --enable-libbluray --enable-libsnappy --enable-libsrt --enable-libvidstab --enable-libvmaf --enable-libass --enable-libklvanc --enable-libzimg --enable-libzvbi --enable-libaom --enable-libdav1d --enable-libopenh264 --enable-libopenjpeg --enable-librav1e --enable-libsvtav1 --enable-libvpx --enable-libvvenc --enable-libwebp --enable-libx264 --enable-libx265 --enable-libmp3lame --enable-libopus --enable-libvorbis --enable-libtheora
```

### 1.4 Obtaining Corresponding Source Code (GPLv3 §6)

In accordance with Section 6 of the GNU General Public License v3.0:
- Upstream FFmpeg source code is available at `https://ffmpeg.org/download.html` and `https://git.ffmpeg.org/ffmpeg.git`.
- macOS static build scripts and corresponding source information are published by Martin Riedl (`https://ffmpeg.martin-riedl.de` / `https://github.com/martinr92/ffmpeg`).
- Windows static build recipes and dependency manifests are published at `https://github.com/FFmpeg-Builds/FFmpeg-Builds`.
- Build scripts, packaging manifests (`scripts/fetch-ffmpeg.mjs`, `electron-builder.yml`), and pinned checksums for `ffpgXui` are included in the `ffpgXui` source repository.

---

## 2. Online Video Download Engine (`yt-dlp` & `Deno`)

- **yt-dlp** — **The Unlicense** (Public Domain) — `https://github.com/yt-dlp/yt-dlp`
  - Standalone executables bundled per target (`yt-dlp_macos` universal2 for macOS, `yt-dlp.exe` for Windows x64), verified via upstream `SHA2-256SUMS`.
  - Users may also update the `yt-dlp` binary in-app to the latest official Stable or Nightly release stored inside the user data directory.
- **Deno** — **MIT License** — `https://github.com/denoland/deno`
  - Standalone JavaScript runtime bundled per target (`deno-aarch64-apple-darwin.zip`, `deno-x86_64-apple-darwin.zip`, `deno-x86_64-pc-windows-msvc.zip`), verified via upstream `.sha256sum`, used by `yt-dlp` EJS challenge solvers for YouTube extraction.

---

## 3. Application Framework & JavaScript Dependencies

- **Electron** (`^45.6.2`) — MIT License — `https://www.electronjs.org/`
- **React & React DOM** (`^19.3.1`) — MIT License — `https://react.dev/`
- **Tailwind CSS** (`^3.4.19`) — MIT License — `https://tailwindcss.com/`
- **Zustand** (`^5.1.0`) — MIT License — `https://github.com/pmndrs/zustand`
- **Zod** (`^3.25.76`) — MIT License — `https://zod.dev/`
- **Lucide React (`lucide-react`)** (`^1.89.0`) — ISC License — `https://lucide.dev/`
- **electron-vite** (`^6.0.0`) & **Vite** (`^8.4.2`) — MIT License
- **electron-builder** (`^26.18.0`) — MIT License
