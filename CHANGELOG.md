# 更新日志 / Changelog

本文件汇总 `dsh-video-preview` 历次正式发布记录，完整安装包与附件见 [GitHub Releases](https://github.com/OrderG-X/dsh-video-preview/releases)。

## [v0.7.4](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.7.4) — 兼容 DSH 0.4.x（2026-12-24）

- 新增 DSH 0.4.x 安装声明，含预发行版，不含 0.5；保留之前的支持范围。尚未发布的宿主版本需持续跟测，不能把声明当作实测结果。
- 修复当前宿主打开侧栏/悬浮窗时错误使用无会话归属的文件地址；没有新版会话接口的旧宿主继续使用原文件地址。
- 扩充真实 DSH Web 对话回归：点击内联及侧栏播放器，检查视频持续解码。macOS、Windows 和 Linux 分别验证了 0.3.0-rc.4、0.3.0-rc.5 与 0.4.0-alpha.1；未覆盖 Electron 原生窗口。

Admits the DSH 0.4 series including previews, excluding 0.5 and preserving earlier ranges. Uses the mounted session's file address for sidebar and floating-window navigation, with the original address retained for older hosts. Extends the isolated real-host regression to play both inline and sidebar video. Admission does not imply validation of future host builds.

## [v0.7.3](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.7.3) — 支持从子路径打开 DSH（2026-12-19）

- DSH 放在带路径的反向代理后面时（比如 NAS 的 `/app/Harness/dsh/`），对话里的视频和音频、侧边栏预览、字幕、下载不再因为地址少了这段路径而报 404，以前的聊天记录里的视频也一样。
- 直接用本机地址打开的不受影响。
- 已知限制：网页用 HTTPS、反向代理再用 HTTP 转给 DSH 时，「用系统播放器打开」仍会被来源校验拒绝（以前就是这样，这版没有改）。

When DSH sits behind a reverse proxy with a path prefix (for example `/app/Harness/dsh/` on a NAS), inline video and audio, sidebar previews, subtitles and downloads no longer fail with 404 because of the missing prefix, including media in existing chats. Opening DSH at the root is unchanged. Known limitation, unchanged in this release: opening a file in the system player is still refused by the origin check when the proxy serves HTTPS but forwards plain HTTP to DSH.

## [v0.7.2](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.7.2) — 兼容 DSH 0.3.x（2026-12-14）

- 从 DSH 0.3.0-rc.1 起放行 0.3.x，保留原有 0.1 / 0.2 范围，不放行 0.4 预览版。
- 建议先更新插件，再升级 DSH。macOS 和 Windows 均通过 rc.1、rc.2 安装启动测试及 rc.2 网页版对话内视频实播测试。后续自动跟测 next 的播放链路。

Supports DSH 0.3.x from rc.1, preserving the previous 0.1 and 0.2 ranges. Update the plugin before upgrading DSH. Verified installation on rc.1 and rc.2 and inline Web playback on rc.2 on macOS and Windows.

## [v0.7.1](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.7.1) — 兼容 DSH 0.3.0-rc.1（2026-12-12）

- 保留现有 DSH 0.1 / 0.2 兼容范围，只增加实测通过的 0.3.0-rc.1。
- 在新旧两版 DSH 网页真实对话中验证了播放、拖进度和取帧。macOS 和 Windows 的安装启动检查均通过。

Supports DSH 0.3.0-rc.1 without changing the existing compatibility ranges. Verified playback, seeking, and frame extraction in DSH Web chat.

## [v0.7.0](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.7.0) — 统一自研视听播放器、四形态大窗、真实波形音频台与深浅主题融合（2026-12-08）

- **统一自研视频控制条与四形态观看窗口**：
  - 全新磨砂玻璃悬浮控制条（对话卡 / 影院灯箱）与停靠式控制条（侧栏 / 悬浮窗），支持缓冲进度、悬停时间气泡、倍速（`0.5×–2×`）、音量滑块、字幕 CC 开关、画中画、全屏、剩余时间切换与全套键盘快捷键（`Space` / `←→` / `↑↓` / `M` / `F` / `C` / `Esc`）。
  - 对话视频按真实宽高比自适应（横屏约 `236px` 高、竖屏最高 `320px`，多视频两列自适应网格），下方常显文件名 / 格式 / 时长 / 大小 / 字幕元信息行，悬停预览加 250ms 防抖。
  - 支持**原地放大**、**视口级影院灯箱**（含进出全状态同步、焦点陷阱与全屏 Esc 兼容），以及 DSH 原生**右侧栏大屏**与**独立悬浮窗**一键切换（通过 `sidebarRight.openResource` 反射探测，老宿主自动隐藏）。
- **全新音频卡与侧栏音频台**：
  - 对话内升级为自适应宽度音频卡，内置按需后台解码的 64 柱真实波形进度条（限 ≤15 MB 且 ≤8 分钟，流式字节硬上限保护且与 `<audio>` 完全解耦）、±10 秒、倍速（`1×–2×`）、音量、循环、侧栏/悬浮窗与一键「系统打开」。
  - 侧栏与悬浮窗音频彻底告别黑底原生 `<audio>`，升级为 100% 跟随 DSH 深浅主题的居中音频舞台，并补齐全局 `solo` 互斥（含静音预览转正式播与解除静音）。
- **展示抛光与边界加固**：
  - 侧栏全面改用 DSH `--dsw-*` 主题变量，新增加载骨架微光；格式不支持时改为简洁常规提示 + 一键「用系统播放器打开」。
  - 修复 Windows `dsh-resource://file/absolute/C:/...`、POSIX 字面反斜杠文件名、`file://` 畸形 `%` 编码、侧栏换文件状态串台与旧错误诊断竞态。

## [v0.6.1](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.6.1) — 无头浏览器内核对齐与取消关服保护（2026-12-05）

- 与 `dsh-pages` 统一 `lib/browser.js` 无头 Chromium CDP 管道内核，补齐取消信号、名额释放、断管恢复与 `ready()` 接口，并修正顶部过期注释。
- 在 `look_video` 的临时本地服务启动路径增加取消关服守卫，避免在 `serve()` 瞬间取消或异常时泄漏本地端口。
- 补齐 `.gitignore`、`package.json` 的 `author`/`homepage` 与根目录 `llms.txt`。

## [v0.6.0](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.6.0) — DSH 0.2.3 兼容、同名字幕自动挂载与一键系统播放器打开（2026-12-04）

- **DSH 0.2.2 / 0.2.3 双代兼容**：适配新版 `webServer` 鉴权与 `peer` 契约，移除 `documentPreviews` 强注入（改走 `ctx.get` 反射读取），无侧栏宿主照常挂载内联播放器；401 与 403 诊断分开提示。
- **同名字幕自动挂上**：自动加载视频旁边的 `.vtt` / `.srt`（含 `.zh` / `.zh-CN` / `.en`），`.srt` 服务端实时转 WebVTT，并限制同目录 `realpath` 与 5 MiB 上限。
- **用系统播放器打开**：出错卡、视频卡顶栏与侧栏底栏新增一键「用系统播放器打开」（支持 MKV / HEVC / AVI 等），校验非 UNC、绝对路径系统程序与 BigInt inode 复核。
- **桌面端回环直连与 `look_video` 加固**：桌面端直连支持 Range 拖动与字幕 CORS；FD 绑定防替换、大 `moov` 不再误报无声轨、支持取消与 120s 总超时，修复超时误报「没发现问题」。

## [v0.5.7](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.5.7) — 修：看视频用的后台浏览器关掉时，不再在系统临时目录留空文件夹（2026-11-11）

- 以前每次闲置关浏览器都是直接强杀，系统临时目录里会多一个 `com.google.Chrome.XXXXXX` 空文件夹，越积越多。现在先让浏览器自己关，等不到再强杀（和设计工作台 0.16.1 一样）。
- 功能没有变化。

The headless browser used by look_video now asks Chrome to close itself before killing it, so it no longer leaves an empty `com.google.Chrome.XXXXXX` folder in the system temp directory each time it shuts down.

安装 / 更新：DSH 0.2.2 起在「插件」页点开它，点「更新到 …」；更老的 DSH 先卸载，再按包名添加一次（新版发布大约一天后才装得到）。包名 `@orderg-x/dsh-video-preview`。

## [v0.5.6](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.5.6) — 新增英文说明：英文界面的 DSH 插件页显示英文介绍（2026-11-08）

- DSH 0.2.2 起，在「插件」页点开视频插件能看到详细介绍。以前英文界面也显示中文，现在显示英文版。
- 代码没有改动，已经装好的不用急着更新。

There is now an English README, shown on DSH's plugin detail page when DSH is in English (DSH 0.2.2+). No code changes.

安装 / 更新：DSH 0.2.2 起在「插件」页点开它，点「更新到 …」；更老的 DSH 先卸载，再按包名添加一次（新版发布大约一天后才装得到）。包名 `@orderg-x/dsh-video-preview`。

## [v0.5.5](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.5.5) — 说明里写上新版 DSH 怎么更新（2026-11-06）

- DSH 0.2.2 起，「插件」页点开插件就能「更新到」新版，说明里改成这样写（老版本 DSH 仍然卸载再添加）。
- 代码没有改动，已经装好的不用更新。

The README now explains updating on DSH 0.2.2+: open the plugin on the Plugins page and click "Update to …" (older DSH: uninstall and add again). No code changes.

安装 / 更新：DSH 0.2.2 起在「插件」页点开它，点「更新到 …」；更老的 DSH 先卸载，再按包名添加一次（新版发布大约一天后才装得到）。包名 `@orderg-x/dsh-video-preview`。

## [v0.5.4](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.5.4) — 桌面版能拖进度条了（2026-11-01）

- **桌面版能拖进度条了**（#1）：DSH 桌面版的页面在 dsh-app:// 下，视频经它转发后，内置浏览器认定这种来源不能跳转，进度条一拖就弹回去。网页版没有这个问题。现在桌面版播放时先向插件要一个直连本机的地址（要 DSH 登录态，七天过期，不写进会话历史），拖动、快进、键盘左右键都正常。拿不到直连地址时照旧走原来的转发，能播，只是拖不了。
- 回复下方的视频、音频条和侧边栏播放器都改了。

Seeking now works in the DSH desktop app (#1). The desktop page lives on dsh-app://, and Chromium treats media streamed through that custom scheme as non-seekable, so the seek bar snapped back. In the desktop app the players now ask the plugin for a direct loopback URL (requires the DSH login, expires after seven days, never written to session history). If that is unavailable they fall back to the old proxied URL. The web UI was not affected.

更新：在 DSH「插件」页把它卸载，再填 `@orderg-x/dsh-video-preview` 添加一次（新版发布约一天后按包名才装得到；急的话填发布包地址）。

## [v0.5.3](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.5.3) — npm 页带上「怎么更新」（2026-10-31）

- 说明里写上怎么更新：「插件」页卸载后再添加。DSH 用 pnpm 安装插件，而 pnpm 默认不装刚发布的版本，所以新版大约发布一天后，按包名才能装到；急的话填发布包地址。
- 代码没有改动，已经装好的不用更新。

The README now explains updating: uninstall on the Plugins page and add it again. A new version can be installed by package name about a day after release, because the pnpm that DSH uses skips brand-new versions by default. No code changes.

## [v0.5.2](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.5.2) — 安装说明更新（2026-10-31）

- 安装改成：DSH「插件」页 →「添加插件」，填 `@orderg-x/dsh-video-preview`。新版 DSH 的 `dsh plugin add` 要带 `--profile`，桌面版的 profile 又不让命令行装，以前 README 里的写法照着做会报错。
- 按包名装时，DSH 连不上 npm 官方源会自动改用国内镜像（npmmirror），不用连 GitHub。
- 代码没有改动，已经装好的不用更新。

Install instructions now say: DSH Plugins page → Add plugin → enter `@orderg-x/dsh-video-preview`. The old `dsh plugin add` line fails on current DSH (it needs `--profile`, and the desktop profile is app-managed). By package name, DSH falls back to the npmmirror mirror when npm is unreachable. No code changes.

## [v0.5.1](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.5.1) — 录屏里不再误报卡住，拼图时间不挡画面（2026-10-27）

- **不再误报卡住**：界面录屏里只有一小块在动（比如一张卡片滑进来）时，以前会被当成「中间一大段卡住」。现在用更细的画面指纹比前后帧，只闪光标仍算没动。
- **时间不挡画面**：拼图每格的时间写在画面上方，不再盖住左上角（标题常在那）。

Frozen-frame check no longer flags screen recordings where only a small area changes (finer 64×36 fingerprint); contact-sheet time labels now sit above each frame instead of covering its top-left corner.

更新：`dsh plugin add @orderg-x/dsh-video-preview`，重启 DSH。

## [v0.5.0](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.5.0) — 模型自己看视频：截帧拼图、听声音、查手机能不能播（2026-10-27）

- **look_video**：新工具。插件在电脑上另开一个看不见的 Chrome / Edge，按时长截 4–12 帧拼成一张图交给模型，每格标时间。`at` 看某几刻的大图；`from` / `to` 只看一段，缩到零点几秒就是逐帧看（找闪一下、跳帧）。
- **听声音**：整段没声、开头 / 结尾 / 中间没声、太小、爆音（削波）、只有一边声道。
- **看画面**：黑屏（第一帧黑会让封面变黑；黑底上有字的片头不算）、整段画面没动、中间一大段卡住。
- **手机能不能播**：读 mp4 / mov 文件头（不解码），查编码（H.264 10 位 / 4:4:4、hev1、AC-3、ALAC……）、HDR / 杜比视界（发到别处会发灰）、文件头在末尾、超过 4K、没录完；有问题附 ffmpeg 改法。
- 模型做完、改完视频后会先自己看一眼再交给你；你说「不对」「黑屏」「没声音」时它能看到是哪一段。没装 Chrome / Edge 时只给文件头信息。

New `look_video` tool: the model can look at a local video itself. A hidden local Chrome / Edge grabs frames into a time-labelled contact sheet (or big frames at given times, or a narrow range frame by frame) and checks audio (silence, too quiet, clipping, one channel), picture (black, frozen) and phone compatibility (codec, HDR / Dolby Vision, faststart, over 4K, truncated files), with ffmpeg fixes.

更新：`dsh plugin add @orderg-x/dsh-video-preview`，重启 DSH。

## [v0.4.1](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.4.1) — Windows 上的修正（2026-10-25）

- Windows 上缓存放进用户目录，路径和提示也按 Windows 的写法。
- macOS 上用法不变。

Windows fixes: cache lives in the user folder; paths and hints use Windows conventions.

更新：`dsh plugin add @orderg-x/dsh-video-preview`

## [v0.4.0](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.4.0) — · 包名改为 @orderg-x/dsh-video-preview（2026-10-23）

包名改成 `@orderg-x/dsh-video-preview`，现在可以从 npm 安装，以后插件市场也能提示更新（npm 上的 `dsh-video-preview` 是别人的包）。功能没变。

**从 0.3.x 升级**：装上新版后，到 DSH「插件」页把旧的「dsh-video-preview」移除，再重启 DSH。旧版还在时新版不会启动，旧版照常能用；以前对话里的视频链接都还能播。

The package is now `@orderg-x/dsh-video-preview` on npm (`dsh-video-preview` on npm is someone else's package). Nothing else changed. Upgrading from 0.3.x: install it, remove the old "dsh-video-preview" on the Plugins page and restart DSH. Media links in earlier chats keep working.

### 安装 / 升级
```sh
dsh plugin add @orderg-x/dsh-video-preview
```
也可以装发布包：`dsh plugin add https://github.com/OrderG-X/dsh-video-preview/releases/latest/download/dsh-video-preview.tgz`。装完重启 DSH。

## [v0.3.1](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.3.1) — 侧栏播放器找得到工作区文件（2026-10-21）

- **侧栏播放器找得到文件**：会话工作目录里的相对路径能正常播放，`play_video` 也一样。
- **转码命令更安全**：播不了的格式给出的 ffmpeg 命令里，文件名中的特殊字符只当文字；输出名加后缀，不再和输入同名。
- **自动出播放器更准**：下载、解压出来的文件（修改时间是旧的）也认；同名文件找最新的；文件名带 `%`、括号也行。
- `play_video` 的自动播放、循环、标题在主播放器里生效；读媒体文件不会再卡住 DSH。

安装 / 升级：
```sh
dsh plugin add https://github.com/OrderG-X/dsh-video-preview/releases/latest/download/dsh-video-preview.tgz
```
装完重启 DSH。

## [v0.3.0](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.3.0) — 自动播放：模型做的视频 / 音频自己出播放器（2026-10-18）

### 自动播放
模型这一轮里录的屏、转的码、配的音，回合收尾时播放器自动出现在回复下面，不用调 `play_video`。只挂这一轮新生成的文件，回复正文提到的优先，一轮最多 8 个。

### 播放器重做
- 视频：小卡片，首帧当封面、角标时长；悬停静音预览并浮出文件名 / 大小 / 下载，点一下带声音从头播
- 音频：一条细条，播放键、文件名、大小、时长、可拖进度
- 超过 3 个先折叠；同一时间只有一个在出声
- 用 DSH 自己的设计变量，深浅主题都跟着走

### 安全（请升级）
之前的版本只看 cookie 名字，网页能伪造 cookie 读到本机媒体文件。现在两条路由都查 Host / 跨站 / Origin，侧边栏路由改由 DSH 自己的登录服务验 cookie。

### 其他
- DSH 插件页里显示中文卡片「视频播放」和图标
- 大小显示不再被压缩中间件吃掉

安装 / 升级：
```sh
dsh plugin add https://github.com/OrderG-X/dsh-video-preview/releases/latest/download/dsh-video-preview.tgz
```
装完重启 DSH。

## [v0.2.1](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.2.1)（2026-10-16）

- Fix peerDependencies range so 0.2.0-rc prereleases of the harness resolve (per the catalog's semver guidance)
- Promo assets in the repo (hero + demo gif)

## [v0.2.0](https://github.com/OrderG-X/dsh-video-preview/releases/tag/v0.2.0)（2026-10-16）

首个公开版本。

**在对话流里直接播视频** —— 说一句「用 play_video 播 xxx.mp4」，播放器就出现在最终输出的正下方，跟 Claude 桌面端 / Codex 同款位置。

- **turnTail 内联播放器**：原生 `<video controls>`，可拖进度条
- **侧边栏预览**：注册了 `documentPreviews` 媒体渲染器
- **deliverable 文件芯片** + 工具块兜底
- **HMAC 签名 URL**，跨重启 / 跨宿主有效
- **HTTP Range 流式**，大文件不进内存

支持 mp4/webm/mov/mkv/avi/ogv 等视频，mp3/wav/flac/ogg 等音频。

装完**必须重启 DSH**。
