<div align="center">

<img src="assets/hero.svg" alt="dsh-video-preview — 模型录屏、配音做完，播放器自动出现在回复下面" width="760" />

<p>
  <a href="https://github.com/OrderG-X/dsh-video-preview/releases"><img src="https://img.shields.io/github/v/release/OrderG-X/dsh-video-preview?label=release&color=4D6BFE" alt="release" /></a>
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT" />
  <a href="https://github.com/awesome-dsh-plugin/awesome-dsh-plugin"><img src="https://img.shields.io/badge/DSH-plugin-4D6BFE" alt="DSH plugin" /></a>
</p>

<p>
  <a href="README.md"><b>简体中文</b></a> ·
  <a href="README.en.md">English</a>
</p>

</div>

![hero](assets/hero.png)

让 DSH（DeepSeek Harness）的对话流里直接播放本地视频 / 音频：模型录屏、转码、配音生成的文件，回合结束时播放器自动出现在回复正下方——Claude 桌面端 / Codex 同款位置，不用点任何东西，也不用模型专门调工具。说一句「播一下 ~/Movies/a.mp4」也行。

视频旁边有同名字幕（`.vtt` / `.srt`）时自动挂上，不用你手动加；DSH 播不了的编码（MKV / HEVC / AVI）或者懒得在网页里拖的大文件，卡片上一键丢给系统播放器。

模型自己也能「看」：`look_video` 是给成片做验收的——按时间截几帧拼成一张图交给模型，顺便查黑帧、卡帧、静音、手机能不能播。做完视频它能自己检查，你说「不对」时它能看到你说的是哪一段。

> **一句话**：DeepSeek Harness（DSH）插件，在对话里直接播放本地视频和音频。模型录屏、转码、配音做出来的文件，播放器自动出现在回复下面；旁边的同名字幕自动挂上；播不了的编码一键用系统播放器打开；模型用 `look_video` 自己验收成片。
>
> **什么时候用**：「录个屏」「把视频转成 mp4」「生成一段配音」之后，想直接在对话里看、听。
>
> **安装**：DSH「插件」页 →「添加插件」，填 `@orderg-x/dsh-video-preview`（npm 包，连不上 npm 会自动换国内镜像），重启 DSH。
>
> **English:** a DeepSeek Harness (DSH) plugin that plays local video and audio inline in the chat. Files the model makes (screen recordings, transcodes, voiceovers) get a player under its reply automatically, a subtitle file next to the video is attached on its own, and codecs DSH can't decode open in your system player with one click. The `look_video` tool lets the model accept a finished video itself: a contact sheet of frames, plus checks for black frames, frozen stretches, silence and phone compatibility. Install: on the DSH Plugins page, click Add plugin and enter `@orderg-x/dsh-video-preview`, then restart DSH.

![demo](assets/demo.gif)

## 安装

在 DSH「插件」页点「添加插件」，填包名：

```
@orderg-x/dsh-video-preview
```

这是 npm 包：按包名装时，DSH 连不上 npm 官方源会自动改用国内镜像（npmmirror），不经过 GitHub。也可以填发布包地址 `https://github.com/OrderG-X/dsh-video-preview/releases/latest/download/dsh-video-preview.tgz`，那样要能连上 GitHub。

装完**重启 DSH**（客户端代码在 DSH 启动时打包，不重启看不到播放器）。DSH「插件」页里显示为「视频播放」。

**兼容**：保留原有 DSH 0.1 / 0.2 / 0.3 系列的安装范围，并允许 DSH 0.4.x（含预发行版，不含 0.5）。宿主里没有 `documentPreviews` 服务时，侧边栏预览面板不接管，回复下方的播放器和工具块里的兜底播放器照常工作。

**更新**：DSH 0.2.2 起，在「插件」页点开它，点「更新到 …」；更老的 DSH 先卸载，再按上面添加一次。新版发布后大约一天才装得到（DSH 装插件用的 pnpm 默认不装刚发布的版本）；急的话卸载后填发布包地址，不过这样装的以后不能点更新。

> **从 0.3.x 升级**：0.4.0 起包名改成 `@orderg-x/dsh-video-preview`（npm 上的 `dsh-video-preview` 是别人的包）。装上新版后，到「插件」页把旧的「dsh-video-preview」移除，再重启 DSH。旧版还在时新版不会启动，旧版照常能用；以前对话里的视频链接都还能播。

开发时可以直接链到本地目录：在「添加插件」里填本仓库的绝对路径，装上的是 `link:`，改了代码同样要重启。

## 它解决什么

DSH 的消息渲染块只有 text / image / file / table，**没有 video**，工具调用块又默认折叠。这个插件用纯官方插件 API 补上内联播放（零 `@deepseek-ai/*` 依赖，和官方 `present` 工具同款机制）。

一次 `play_video` 调用后，用户能看到：

1. **回复下方的播放器**（主显示位）——自研统一风格卡片，多个视频自动两列网格排布：
   - **视频卡**：按真实宽高比展示（横屏约 236 高、竖屏最高 320，不再压成矮带），画面下常显文件名 / 格式 / 时长 / 大小 / 字幕徽标；悬停 250ms 静音预览，点开即切换为自研磨砂玻璃控制条（进度预览、倍速 `0.5×–2×`、音量、CC 字幕开关、画中画、全屏、键盘快捷键）；顶栏可一键**原地放大**、**影院灯箱**、**侧栏大屏**、**独立悬浮窗**、**系统打开**或下载
   - **音频卡**：圆形播放键 + 按需解码的 64 柱真实波形进度条（≤15 MB 且 ≤8 分钟自动绘制，超出静默回退细轨）+ ±10 秒、倍速 `1×–2×`、音量、循环、侧栏 / 悬浮窗、系统打开与下载
   - 超过 4 个先折叠成「还有 N 个媒体文件」；同一时间全局只有一个在出声
   - 配色、圆角、字体全用 DSH 自己的设计变量（`--dsw-*`），对话与侧栏深浅色主题完全一致
2. **侧栏大屏与独立悬浮窗**——点击视频/音频卡顶栏或交付文件芯片即可在右侧栏或独立悬浮窗打开（视频配停靠式自研控制条，音频为居中大波形音频台；DSH 原生把 mp4 列为「不可预览」，这里接管）
3. **工具块里的小播放器**（兜底）——展开工具调用块后可见

模型用自带 `present` 工具交付的媒体文件，也会自动出现播放器。

## 同名字幕自动挂上

视频旁边有同名字幕就自动挂，不用手动加，也不用模型调工具：

- **认哪些**：`a.mp4` 旁边找 `a.vtt` / `a.srt`；带语言后缀的也认（`a.zh.vtt`、`a.zh-CN.srt`、`a.en.vtt`），`.vtt` 优先
- **怎么挂**：播放器里直接多一条默认字幕轨，卡片角上露一个很轻的「字幕」小徽标；没有字幕就什么都不显示，也不报错
- **`.srt` 不用转**：服务端读的时候顺手把时间轴改成 WebVTT 的写法，你不用自己转格式
- **太大不给**：字幕文件超过 5 MB 就不挂（那不是字幕，是别的什么东西）

## 用系统播放器打开

DSH 的播放器是 Chromium 内核，MKV / HEVC / AVI 这类它放不了；有些大文件你也懒得在网页里拖进度条。这时候点一下按钮，交给电脑上默认的播放器：

- **出错卡上**（播放失败 / 格式不支持）：简洁提示不支持该格式，附一个醒目的「用系统播放器打开」按钮，一点就开
- **正常播放器上**：视频卡顶栏、音频卡操作栏、侧边栏底栏都有「系统打开」，顺手切过去看
- **失败了会说原因**：打不开时把原因摆在按钮旁边，不闷着

## 自动播放（不用调工具）

模型这一轮里生成的视频 / 音频（录屏、ffmpeg / avconvert 转码、`say` 配音……），回合收尾时自动挂上播放器：

- **怎么找**：从这一轮的命令参数、命令输出、回复正文里挖出媒体文件路径（带空格、中文、`~`、相对路径、shell 转义都认）
- **挂哪些**：只挂这一轮里新写出来的文件（刚下载、解压出来的也算），以前就有的不挂；回复正文提到的优先，没提才用命令里的，中间文件不刷屏；一轮最多 8 个
- **不重复**：已经用 `play_video` / `present` 播过的不再挂
- **中途停掉**：来不及在收尾时挂，会在回合结束后补上（重新打开会话可见）

## 用法

对话里直接说「播一下 /Users/me/Movies/a.mp4」，模型会调 `play_video`。参数：

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `path` | 是 | 本地文件路径（支持 `~`；相对路径按会话的工作目录算） |
| `title` | 否 | 播放器标题，默认文件名 |
| `autoplay` | 否 | 自动播放（浏览器通常会拦） |
| `loop` | 否 | 循环播放 |

## 模型自己验收成片（look_video）

模型看不了视频文件本身，`look_video` 替它看——做完视频自己先验收一遍：

- **截帧拼图**：按时长均匀截 4–12 帧，拼成一张图交给模型，每格标时间；也可以只看一段（`from` / `to`），或者要某几刻的大图（`at`，最多 6 张）
- **查静音**：整段几乎没声、开头 / 结尾 / 中间没声、声音太小、爆音（削波）、只有一边声道
- **查黑帧 / 卡帧**：黑屏（第一帧黑会让封面变黑）、整段画面没动、中间一大段卡住
- **手机能不能播**：读 mp4 / mov 文件头（不解码），查编码（H.264 10bit / 4:4:4、hev1、AC-3、ALAC……）、文件头在末尾（网页要下完才能播）、超过 4K、没录完；有问题给出 ffmpeg 改法

怎么做的：在本机一个看不见的 Chrome / Edge 里打开视频截帧、解码声音（和设计工作台的体检同一套），看一次一秒左右。没装 Chrome / Edge 时只给文件头信息。

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `path` | 是 | 本地文件路径（视频或音频） |
| `at` | 否 | 要看大图的时间点，例如 `["0:12", "1:05.5"]` |
| `from` / `to` | 否 | 只看这一段 |
| `frames` | 否 | 拼图里截几帧（默认按时长，最多 16） |

## 能播什么

DSH 的播放器是 Chromium 内核，能播什么由它决定：

| | 格式 |
| --- | --- |
| 能播 | 视频 mp4 / m4v / mov / webm / ogv，音频 mp3 / wav / ogg / m4a / aac / flac / opus |
| 看编码 | mkv / 3gp：要看文件里的编码，播不了会在播放器下面提示不支持，可直接用系统播放器打开 |
| 播不了 | avi / flv / wmv / wma / ts / mpg / rmvb 等 —— 提示不支持，可直接用系统播放器打开（`play_video` 工具返回里也会告知模型可转码） |

转码（需要 [ffmpeg](https://ffmpeg.org/)，macOS 上 `brew install ffmpeg`）：

```sh
ffmpeg -i in.avi -c:v libx264 -c:a aac -movflags +faststart out.mp4   # 视频
ffmpeg -i in.wma -c:a aac out.m4a                                      # 音频
```

播放出错时，播放器下面会告诉你是哪种情况：文件被移走了、没有权限、DSH 登录过期了（重新登录一下）、插件没加载（要重启 DSH），还是格式不支持。播不了的直接点「用系统播放器打开」即可。

## 安全

DSH 的本地网页服务本身不做鉴权，浏览器里任何网页都摸得到 `127.0.0.1`，所以播放路由自己把门：

- **只给媒体文件**：按扩展名判断，软链接按它指向的真实文件算；别的文件一律 403。字幕只给 `.vtt` / `.srt`，超过 5 MB 不给。
- **防 DNS 重绑定和跨站**：Host 必须是本机名或 DSH 自己的地址；跨站请求、Origin 不是 DSH 自己的都拒。
- **签名地址**（`/dsh-video-preview/media`）：token = HMAC(密钥, 文件绝对路径)，密钥存在 `~/.dsh/cache/dsh-video-preview.secret`（0600），同一台机器上跨重启、跨宿主都有效。
- **侧边栏 / 回复下方的地址**（`/dsh-video-preview/preview`，没有 token）：交给 DSH 自己的 `connection` 服务验登录 cookie；老版本 DSH 没有这个服务时只收本机连接。
- **字幕**（`/dsh-video-preview/subtitle`）和**系统播放器打开**（`/dsh-video-preview/open`）跟播放一样要登录态；`open` 只收 `POST` + JSON + 同源请求，打开前还会再校验一遍文件类型、存在性和归属。

v0.3.0 之前的版本只看 cookie 名字，网页能伪造 cookie 读到任意文件，请升级。

## 架构

```
服务端  play_video 工具 ──校验文件──▶ 返回带签名的 URL
            │
            └─append deliverables/presented 事件（官方 present 工具同款通道）
自动    session/event 收集这一轮的路径 → agent/turn-stopping 时挑出新文件 → 同一条通道
看视频  look_video ──读文件头（probe）──▶ 临时本机服务（随机口令、只收本机、Range）
            └─无头 Chrome / Edge 截帧 + 解码声音 ──▶ 拼图存进 DSH 附件库，图和体检结果一起交给模型
路由    /dsh-video-preview/media    签名 token · HTTP Range 流式（大文件不进内存）
        /dsh-video-preview/preview  DSH 登录态 · 供侧边栏 / 回复下方的播放器
        /dsh-video-preview/subtitle 同名 .vtt / .srt · .srt 顺手转成 WebVTT · 没有就 404
        /dsh-video-preview/direct   桌面版专用 · 换直连本机的短期地址，字幕地址一起给
        /dsh-video-preview/open     POST · 用系统默认播放器打开这个文件
客户端  turnTail 槽 / documentPreviews 渲染器（可选）/ toolview 槽
```

- `lib/index.js` —— 服务端：工具 + deliverables 事件 + 流式路由 + 字幕 + 系统打开（读盘出错只断当前请求，不会带崩 DSH）
- `lib/look.js` —— look_video：取帧时间、浏览器里截帧拼图和量声音、声音 / 画面的问题、给模型的字
- `lib/probe.js` —— 读 mp4 / mov 的盒子（不解码）：编码、时长、帧率、旋转、文件头位置，手机兼容规则
- `lib/browser.js` —— 无头 Chrome / Edge（CDP 管道，闲置自动关）
- `lib/auto-present.js` —— 自动播放：挖路径、挑新文件、回合收尾前呈现（回合结束后才 append 的话，界面要重开会话才刷出来）
- `lib/client.js` —— 客户端：回复下方播放器 / 侧边栏预览 / 工具块兜底 / 同名字幕 / 系统打开 / 出错诊断（`exports.inject` 是客户端**短服务名**，写包名会一直 pending；`documentPreviews` 是可选服务，缺了也照样挂内联播放器）
- `locale/*.json`、`icon.svg` —— DSH 插件页的卡片标题、说明和图标
- `cordis.patch.yml` —— bundle patch（insert 行的 `name` 必须是完整包名，客户端按它解析 bundle）

## 测试

```sh
node test/test-routes.mjs          # 把门、Range、HEAD、读盘出错、工具的格式提示
node test/test-media-services.mjs  # 双代鉴权、同名字幕、桌面直连回环服务、系统播放器打开、FD 防替换
node test/test-client.mjs          # 三个挂载点、视频卡 / 音频条、折叠、出错诊断（含 401 / 403 分开与严格 inject）
node test/test-client-desktop.mjs  # 桌面版直连地址、直连出错退回、字幕挂成默认轨道
node test/test-auto.mjs            # 自动播放：新 / 老文件、正文优先、各种路径写法、不重复、重放不动手
node test/test-look.mjs            # look_video：手搓 mp4 测编码规则；有 Chrome / Edge 时用 test/fixtures 的样片测黑屏、单声道、没声、画面不动
node test/test-browser.mjs         # 无头浏览器并发冷启、优雅关闭、CDP 帧上限、排队取消
```

## 已验证

DSH 0.4 系列声明范围为 `>=0.4.0-0 <0.5.0-0`，保留 0.3.x 及之前的原范围。DSH 安装校验器计入预发行版；0.4.x 预发行版和正式版均不会因该声明被拦截。标准 npm peer 校验对于不同 patch 的预发行版有额外限制，出现时需跟测。声明仅是安装准入，不表示尚未发布的版本已通过实测。当前 0.4 系列实测仅限 0.4.0-alpha.1，另以 0.3.0-rc.4 / rc.5 对照。日常 CI 跟随 npm 的 `next` 标签执行真实播放回归，记录实际宿主版本。运行 `node e2e/video.mjs --dsh 0.4.0-alpha.1`，用实际 npm pack 包和临时 DSH Web 配置，以本地模拟模型调用 `play_video`，依次点击内联和侧栏播放器，检查 320×180 WebM 解码及播放进度。需要 npm 和 Chrome 或 Edge。

此前在 macOS 上用 `0.3.0-rc.1` 和 `0.2.2-rc.5` 分别安装插件，以本地模拟模型驱动真实 DSH Web 对话：`play_video` 在回复下方呈现播放器，`look_video` 返回四帧拼图；无头 Chrome 播放 WebM 样片、暂停、跳至 60% 并续播，Range 请求返回 206。此项检查未覆盖桌面壳。

通过 DSH `0.2.2-rc.5` 与 `0.2.3-alpha.3` 双版本真机启动兼容检查（安装、服务端启动、无头浏览器前端无报错），并覆盖上述自动化测试：回复下方播放器、侧边栏预览与播放、avi/wma 等不支持格式的转码提示与系统打开入口、同名字幕自动挂载（`.vtt` / `.srt` 含语言后缀，`.srt` 实时转 WebVTT）、桌面端回环直连与 Range 拖动、401 与 403 分开提示、无 `documentPreviews` 宿主降级挂载，以及 `look_video` 在无头 Chrome 下的黑帧/静音/卡帧/编码兼容检查。

参考实现：[@goodandready/dsh-image-gen](https://www.npmjs.com/package/@goodandready/dsh-image-gen)（客户端插件套路）与官方 `dsh-tool-present`（deliverables 通道）。

## 反馈

遇到问题或想要新功能，[提一个 issue](https://github.com/OrderG-X/dsh-video-preview/issues/new/choose)。报问题时写上 DSH 版本和插件版本，修起来最快。
