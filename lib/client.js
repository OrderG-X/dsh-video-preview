/**
 * dsh-video-preview 的客户端部分 —— 三处挂载，把播放器送到用户眼前：
 *
 *   conversation.chat.turnTail（链式）→ 这一轮 present 过的媒体，
 *       播放器直接渲染在最终输出正下方（主显示位，不用点任何东西）
 *   documentPreviews + sidebar.right.tab.document → 侧边栏 / 悬浮窗预览面板变播放器
 *   tool.call.toolview（key: play_video）→ 展开工具块后的小播放器（兜底）
 *
 * 视频：一套自绘控制条（VideoPlayer）走遍四种形态，不露浏览器原生控制条
 *   对话里  按真实宽高比出卡片（横屏约 236 高，竖屏约 320 高、不硬撑宽），画面下常显一行元信息；
 *           鼠标停 250ms 才静音预览，点一下从头带声音播；顶栏：侧栏 / 悬浮窗 / 放大 / 影院 / 系统打开 / 下载
 *   放大    原地撑满对话列宽（高最多 480），再点收回
 *   影院    视口级暗幕灯箱，从当前进度续播，关掉把进度写回卡片
 *   侧栏    同一套控制条停靠在画面下方，跟着 DSH 深浅主题走
 *   控制条：播放 / 时间（点一下看剩余）/ 可拖进度（带缓冲和悬停时间）/ 倍速 / 音量 / 字幕 / 画中画 / 全屏，
 *   播放中静止 2.5s 自己淡出；聚焦后 Space、←→、↑↓、M、F、C、Esc 都能用
 * 音频
 *   对话里  AudioCard：圆形播放键 + 真实波形进度条 + ±10s / 倍速 / 音量 / 循环 / 系统打开
 *   侧栏    AudioStage：居中的音频台，大波形 + 大传输键
 *   波形按需解码（点了播放或打开了侧栏，文件 ≤ 15 MB 且不太长），跟 <audio> 完全分开，解不了就退回细轨
 * 多个媒体：两个以上视频排成自适应网格（最多两列）；超过 4 个先折叠；同一时间只有一个在出声。
 * 视频旁边有同名字幕（.vtt / .srt）时自动挂上 <track>；播不了的编码可以一键交给系统播放器。
 * 配色、圆角、字体全用 DSH 自己的设计变量（--dsw-*），深浅色主题跟着宿主走。
 *
 * 走官方客户端插件机制：window.__ModuleLoader__.load({ id, factory })，
 * factory 里 apply(ctx) → ctx.slots.register(...)。
 * React 只用 createElement / useState / useEffect / useRef（测试里的假 React 也只有这四个）。
 */
window.__ModuleLoader__.load({
  id: '@orderg-x/dsh-video-preview',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    let react = null
    try { react = require('react') } catch (_) { react = null }
    if (!react) {
      // 拿不到 react 就啥也别干了，安静退出，别把宿主搞崩
      exports.apply = () => {}
      exports.inject = ['slots', 'locale']
      return module.exports
    }
    const h = react.createElement
    // react-dom 只用来把影院灯箱挂到 body 上（躲开对话区的 transform / 层叠）；拿不到就原地渲染，照样能用
    let reactDom = null
    try { reactDom = require('react-dom') } catch (_) { reactDom = null }

    // 0.4.0 起包名是 @orderg-x/dsh-video-preview（npm 上 dsh-video-preview 是别人的包）。
    // 槽位的 key / id 还用老名字：旧版装着时两份里只有一份会挂（见 apply 里的 whoServes）
    const PKG = '@orderg-x/dsh-video-preview'
    const NS = PKG
    // 反向代理挂在子路径下时按 document.baseURI 补前缀，避免请求打到代理根目录 404
    const BASE = (() => { try { const p = new URL('.', document.baseURI).pathname.replace(/^\/+/, '/'); return p.startsWith('/') && p.endsWith('/') ? p : '/' } catch { return '/' } })()
    const ROUTE_PREFIX = '/dsh-video-preview/'
    const API_PREFIX = BASE + 'dsh-video-preview/'
    /** 只给 /dsh-video-preview/* 地址补 BASE；完整 URL、空值、其它或已带前缀的地址原样返回 */
    function withBase(url) {
      if (typeof url !== 'string' || !url.startsWith(ROUTE_PREFIX)) return url
      if (BASE === '/' || url.startsWith(API_PREFIX)) return url
      return BASE + url.slice(1)
    }

    const ZH = {
      preparing: '准备播放…',
      loading: '正在载入…',
      noUrl: '拿不到播放地址',
      noPath: '拿不到文件路径',
      failed: '播放失败',
      media: '媒体',
      player: '视频播放器',
      audioPlayer: '音频播放器',
      previewTitle: '媒体预览',
      notFound: '文件找不到了，可能被移走或删掉了',
      denied: '没有权限读这个文件（只能播本机的视频、音频）',
      unauthorized: 'DSH 的登录过期了，重新登录一下再播',
      noServer: '连不上播放服务。刚装或刚更新插件的话，重启一下 DSH',
      unsupported: '不支持播放该格式',
      download: '下载',
      play: '播放',
      pause: '暂停',
      seek: '播放进度',
      more: '还有 {n} 个媒体文件',
      less: '收起',
      subtitle: '字幕',
      ccBadge: '字幕',
      openSystem: '用系统播放器打开',
      openExternally: '系统打开',
      opening: '正在打开…',
      opened: '已用系统播放器打开',
      openFailed: '没能用系统播放器打开',
      enlarge: '放大',
      shrink: '缩小',
      theater: '影院模式',
      closeTheater: '退出影院模式',
      openSidebar: '在侧栏打开',
      openFloat: '在悬浮窗打开',
      fullscreen: '全屏',
      exitFullscreen: '退出全屏',
      pip: '画中画',
      exitPip: '退出画中画',
      captionsOn: '显示字幕',
      captionsOff: '隐藏字幕',
      ccOn: '字幕已打开',
      ccOff: '字幕已关闭',
      mute: '静音',
      unmute: '取消静音',
      muted: '已静音',
      volume: '音量',
      speed: '播放速度',
      speedHint: '点按切换，按住 Shift 反向',
      back10: '后退 10 秒',
      fwd10: '前进 10 秒',
      loop: '循环播放',
      showRemaining: '点按显示剩余时间',
      showElapsed: '点按显示已播时间',
    }
    const EN = {
      preparing: 'Preparing…',
      loading: 'Loading…',
      noUrl: 'No media URL found',
      noPath: 'No file path',
      failed: 'Playback failed',
      media: 'Media',
      player: 'Video player',
      audioPlayer: 'Audio player',
      previewTitle: 'Media preview',
      notFound: 'File not found — it may have been moved or deleted',
      denied: 'Not allowed to read this file (only local video and audio)',
      unauthorized: 'Your DSH login has expired. Sign in again and retry',
      noServer: 'Cannot reach the player service. Restart DSH after installing or updating the plugin',
      unsupported: 'This format is not supported',
      download: 'Download',
      play: 'Play',
      pause: 'Pause',
      seek: 'Playback position',
      more: '{n} more media files',
      less: 'Show less',
      subtitle: 'Subtitles',
      ccBadge: 'CC',
      openSystem: 'Open in system player',
      openExternally: 'Open externally',
      opening: 'Opening…',
      opened: 'Opened in the system player',
      openFailed: 'Could not open it in the system player',
      enlarge: 'Enlarge',
      shrink: 'Shrink',
      theater: 'Theater mode',
      closeTheater: 'Exit theater mode',
      openSidebar: 'Open in sidebar',
      openFloat: 'Open in floating window',
      fullscreen: 'Full screen',
      exitFullscreen: 'Exit full screen',
      pip: 'Picture in picture',
      exitPip: 'Exit picture in picture',
      captionsOn: 'Show captions',
      captionsOff: 'Hide captions',
      ccOn: 'Captions on',
      ccOff: 'Captions off',
      mute: 'Mute',
      unmute: 'Unmute',
      muted: 'Muted',
      volume: 'Volume',
      speed: 'Playback speed',
      speedHint: 'Click to change, Shift-click to go back',
      back10: 'Back 10 seconds',
      fwd10: 'Forward 10 seconds',
      loop: 'Loop',
      showRemaining: 'Click to show time remaining',
      showElapsed: 'Click to show elapsed time',
    }

    const VIDEO_RE = /\.(mp4|m4v|mov|webm|ogv|mkv|3gp)$/i
    const AUDIO_RE = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i
    const SYSTEM_MEDIA_RE = /\.(mp4|m4v|mov|webm|ogv|mkv|3gp|avi|flv|wmv|wma|ts|mpg|mpeg|rmvb|m2ts|vob|asf|mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|aiff|ape|alac)$/i
    const FOLD_AT = 3
    const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]
    const ARATES = [1, 1.25, 1.5, 2]
    const IDLE_MS = 2500
    const PREVIEW_DELAY_MS = 250
    // 对话里视频卡的目标高度：横屏 / 竖屏 / 放大；再窄也给控制条留够地方
    const TILE_H = 236
    const TILE_H_TALL = 320
    const TILE_H_BIG = 480
    const TILE_MIN_W = 140

    // 这一页里所有播放器共用的小偏好：音量和「看剩余时间」改一处，后开的跟着走
    const prefs = { vol: 1, remain: false }

    // ── 样式：一张样式表，:hover / 过渡 / 容器查询这些内联样式做不了 ─────────────
    const FONT = 'var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif)'
    // 强调色照 DSH 自己「实心标签」的做法：底用正文色、图标用底色，深浅主题都清楚
    // （brand-primary 在深色主题里是白的，配白图标会看不见）
    const INK = 'var(--dsw-alias-label-primary, #1f1f1f)'
    const INK2 = 'var(--dsw-alias-label-secondary, rgba(128,128,128,.96))'
    const INK3 = 'var(--dsw-alias-label-tertiary, rgba(128,128,128,.78))'
    const PAPER = 'var(--dsw-alias-bg-layer-1, #fff)'
    // 画面外的底：跟主题走，浅色下不会在圆角边上露一圈黑线
    const LETTERBOX = 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.1))'
    const LINE2 = 'var(--dsw-alias-border-l2, rgba(127,127,127,.3))'
    const LINE3 = 'var(--dsw-alias-border-l3, rgba(127,127,127,.2))'
    const LINE4 = 'var(--dsw-alias-border-l4, rgba(127,127,127,.45))'
    const HOVER = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12))'
    const ERR = 'var(--dsw-alias-state-error-primary, #e5484d)'
    const R_LG = 'var(--dsw-radius-lg, 12px)'
    const R_SM = 'var(--dsw-radius-sm, 6px)'
    const RING_C = `var(--dsw-focus-ring-color, ${INK})`
    const RING = `var(--dsw-focus-ring-width, 2px) solid ${RING_C}`
    const SKEL = `var(--dsw-alias-bg-skeleton, ${LETTERBOX})`
    const EASE = 'cubic-bezier(.2,.8,.2,1)'
    // 画面上的浮层（控制条 / 顶栏）压在视频内容上，深浅主题都用一样的深色磨砂 + 白字
    const GLASS = '-webkit-backdrop-filter:blur(22px) saturate(1.8);backdrop-filter:blur(22px) saturate(1.8)'
    const THEMED_VARS = `--dvp-rail:${LINE2};--dvp-buf:${LINE4};--dvp-fill:${INK};--dvp-hover:${HOVER};--dvp-dim:${INK2};--dvp-tip-bg:${INK};--dvp-tip-ink:${PAPER}`
    const SHIMMER = 'content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,rgba(255,255,255,.12) 50%,transparent 70%);transform:translateX(-100%);animation:dvp-shimmer 1.6s ease-in-out infinite'

    const CSS = `
.dvp-list{display:flex;flex-direction:column;align-items:flex-start;gap:10px;margin:6px 0 10px}
.dvp-list.is-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,max(240px,calc(50% - 5px))),1fr));align-items:start;justify-items:start}
.dvp-list.is-grid>.dvp-acard,.dvp-list.is-grid>.is-span,.dvp-list.is-grid>.dvp-more{grid-column:1/-1}

/* ── 视频卡：画面 + 常显元信息行 ── */
.dvp-vcard{display:flex;flex-direction:column;max-width:100%;box-sizing:border-box;border-radius:${R_LG};border:.5px solid ${LINE3};background:${PAPER};overflow:hidden;container-type:inline-size;transition:width .32s ${EASE}}
.dvp-meta{display:flex;align-items:center;gap:6px;min-width:0;padding:7px 10px 7px 12px;border-top:.5px solid ${LINE3};font:12px/18px ${FONT};color:${INK3};font-variant-numeric:tabular-nums}
.dvp-meta-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${INK};font-weight:500}
.dvp-meta-dim{flex:none;white-space:nowrap}
.dvp-meta-dim+.dvp-meta-dim::before{content:"·";margin-right:6px;opacity:.7}
.dvp-chip{flex:none;padding:0 5px;border-radius:4px;box-shadow:inset 0 0 0 .5px ${LINE2};font:600 10px/16px ${FONT};letter-spacing:.04em;color:${INK2};white-space:nowrap}
@container (max-width:260px){.dvp-meta .is-size{display:none}.dvp-meta{padding-left:10px}}

/* ── 播放器本体（对话卡 / 影院 / 侧栏共用） ── */
.dvp-player{position:relative;width:100%;box-sizing:border-box;overflow:hidden;isolation:isolate;outline:none;container-type:inline-size;background:${LETTERBOX};color:#fff;font:12px/16px ${FONT};-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
.dvp-player.is-tile{min-height:124px}
.dvp-player:focus-visible{box-shadow:inset 0 0 0 2px ${RING_C}}
.dvp-screen{position:absolute;inset:0;overflow:hidden}
.dvp-screen video{display:block;width:100%;height:100%;object-fit:contain;background:transparent;cursor:pointer}
.dvp-screen video::cue{font-family:${FONT};background:rgba(0,0,0,.62);color:#fff}
.dvp-screen video::-webkit-media-text-track-container{transition:transform .22s ${EASE}}
.dvp-player:not(.is-stage).is-active:not(.is-idle):hover video::-webkit-media-text-track-container,.dvp-player:not(.is-stage).is-active:not(.is-idle):focus-within video::-webkit-media-text-track-container,.dvp-theater .dvp-player.is-active:not(.is-idle) video::-webkit-media-text-track-container,.dvp-player:not(.is-stage).is-active:not(.is-playing) video::-webkit-media-text-track-container{transform:translateY(-60px)}
@container (min-width:560px){.dvp-player:not(.is-stage).is-active:not(.is-idle):hover video::-webkit-media-text-track-container,.dvp-player:not(.is-stage).is-active:not(.is-idle):focus-within video::-webkit-media-text-track-container,.dvp-theater .dvp-player.is-active:not(.is-idle) video::-webkit-media-text-track-container,.dvp-player:not(.is-stage).is-active:not(.is-playing) video::-webkit-media-text-track-container{transform:translateY(-46px)}}
.dvp-player.is-idle,.dvp-player.is-idle video{cursor:none}
.dvp-skel{position:absolute;inset:0;background:${SKEL};overflow:hidden;pointer-events:none;transition:opacity .35s ease}
.dvp-skel::after{${SHIMMER}}
.dvp-player.is-ready .dvp-skel{opacity:0}
.dvp-player.is-ready .dvp-skel::after{animation:none}
@keyframes dvp-shimmer{to{transform:translateX(100%)}}
.dvp-cover{position:absolute;inset:0;z-index:1;cursor:pointer;outline:none}
.dvp-cover:focus-visible{box-shadow:inset 0 0 0 2px rgba(255,255,255,.9)}
.dvp-center{position:absolute;left:50%;top:50%;z-index:1;width:48px;height:48px;margin:-24px 0 0 -24px;padding-left:2px;box-sizing:border-box;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;background:rgba(20,20,22,.4);${GLASS};box-shadow:inset 0 0 0 .5px rgba(255,255,255,.22),0 6px 18px rgba(0,0,0,.16);pointer-events:none;transition:opacity .2s ease,transform .2s ${EASE},background .2s ease}
.dvp-center svg{display:block}
.dvp-player:hover .dvp-center{transform:scale(1.06);background:rgba(20,20,22,.55)}
.dvp-player.is-playing .dvp-center{opacity:0;transform:scale(.86)}
.dvp-player.is-previewing .dvp-center{opacity:1;transform:none}
.dvp-spin{position:absolute;left:50%;top:50%;z-index:1;width:26px;height:26px;margin:-13px 0 0 -13px;box-sizing:border-box;border-radius:50%;border:2px solid rgba(255,255,255,.26);border-top-color:#fff;opacity:0;pointer-events:none;animation:dvp-spin .8s linear infinite,dvp-in .2s ease .4s forwards}
@keyframes dvp-spin{to{transform:rotate(360deg)}}
@keyframes dvp-in{to{opacity:1}}
.dvp-badge{position:absolute;right:8px;bottom:8px;z-index:1;padding:1px 6px;border-radius:4px;background:rgba(0,0,0,.56);color:#fff;font:500 11px/16px ${FONT};font-variant-numeric:tabular-nums;pointer-events:none}
.dvp-peek{position:absolute;left:0;bottom:0;z-index:1;height:2px;background:rgba(255,255,255,.92);transition:width .25s linear;pointer-events:none}
.dvp-flash{position:absolute;left:50%;top:16%;z-index:3;padding:5px 12px;border-radius:999px;background:rgba(20,20,22,.6);${GLASS};color:#fff;font:600 13px/18px ${FONT};font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;animation:dvp-flash .8s ease both}
@keyframes dvp-flash{0%{opacity:0;transform:translate(-50%,4px)}15%,70%{opacity:1;transform:translate(-50%,0)}100%{opacity:0;transform:translate(-50%,0)}}

/* 顶栏：悬停 / 聚焦时浮出，播放中静止一会儿跟控制条一起淡出 */
.dvp-top{position:absolute;left:0;right:0;top:0;z-index:2;display:flex;align-items:center;justify-content:flex-end;gap:2px;padding:8px 8px 26px;background:linear-gradient(rgba(0,0,0,.46),rgba(0,0,0,0));color:#fff;pointer-events:none;opacity:0;visibility:hidden;transition:opacity .2s ease,visibility 0s linear .2s;--dvp-hover:rgba(255,255,255,.18)}
.dvp-top>*{pointer-events:auto}
.dvp-player:not(.is-idle):hover .dvp-top,.dvp-player:not(.is-idle):focus-within .dvp-top{opacity:1;visibility:visible;transition-delay:0s}

/* 控制条：画面上是一条磨砂悬浮条；窄的时候进度条单独占一行 */
.dvp-ctl{position:absolute;left:8px;right:8px;bottom:8px;z-index:2;display:flex;flex-wrap:wrap;align-items:center;column-gap:2px;padding:3px 6px;border-radius:12px;background:rgba(24,24,26,.5);${GLASS};box-shadow:inset 0 0 0 .5px rgba(255,255,255,.14),0 10px 30px rgba(0,0,0,.2);color:#fff;opacity:0;visibility:hidden;transform:translateY(4px);transition:opacity .22s ease,transform .22s ${EASE},visibility 0s linear .22s;--dvp-rail:rgba(255,255,255,.26);--dvp-buf:rgba(255,255,255,.42);--dvp-fill:#fff;--dvp-hover:rgba(255,255,255,.16);--dvp-dim:rgba(255,255,255,.78);--dvp-tip-bg:rgba(24,24,26,.9);--dvp-tip-ink:#fff}
.dvp-player.is-active:not(.is-idle):hover .dvp-ctl,.dvp-player.is-active:not(.is-idle):focus-within .dvp-ctl,.dvp-theater .dvp-player.is-active:not(.is-idle) .dvp-ctl,.dvp-player.is-active:not(.is-playing) .dvp-ctl{opacity:1;visibility:visible;transform:none;transition-delay:0s}
.dvp-ctl .dvp-scrub{order:-1;flex:1 0 100%}
.dvp-ctl-gap{flex:1}
@container (min-width:560px){.dvp-ctl{flex-wrap:nowrap;padding:4px 8px}.dvp-ctl .dvp-scrub{order:0;flex:1 1 auto;margin:0 8px}.dvp-ctl .dvp-ctl-gap{display:none}}
@container (max-width:340px){.dvp-ctl .dvp-rate,.dvp-ctl .dvp-pip,.dvp-ctl .dvp-vol-slider{display:none}}
@container (max-width:250px){.dvp-ctl{left:6px;right:6px;bottom:6px;padding:2px 4px}.dvp-ctl .dvp-cbtn{min-width:26px;height:26px;padding:0 4px}.dvp-ctime-total{display:none}.dvp-top{gap:0;padding:6px 6px 18px}.dvp-top .dvp-cbtn,.dvp-top .dvp-dl{width:24px;min-width:24px;height:24px;padding:0}}
@container (max-width:200px){.dvp-top .dvp-floatbtn{display:none}}

/* 侧栏 / 悬浮窗：控制条停靠在画面下方，跟主题走 */
.dvp-player.is-stage{display:flex;flex-direction:column;flex:1;min-height:0;height:100%;background:${PAPER};color:${INK}}
.dvp-player.is-stage .dvp-screen{position:relative;inset:auto;flex:1;min-height:0;background:${LETTERBOX}}
.dvp-player.is-stage .dvp-ctl{position:relative;left:auto;right:auto;bottom:auto;flex:none;border-radius:0;padding:6px 10px;background:${PAPER};-webkit-backdrop-filter:none;backdrop-filter:none;box-shadow:none;border-top:.5px solid ${LINE3};color:${INK};opacity:1;visibility:visible;transform:none;${THEMED_VARS}}

/* 控制按钮（控制条 / 顶栏 / 音频卡通用） */
.dvp-cbtn{flex:none;position:relative;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:28px;height:28px;padding:0 6px;box-sizing:border-box;border:none;border-radius:7px;background:transparent;color:inherit;font:500 12px/16px ${FONT};font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer;opacity:.92;transition:background .14s ease,opacity .14s ease,transform .12s ease,color .14s ease}
.dvp-cbtn svg{display:block;flex:none}
.dvp-cbtn:hover{opacity:1;background:var(--dvp-hover,${HOVER})}
.dvp-cbtn:active{transform:scale(.92)}
.dvp-cbtn:disabled{opacity:.45;cursor:default;transform:none}
.dvp-cbtn:focus-visible{outline:1.5px solid currentColor;outline-offset:-1.5px}
.dvp-cbtn.is-on{opacity:1}
.dvp-cbtn.is-on::after{content:"";position:absolute;left:50%;bottom:2px;width:12px;height:2px;margin-left:-6px;border-radius:2px;background:currentColor}
.dvp-ctime{padding:0 6px;color:var(--dvp-dim,${INK2})}
.dvp-ctime:hover{color:var(--dvp-fill,${INK})}
.dvp-rate{min-width:40px}
.dvp-dl{flex:none;width:28px;height:28px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;color:inherit;opacity:.92;transition:background .14s ease,opacity .14s ease}
.dvp-dl:hover{opacity:1;background:var(--dvp-hover,${HOVER})}
.dvp-dl:focus-visible{outline:1.5px solid currentColor;outline-offset:-1.5px}

/* 进度条：缓冲 + 已播 + 悬停时间气泡 */
.dvp-scrub{position:relative;height:18px;min-width:60px;display:flex;align-items:center;cursor:pointer;outline:none;touch-action:none}
.dvp-scrub-rail{position:absolute;left:0;right:0;height:3px;border-radius:3px;background:var(--dvp-rail);overflow:hidden;transition:height .14s ease}
.dvp-scrub-buf,.dvp-scrub-fill{position:absolute;left:0;top:0;bottom:0}
.dvp-scrub-buf{background:var(--dvp-buf)}
.dvp-scrub-fill{background:var(--dvp-fill)}
.dvp-scrub:hover .dvp-scrub-rail,.dvp-scrub.is-drag .dvp-scrub-rail,.dvp-scrub:focus-visible .dvp-scrub-rail{height:5px}
.dvp-scrub-knob{position:absolute;width:12px;height:12px;margin-left:-6px;border-radius:50%;background:var(--dvp-fill);box-shadow:0 1px 4px rgba(0,0,0,.3);transform:scale(0);transition:transform .14s ${EASE}}
.dvp-scrub:hover .dvp-scrub-knob,.dvp-scrub.is-drag .dvp-scrub-knob,.dvp-scrub:focus-visible .dvp-scrub-knob{transform:scale(1)}
.dvp-scrub:focus-visible .dvp-scrub-rail{box-shadow:0 0 0 1.5px currentColor}
.dvp-scrub-tip,.dvp-wave-tip{position:absolute;bottom:calc(100% + 4px);z-index:3;transform:translateX(-50%);padding:1px 6px;border-radius:5px;background:var(--dvp-tip-bg);color:var(--dvp-tip-ink);font:500 11px/16px ${FONT};font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none}

/* 音量：悬停 / 聚焦才展开滑条 */
.dvp-vol{flex:none;display:inline-flex;align-items:center}
.dvp-vol-slider{position:relative;width:0;height:28px;display:flex;align-items:center;overflow:hidden;opacity:0;cursor:pointer;outline:none;touch-action:none;transition:width .2s ${EASE},opacity .2s ease}
.dvp-vol:hover .dvp-vol-slider,.dvp-vol:focus-within .dvp-vol-slider{width:68px;opacity:1}
.dvp-vol-rail{position:absolute;left:6px;right:6px;height:3px;border-radius:3px;background:var(--dvp-rail);overflow:hidden}
.dvp-vol-fill{position:absolute;left:0;top:0;bottom:0;background:var(--dvp-fill)}
.dvp-vol-knob{position:absolute;width:10px;height:10px;margin-left:-5px;border-radius:50%;background:var(--dvp-fill);box-shadow:0 1px 3px rgba(0,0,0,.25)}
.dvp-vol-slider:focus-visible .dvp-vol-rail{box-shadow:0 0 0 1.5px currentColor}

/* ── 影院灯箱 ── */
.dvp-theater{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:60px 4vw 36px;box-sizing:border-box;background:rgba(10,10,12,.8);-webkit-backdrop-filter:blur(24px) saturate(1.3);backdrop-filter:blur(24px) saturate(1.3);color:#fff;font:13px/18px ${FONT};animation:dvp-fade .22s ease both;--dvp-hover:rgba(255,255,255,.16)}
.dvp-theater-head{position:absolute;left:0;right:0;top:0;display:flex;align-items:center;gap:2px;padding:12px 14px 12px 20px;pointer-events:none}
.dvp-theater-head>*{pointer-events:auto}
.dvp-theater-title{flex:1;min-width:0;display:flex;align-items:baseline;gap:10px;overflow:hidden;pointer-events:none}
.dvp-theater-title b{min-width:0;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dvp-theater-title span{flex:none;color:rgba(255,255,255,.58);font-size:12px;font-variant-numeric:tabular-nums}
.dvp-theater .dvp-hbtn{width:32px;height:32px;margin-left:8px;border-radius:50%;background:rgba(255,255,255,.12)}
.dvp-theater .dvp-hbtn:hover{background:rgba(255,255,255,.22)}
.dvp-theater-stage{position:relative;width:min(100%,1680px,calc((100vh - 112px) * var(--dvp-ar,1.7778)));border-radius:${R_LG};overflow:hidden;box-shadow:0 30px 90px rgba(0,0,0,.55),0 0 0 .5px rgba(255,255,255,.08);animation:dvp-zoom .28s ${EASE} both}
.dvp-theater-stage .dvp-player{aspect-ratio:var(--dvp-ar,1.7778);background:#000}
@keyframes dvp-fade{from{opacity:0}}
@keyframes dvp-zoom{from{opacity:0;transform:scale(.97)}}

/* ── 音频卡 ── */
.dvp-acard,.dvp-astage{${THEMED_VARS}}
.dvp-acard{position:relative;display:flex;align-items:flex-start;gap:12px;width:min(460px,100%);box-sizing:border-box;padding:12px 10px 8px 12px;border-radius:${R_LG};border:.5px solid ${LINE3};background:${PAPER};color:${INK};font:12px/16px ${FONT};outline:none;container-type:inline-size;transition:border-color .2s ease,box-shadow .2s ease}
.dvp-acard:focus-visible{box-shadow:0 0 0 2px ${RING_C}}
.dvp-acard.is-playing{border-color:${LINE2}}
.dvp-alead{flex:none;display:flex;flex-direction:column;align-items:center;gap:6px;padding-top:2px}
.dvp-abtn{position:relative;flex:none;width:40px;height:40px;padding:0;border:none;border-radius:50%;display:flex;align-items:center;justify-content:center;background:${INK};color:${PAPER};cursor:pointer;transition:transform .14s ${EASE},opacity .14s ease}
.dvp-abtn svg{display:block}
.dvp-abtn:not(.is-playing) svg{margin-left:2px}
.dvp-abtn:hover{opacity:.88}
.dvp-abtn:active{transform:scale(.93)}
.dvp-abtn:focus-visible{outline:${RING};outline-offset:3px}
.dvp-abtn::before{content:"";position:absolute;inset:-5px;border-radius:50%;box-shadow:0 0 0 1.5px ${INK};opacity:0;pointer-events:none}
.dvp-abtn.is-playing::before{animation:dvp-ring 2.6s ease-out infinite}
@keyframes dvp-ring{0%{opacity:.32;transform:scale(.9)}80%,100%{opacity:0;transform:scale(1.22)}}
.dvp-abtn.is-big{width:56px;height:56px}
.dvp-afmt{font:600 9px/12px ${FONT};letter-spacing:.06em;color:${INK3}}
.dvp-amain{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.dvp-ahead{display:flex;align-items:baseline;gap:8px;min-width:0;padding-right:2px}
.dvp-aname{flex:1;min-width:0;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dvp-asize{flex:none;color:${INK3};font-variant-numeric:tabular-nums}
.dvp-atime{flex:none;margin:0 -3px;padding:0 3px;border:none;border-radius:4px;background:transparent;color:${INK2};font:12px/16px ${FONT};font-variant-numeric:tabular-nums;cursor:pointer;transition:color .14s ease,background .14s ease}
.dvp-atime:hover{color:${INK};background:${HOVER}}
.dvp-atime:focus-visible{outline:${RING}}
.dvp-aaux,.dvp-saux{display:flex;align-items:center;color:${INK3}}
.dvp-aaux{margin-left:-6px}
.dvp-aaux .dvp-cbtn,.dvp-aaux .dvp-dl{min-width:26px;width:auto;height:26px;padding:0 5px}
.dvp-aaux .dvp-cbtn:hover,.dvp-saux .dvp-cbtn:hover,.dvp-aaux .dvp-dl:hover,.dvp-saux .dvp-dl:hover,.dvp-aaux .is-on,.dvp-saux .is-on{color:${INK}}
@container (max-width:340px){.dvp-acard .dvp-asize,.dvp-aaux .dvp-vol-slider,.dvp-aaux .dvp-floatbtn{display:none}}
@container (max-width:280px){.dvp-aaux [data-k="back"],.dvp-aaux [data-k="fwd"]{display:none}}

/* 波形进度条：解出来是真实峰值柱，解不出来是细轨 */
.dvp-wave{position:relative;height:32px;display:flex;align-items:center;cursor:pointer;outline:none;touch-action:none}
.dvp-wave.is-big{height:60px}
.dvp-wave-bars{position:absolute;inset:0;display:flex;align-items:center;gap:2px;pointer-events:none}
.dvp-wave.is-big .dvp-wave-bars{gap:3px}
.dvp-wave-bars i{flex:1 1 0;min-width:1px;border-radius:2px;background:currentColor;animation:dvp-grow .5s ${EASE} both}
.dvp-wave-base{color:var(--dvp-rail);color:color-mix(in srgb,${INK} 22%,transparent)}
.dvp-wave-played{color:var(--dvp-fill)}
@keyframes dvp-grow{from{transform:scaleY(.1);opacity:0}}
.dvp-wave .dvp-rail{position:absolute;left:0;right:0;height:3px;border-radius:3px;background:var(--dvp-rail)}
.dvp-wave .dvp-fill{position:absolute;left:0;height:3px;border-radius:3px;background:var(--dvp-fill)}
.dvp-wave .dvp-knob{position:absolute;top:50%;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:var(--dvp-fill);opacity:0;transition:opacity .14s ease;pointer-events:none}
.dvp-wave:not(.is-flat) .dvp-knob{top:10%;width:2px;height:80%;margin:0 0 0 -1px;border-radius:1px}
.dvp-wave:hover .dvp-knob,.dvp-wave:focus-visible .dvp-knob,.dvp-wave.is-drag .dvp-knob{opacity:1}
.dvp-wave:focus-visible{outline:${RING};outline-offset:3px;border-radius:4px}
.dvp-wave-line{position:absolute;top:4px;bottom:4px;width:1px;background:var(--dvp-fill);opacity:.35;pointer-events:none}

/* ── 侧栏 / 悬浮窗 ── */
.dvp-pane{width:100%;height:100%;box-sizing:border-box;display:flex;flex-direction:column;background:${PAPER};color:${INK};font:12px/18px ${FONT}}
.dvp-pane.is-msg{align-items:center;justify-content:center;gap:14px;padding:24px}
.dvp-pane-text{margin:0;color:${INK2};font:13px/20px ${FONT};text-align:center}
.dvp-pane-skel{position:relative;width:min(420px,80%);aspect-ratio:16/9;border-radius:${R_LG};background:${SKEL};overflow:hidden}
.dvp-pane-skel::after{${SHIMMER}}
.dvp-pbar{flex:none;display:flex;align-items:center;gap:8px;min-height:40px;padding:6px 8px 6px 14px;box-sizing:border-box;border-top:.5px solid ${LINE3};background:${PAPER};font:12px/18px ${FONT};color:${INK3};font-variant-numeric:tabular-nums;--dvp-hover:${HOVER}}
.dvp-pbar .dvp-dl{color:${INK2}}
.dvp-astage{flex:1;min-height:0;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:20px;padding:28px 24px 24px;overflow:auto;outline:none;color:${INK};font:13px/18px ${FONT}}
.dvp-astage:focus-visible{box-shadow:inset 0 0 0 2px ${RING_C}}
.dvp-disc{position:relative;flex:none;width:128px;height:128px;margin-top:auto;border-radius:50%;display:flex;align-items:center;justify-content:center;background:${LETTERBOX};box-shadow:inset 0 0 0 .5px ${LINE3};color:${INK2}}
.dvp-disc::after{content:"";position:absolute;inset:18px;border-radius:50%;box-shadow:inset 0 0 0 .5px ${LINE3};pointer-events:none}
.dvp-disc.is-playing{animation:dvp-glow 3s ease-out infinite}
@keyframes dvp-glow{0%{box-shadow:inset 0 0 0 .5px ${LINE3},0 0 0 0 rgba(127,127,127,.2)}70%,100%{box-shadow:inset 0 0 0 .5px ${LINE3},0 0 0 18px rgba(127,127,127,0)}}
.dvp-disc-core{position:relative;z-index:1;width:64px;height:64px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:${PAPER};box-shadow:inset 0 0 0 .5px ${LINE3},0 1px 2px rgba(0,0,0,.06)}
.dvp-stitle{max-width:100%;min-width:0;text-align:center}
.dvp-stitle b{display:block;font:600 15px/22px ${FONT};overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dvp-stags{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:6px;color:${INK3};font-size:12px;font-variant-numeric:tabular-nums}
.dvp-swave{width:min(560px,100%)}
.dvp-stimes{display:flex;align-items:center;justify-content:space-between;margin-top:6px;color:${INK3};font:12px/16px ${FONT};font-variant-numeric:tabular-nums}
.dvp-strans{display:flex;align-items:center;justify-content:center;gap:18px}
.dvp-strans .dvp-cbtn{width:40px;height:40px;border-radius:50%;color:${INK2}}
.dvp-saux{justify-content:center;flex-wrap:wrap;gap:2px;margin-bottom:auto}

/* ── 提示卡 / 出错卡 / 工具块 ── */
.dvp-note{width:340px;max-width:100%;box-sizing:border-box;padding:10px 12px;border-radius:${R_LG};border:.5px solid ${LINE3};background:${PAPER};font:12px/18px ${FONT};color:${INK2}}
.dvp-note b{display:block;font-weight:500;color:${INK};overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dvp-err{color:${ERR}}
.dvp-pre{display:block;white-space:pre-wrap;word-break:break-word}
.dvp-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px}
.dvp-actions .dvp-open,.dvp-actions .dvp-tip{margin:0}
.dvp-more{display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border-radius:999px;border:.5px solid ${LINE3};background:transparent;color:${INK2};font:12px/18px ${FONT};cursor:pointer;transition:background .12s ease,color .12s ease}
.dvp-more:hover{background:${HOVER};color:${INK}}
/* 「用系统播放器打开」：出错卡里是实心大按钮；侧栏底栏是小幽灵按钮 */
.dvp-open{display:inline-flex;align-items:center;gap:6px;margin-top:8px;padding:5px 12px;border:none;border-radius:${R_SM};background:${INK};color:${PAPER};font:500 12px/18px ${FONT};cursor:pointer;transition:opacity .12s ease,transform .12s ease,background .12s ease,color .12s ease}
.dvp-open:hover{opacity:.88}
.dvp-open:active{transform:scale(.98)}
.dvp-open:disabled{opacity:.55;cursor:default}
.dvp-open:focus-visible{outline:${RING};outline-offset:2px}
.dvp-open.is-bar{margin-top:0;padding:2px 10px;background:transparent;color:${INK2};box-shadow:inset 0 0 0 .5px ${LINE2};font-weight:400}
.dvp-open.is-bar:hover{opacity:1;background:${HOVER};color:${INK}}
.dvp-tip{display:inline-block;margin-top:8px;margin-left:8px;font:12px/18px ${FONT};color:${INK2}}
.dvp-tip.is-bar{margin-top:0;color:${INK3}}
.dvp-tip.is-err{color:${ERR}}
.dvp-tipwrap{position:relative;display:inline-flex;flex:none}
.dvp-tip.is-float{position:absolute;right:0;top:calc(100% + 6px);z-index:5;margin:0;width:max-content;max-width:240px;padding:4px 8px;border-radius:7px;background:${INK};color:${PAPER};font:500 11px/16px ${FONT};white-space:normal;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.18);animation:dvp-fade .16s ease both}
.dvp-tip.is-float.is-up{top:auto;bottom:calc(100% + 6px)}
.dvp-tip.is-float.is-err{background:${ERR};color:#fff}

@media (prefers-reduced-motion:reduce){
.dvp-vcard,.dvp-center,.dvp-ctl,.dvp-top,.dvp-skel,.dvp-vol-slider,.dvp-peek,.dvp-scrub-rail,.dvp-scrub-knob{transition:none!important}
.dvp-skel::after,.dvp-pane-skel::after,.dvp-abtn::before,.dvp-disc,.dvp-wave-bars i,.dvp-theater,.dvp-theater-stage,.dvp-flash,.dvp-tip.is-float{animation:none!important}
.dvp-spin{animation-duration:2s,.2s}
.dvp-screen video::-webkit-media-text-track-container{transition:none!important}
}
`
    function ensureStyle() {
      try {
        if (typeof document === 'undefined') return
        const had = document.getElementById('dsh-video-preview-style')
        // 插件热更新后旧样式表还在：内容不一样就换掉，别让新结构配旧样式
        if (had) { if (had.textContent !== CSS) had.textContent = CSS; return }
        const el = document.createElement('style')
        el.id = 'dsh-video-preview-style'
        el.textContent = CSS
        document.head.appendChild(el)
      } catch (_) { /* 样式挂不上也别影响播放 */ }
    }

    // ── 小工具 ────────────────────────────────────────────────────────────────

    const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
    const pct = (x) => Math.round(clamp(x, 0, 1) * 10000) / 100 + '%'
    /** 悬停时间气泡的位置：贴边时别冒出去 */
    const tipLeft = (x) => `clamp(20px, ${pct(x)}, calc(100% - 20px))`
    const hasDoc = () => typeof document !== 'undefined' && !!document
    const isControl = (n) => !!(n && n.tagName && /^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/i.test(n.tagName))
    const stop = (e) => { if (e && typeof e.stopPropagation === 'function') e.stopPropagation() }
    function playEl(el) {
      try {
        const p = el.play()
        if (p && typeof p.catch === 'function') p.catch(() => {})
      } catch (_) { /* 播不了交给 onError */ }
    }

    function fmtTime(sec) {
      if (!isFinite(sec) || sec < 0) return ''
      const s = Math.floor(sec)
      const hh = Math.floor(s / 3600)
      const mm = Math.floor((s % 3600) / 60)
      const ss = String(s % 60).padStart(2, '0')
      return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`
    }

    /** 总时长四舍五入；不到 1 秒的显示 0:01，不显示 0:00 */
    function fmtTotal(sec) {
      return sec > 0 && isFinite(sec) ? fmtTime(Math.max(1, Math.round(sec))) : ''
    }

    const fmtRate = (r) => String(r) + '×'

    function fmtSize(n) {
      if (!(n > 0)) return ''
      if (n >= 1 << 30) return (n / (1 << 30)).toFixed(2) + ' GB'
      if (n >= 1 << 20) return (n / (1 << 20)).toFixed(1) + ' MB'
      return Math.max(1, Math.round(n / 1024)) + ' KB'
    }

    /** 扩展名微标：a.mp4 → MP4 */
    function extOf(s) {
      const m = String(s || '').match(/\.([A-Za-z0-9]{1,5})$/)
      return m ? m[1].toUpperCase() : ''
    }

    const isPrimaryDown = (e) => !(e && e.pointerType === 'mouse' && typeof e.button === 'number' && e.button !== 0)
    const isAbsPath = (p) => /^(\/|\\\\|[A-Za-z]:[\\/])/.test(p)

    function statusReason(r) {
      // 宿主在插件之前就把请求挡了（没带插件自己的头）：401 = 登录过期，403 = 没权限，
      // 这两种以前都被当成「连不上播放服务」，让人白重启
      if (r.status === 401) return 'unauthorized'
      if (r.status === 403) return 'denied'
      if (!r.headers.get('x-dsh-video-preview')) return 'noServer'
      if (r.status === 404) return 'notFound'
      return r.ok ? '' : 'failed'
    }

    /** 播放器出错时问一下服务端到底怎么了：文件没了 / 没权限 / 服务没起 / 编码不支持 */
    function diagnose(url) {
      return fetch(url, { method: 'HEAD', credentials: 'same-origin', cache: 'no-store' })
        .then((r) => statusReason(r) || 'unsupported')
        .catch(() => 'noServer')
    }

    /** 卡片一出来就 HEAD 一下：拿文件大小，文件已经没了也能马上说 */
    function probe(url) {
      return fetch(url, { method: 'HEAD', credentials: 'same-origin', cache: 'no-store' })
        .then((r) => ({
          reason: statusReason(r),
          // 插件自己的头优先：Content-Length 可能被宿主的中间件拿掉
          size: Number(r.headers.get('x-dsh-video-size')) || Number(r.headers.get('content-length')) || 0,
        }))
        .catch(() => ({ reason: '', size: 0 }))
    }

    function pathOfUrl(url) {
      try { return new URL(url, location.href).searchParams.get('p') || '' } catch (_) { return '' }
    }

    // DSH 桌面版的页面在 dsh-app:// 下，媒体请求经它转发；Chromium 认定这种非 http 的来源不能跳转，
    // 进度条一拖就弹回去。桌面版下先问服务端要一个直连本机的地址，拿不到就照旧走转发。
    const VIA_SHELL = (() => { try { return !/^https?:$/.test(new URL(location.href).protocol) } catch (_) { return false } })()
    const DIRECT_CACHE_MS = 5 * 60 * 1000
    const directs = new Map()

    /**
     * 桌面版：问 /direct 要直连地址。返回 { src, subtitle }（拿不到返回 null）：
     * subtitle 是同源 / 回环直连的 VTT 字幕地址，空串 = 没有同名字幕。
     */
    function directInfo(url) {
      const p = pathOfUrl(url)
      if (!VIA_SHELL || !p || !/\/dsh-video-preview\/(media|preview)\?/.test(url)) return Promise.resolve(null)
      const cached = directs.get(p)
      if (cached && Date.now() - cached.at < DIRECT_CACHE_MS) return cached.promise
      const promise = fetch(withBase('/dsh-video-preview/direct?p=' + encodeURIComponent(p)), { credentials: 'same-origin', cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (j && typeof j.src === 'string' && j.src
          ? { src: j.src, subtitle: typeof j.subtitle === 'string' ? j.subtitle : '' }
          : null))
        .catch(() => null)
        .then((res) => {
          if (!res) directs.delete(p)
          return res
        })
      directs.set(p, { promise, at: Date.now() })
      return promise
    }

    /** 这个地址跟页面是不是不同源（回环直连的字幕就是） */
    function isCrossOrigin(u) {
      try { return new URL(u, location.href).origin !== new URL(location.href).origin } catch (_) { return false }
    }

    /**
     * 播放器的 src：桌面版换成直连地址，拿到之前先不给 src（免得先按转发地址加载一遍）。
     * 返回 [src, fallback, info]：直连地址出错时调 fallback() 退回原地址，退过了就返回 false；
     * info = { direct, sub }（sub 是 /direct 顺手带回来的字幕地址）。
     */
    function usePlayable(url) {
      const [s, setS] = react.useState({ url, src: VIA_SHELL ? '' : url, direct: false, sub: '' })
      react.useEffect(() => {
        if (!VIA_SHELL) return
        let alive = true
        setS({ url, src: '', direct: false, sub: '' })
        directInfo(url).then((d) => {
          if (alive) setS({ url, src: (d && d.src) || url, direct: !!(d && d.src), sub: (d && d.subtitle) || '' })
        })
        return () => { alive = false }
      }, [url])
      const fresh = s.url === url
      const src = fresh ? s.src : (VIA_SHELL ? '' : url)
      const fallback = () => {
        if (!fresh || !s.direct) return false
        directs.delete(pathOfUrl(url))
        setS({ url, src: url, direct: false, sub: '' })
        return true
      }
      // pending：桌面版还在等 /direct 的回话（这时候别去探字幕，答案就在那个回话里）
      return [src, fallback, { direct: fresh && s.direct, sub: fresh ? s.sub : '', pending: fresh && !s.src }]
    }

    /**
     * 同名字幕（视频旁边那个 .vtt / .srt）：有就自动挂 <track>，没有就当没这回事。
     *   桌面直连：/direct 已经把字幕地址带回来了（空串 = 没有），直接用，不另外探
     *   其它情况：按 p 静默探一次 HEAD /subtitle，200 才挂，404 / 出错都不出声
     * 返回 { src, cross }：cross 为真时 <video> 要带 crossOrigin="anonymous"，
     * 不带的话跨源字幕会被浏览器拦掉；没字幕时一律不加，免得影响播放。
     */
    function useSubtitle(url, info, want) {
      const pending = !!(info && info.pending)
      const given = (info && info.sub) || ''
      const [s, setS] = react.useState({ url: '', src: '', cross: false })
      react.useEffect(() => {
        setS({ url, src: '', cross: false })
        if (!want || given || pending) return
        const p = pathOfUrl(url)
        if (!p) return
        let alive = true
        const sub = withBase('/dsh-video-preview/subtitle?p=' + encodeURIComponent(p))
        fetch(sub, { method: 'HEAD', credentials: 'same-origin', cache: 'no-store' })
          .then((r) => { if (alive && r.status === 200) setS({ url, src: sub, cross: false }) })
          .catch(() => { /* 探不到就当没有，不报错 */ })
        return () => { alive = false }
      }, [url, want, pending, given])
      if (!want) return { src: '', cross: false }
      if (given) return { src: given, cross: isCrossOrigin(given) }
      return s.url === url ? s : { src: '', cross: false }
    }

    /** 「用系统播放器打开」：交给电脑的默认播放器。返回 ''（成功）或要显示的原因 */
    function openExternally(path) {
      if (!path) return Promise.resolve('noPath')
      return fetch(withBase('/dsh-video-preview/open'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      })
        .then((r) => {
          const readText = typeof r.text === 'function'
            ? r.text().catch(() => '')
            : typeof r.json === 'function'
              ? r.json().then((j) => JSON.stringify(j)).catch(() => '')
              : Promise.resolve('')
          return readText.then((raw) => {
            let j = null
            if (raw) { try { j = JSON.parse(raw) } catch (_) { /* 纯文本兜底 */ } }
            if (j && j.ok) return ''
            if (r.ok) return ''
            if (r.status === 401) return 'unauthorized'
            if (r.status === 404) return 'notFound'
            if (j && j.error) return String(j.error)
            if (r.status === 403) return 'denied'
            const txt = String(raw || '').trim()
            return txt ? txt.slice(0, 120) : 'failed'
          })
        })
        .catch(() => 'noServer')
    }

    /** 同一时间只让一个出声：带声音开播或取消静音时把别的停掉（静音预览不算） */
    function solo(el) {
      try {
        if (!el || el.muted || el.volume === 0 || typeof document === 'undefined') return
        document.querySelectorAll('.dvp-media').forEach((m) => { if (m !== el && !m.paused && !m.muted && m.volume !== 0) m.pause() })
      } catch (_) { /* ignore */ }
    }

    // ── DSH 侧栏 / 悬浮窗：地址拼法照 @deepseek-ai/dsh-util-workspace-path ─────────

    function encodeSegment(seg) { return encodeURIComponent(seg).replace(/%3A/gi, ':') }
    function paneFileAddress(p, sessionId) {
      const raw = String(p)
      // 只有 Windows 盘符或 UNC 路径才把反斜杠视作目录分隔符，POSIX 文件名里的字面反斜杠保留原样
      const normalized = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(raw) ? raw.replace(/\\/g, '/') : raw
      // Modern document preview claims file/session/<id>/<path>, not file/absolute/.
      // Keep the leading slash(es): session/<id>//tmp and session/<id>///server are distinct.
      if (sessionId) return 'dsh-resource://file/session/' + encodeSegment(sessionId) + '/' + normalized.split('/').map(encodeSegment).join('/')
      const unc = normalized.startsWith('//')
      const abs = normalized.replace(/^\/+/, '')
      return 'dsh-resource://file/absolute/' + (unc ? '/' : '') + abs.split('/').map(encodeSegment).join('/')
    }

    /** 侧栏服务有 openResource 才给「在侧栏 / 悬浮窗打开」；打开失败（没有当前会话之类）就当没点 */
    function paneOf(dvp) {
      try { return dvp && typeof dvp.sidebar === 'function' ? dvp.sidebar() : null } catch (_) { return null }
    }
    function openInPane(dvp, path, destination) {
      const sb = paneOf(dvp)
      if (!sb || !path || !isAbsPath(path)) return false
      try {
        const mounted = sb.mounted
        let sessionId
        if (mounted && typeof mounted.getSnapshot === 'function') {
          sessionId = mounted.getSnapshot()
          if (typeof sessionId !== 'string' || !sessionId) return false
        }
        const r = sb.openResource(paneFileAddress(path, sessionId), { destination })
        if (r && typeof r.catch === 'function') r.catch(() => {})
        return true
      } catch (_) { return false }
    }

    // ── 图标：16 格，线条为主，跟 DSH 的细线图标一个调子 ─────────────────────────

    function rr(x, y, w, hh, r) {
      return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${hh - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1 -${r} -${r}v-${hh - 2 * r}a${r} ${r} 0 0 1 ${r} -${r}z`
    }
    const SPEAKER = 'M2 6.1c0-.3.2-.5.5-.5h2.1L7.4 3.2c.3-.3.8-.1.8.4v8.8c0 .5-.5.7-.8.4L4.6 10.4H2.5c-.3 0-.5-.2-.5-.5z'
    const I = {
      play: [['f', 'M5 3.2v9.6c0 .5.6.8 1 .5l7.2-4.8c.4-.3.4-.8 0-1L6 2.7c-.4-.3-1 0-1 .5z']],
      pause: [['f', 'M4.6 2.8h2.1c.3 0 .5.2.5.5v9.4c0 .3-.2.5-.5.5H4.6c-.3 0-.5-.2-.5-.5V3.3c0-.3.2-.5.5-.5zM9.3 2.8h2.1c.3 0 .5.2.5.5v9.4c0 .3-.2.5-.5.5H9.3c-.3 0-.5-.2-.5-.5V3.3c0-.3.2-.5.5-.5z']],
      dl: [['f', 'M7.25 2h1.5v6.4l2.2-2.2 1.06 1.06L8 11.27 3.99 7.26l1.06-1.06 2.2 2.2zM3 12.5h10V14H3z']],
      vol: [['f', SPEAKER], ['s', 'M10.4 5.9a3 3 0 0 1 0 4.2'], ['s', 'M12.3 4.1a5.6 5.6 0 0 1 0 7.8']],
      volLow: [['f', SPEAKER], ['s', 'M10.4 5.9a3 3 0 0 1 0 4.2']],
      mute: [['f', SPEAKER], ['s', 'M10.8 6.2l3.4 3.6M14.2 6.2l-3.4 3.6']],
      cc: [['s', rr(1.5, 3.25, 13, 9.5, 2)], ['s', 'M6.8 6.9a1.5 1.5 0 1 0 0 2.2'], ['s', 'M11.2 6.9a1.5 1.5 0 1 0 0 2.2']],
      pip: [['s', rr(1.5, 3, 13, 10, 2)], ['f', rr(8, 7.5, 5, 3.5, 1)]],
      fs: [['s', 'M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10']],
      fsExit: [['s', 'M6 2.5V5a1 1 0 0 1-1 1H2.5M13.5 6H11a1 1 0 0 1-1-1V2.5M10 13.5V11a1 1 0 0 1 1-1h2.5M2.5 10H5a1 1 0 0 1 1 1v2.5']],
      expand: [['s', 'M9.5 2.5h4v4M13.5 2.5L9.2 6.8M6.5 13.5h-4v-4M2.5 13.5l4.3-4.3']],
      shrink: [['s', 'M13.2 6.8H9.2V2.8M9.2 6.8l4.3-4.3M2.8 9.2h4v4M6.8 9.2l-4.3 4.3']],
      theater: [['s', rr(1.5, 2.5, 13, 9, 1.5)], ['s', 'M5.5 14h5']],
      sidebar: [['s', rr(1.5, 2.5, 13, 11, 2)], ['s', 'M10 2.5v11']],
      float: [['s', 'M5.5 5.5V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2'], ['s', rr(2.5, 5.5, 8, 8, 1.2)]],
      ext: [['s', 'M9.5 2.5h4v4M13.5 2.5L8 8'], ['s', 'M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3']],
      close: [['s', 'M4 4l8 8M12 4l-8 8']],
      back: [['s', 'M3.2 8a4.8 4.8 0 1 0 1.41-3.39'], ['s', 'M4.6 1.9v2.7h2.7'], ['t', '10']],
      fwd: [['s', 'M12.8 8a4.8 4.8 0 1 1-1.41-3.39'], ['s', 'M11.4 1.9v2.7H8.7'], ['t', '10']],
      loop: [['s', 'M2.5 7.5V7A2.5 2.5 0 0 1 5 4.5h8'], ['s', 'M11 2.5l2 2-2 2'], ['s', 'M13.5 8.5V9a2.5 2.5 0 0 1-2.5 2.5H3'], ['s', 'M5 13.5l-2-2 2-2']],
      note: [['f', 'M5.9 3.7l7.6-2v2.3l-7.6 2z'], ['f', 'M5.9 4.6h1.3v7H5.9zM12.2 2.6h1.3v7.3h-1.3z'], ['f', 'M7.2 11.5a2 1.65 0 1 1-4 0a2 1.65 0 1 1 4 0zM13.5 9.8a2 1.65 0 1 1-4 0a2 1.65 0 1 1 4 0z']],
    }
    /** parts：['f', 填充路径] / ['s', 描边路径] / ['t', 图标里的小字] */
    function ico(parts, size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' },
        parts.map((p, i) => (p[0] === 't'
          ? h('text', { key: i, x: 8, y: 10.1, textAnchor: 'middle', fontSize: 4.6, fontWeight: 700, fill: 'currentColor', fontFamily: 'system-ui, sans-serif' }, p[1])
          : p[0] === 's'
            ? h('path', { key: i, d: p[1], fill: 'none', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' })
            : h('path', { key: i, d: p[1], fill: 'currentColor' }))))
    }

    /** 统一的图标按钮：标题里带快捷键，自己说明自己 */
    function btn(o) {
      return h('button', {
        type: 'button',
        className: 'dvp-cbtn' + (o.cls ? ' ' + o.cls : '') + (o.on ? ' is-on' : ''),
        'data-k': o.k,
        title: o.kbd ? `${o.label} (${o.kbd})` : o.label,
        'aria-label': o.label,
        'aria-keyshortcuts': o.kbd || undefined,
        'aria-pressed': o.pressed === undefined ? undefined : !!o.pressed,
        disabled: o.disabled,
        onClick: (e) => { stop(e); o.onClick(e) },
      }, o.icon ? ico(o.icon, o.size || 16) : null, o.text ? h('span', null, o.text) : null)
    }

    function DownloadLink(props) {
      return h('a', {
        className: 'dvp-dl', href: props.url, download: props.name || 'media', 'data-k': 'download',
        title: props.title, 'aria-label': props.title,
        onClick: stop,
      }, ico(I.dl, 15))
    }

    // ── 拖动条通用：指针位置 → 0..1，拖动时把指针抓住 ─────────────────────────────

    function ratioIn(e, pad) {
      try {
        const r = e.currentTarget.getBoundingClientRect()
        const p = pad || 0
        const w = r.width - 2 * p
        return w > 0 ? clamp((e.clientX - r.left - p) / w, 0, 1) : 0
      } catch (_) { return 0 }
    }
    function capture(e) { try { e.currentTarget.setPointerCapture(e.pointerId) } catch (_) { /* ignore */ } }
    function release(e) { try { e.currentTarget.releasePointerCapture(e.pointerId) } catch (_) { /* ignore */ } }

    /** 音量：喇叭按钮 + 悬停 / 聚焦才展开的滑条（视频控制条、音频卡、音频台共用） */
    function volumeCtl(o) {
      const level = o.muted ? 0 : clamp(o.vol, 0, 1)
      const t = o.t
      return h('div', { className: 'dvp-vol' },
        btn({
          k: 'mute', icon: level === 0 ? I.mute : level < 0.5 ? I.volLow : I.vol,
          label: o.muted || level === 0 ? tr(t, 'unmute') : tr(t, 'mute'), kbd: 'M', onClick: o.onMute,
        }),
        h('div', {
          className: 'dvp-vol-slider', role: 'slider', tabIndex: 0, 'data-k': 'volume',
          'aria-label': tr(t, 'volume'), 'aria-valuemin': 0, 'aria-valuemax': 100,
          'aria-valuenow': Math.round(level * 100), 'aria-valuetext': Math.round(level * 100) + '%',
          onPointerDown: (e) => { if (!isPrimaryDown(e)) return; stop(e); capture(e); o.onSet(ratioIn(e, 6)) },
          onPointerMove: (e) => { if (e.buttons & 1) o.onSet(ratioIn(e, 6)) },
          onPointerUp: release,
          onLostPointerCapture: () => {},
          onClick: stop,
          onKeyDown: (e) => {
            const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.1 : 0
            if (!d) return
            e.preventDefault()
            stop(e)
            o.onSet(level + d)
          },
        },
          h('span', { className: 'dvp-vol-rail' }, h('span', { className: 'dvp-vol-fill', style: { width: pct(level) } })),
          h('span', { className: 'dvp-vol-knob', style: { left: `calc(6px + (100% - 12px) * ${level})` } })))
    }

    // ── 波形：按需解码，最多缓 16 条 ─────────────────────────────────────────────

    const WAVE_MAX_BYTES = 15 * 1024 * 1024
    // decodeAudioData 先按原采样率整段解成 PCM 再重采样，太长的文件（哪怕不到 15 MB）内存吃不消
    const WAVE_MAX_SEC = 8 * 60
    const WAVE_BARS = 64
    const WAVE_KEEP = 16
    const waves = new Map()

    function waveGet(url) {
      if (!url || !waves.has(url)) return null
      const peaks = waves.get(url)
      waves.delete(url)
      waves.set(url, peaks)
      return peaks
    }
    function wavePut(url, peaks) {
      waves.delete(url)
      waves.set(url, peaks)
      while (waves.size > WAVE_KEEP) waves.delete(waves.keys().next().value)
    }
    function waveCtor() {
      const scopes = [typeof window !== 'undefined' ? window : null, typeof globalThis !== 'undefined' ? globalThis : null]
      for (const g of scopes) {
        const C = g && (g.OfflineAudioContext || g.webkitOfflineAudioContext)
        if (typeof C === 'function') return { C, offline: true }
      }
      for (const g of scopes) {
        const C = g && (g.AudioContext || g.webkitAudioContext)
        if (typeof C === 'function') return { C, offline: false }
      }
      return null
    }
    function waveAllowed(size, dur) {
      return size > 0 && size <= WAVE_MAX_BYTES && dur > 0 && dur <= WAVE_MAX_SEC && typeof fetch === 'function' && !!waveCtor()
    }
    function decodeAudio(ctor, buf) {
      return new Promise((resolve, reject) => {
        let ac = null
        // 离线上下文按 8 kHz 解：画波形够用，内存只要原来的几分之一
        try { ac = ctor.offline ? new ctor.C(1, 1, 8000) : new ctor.C() } catch (e) { reject(e); return }
        let settled = false
        const end = () => {
          if (ctor.offline || !ac || typeof ac.close !== 'function') return
          try { const p = ac.close(); if (p && p.catch) p.catch(() => {}) } catch (_) { /* ignore */ }
        }
        const ok = (x) => { if (settled) return; settled = true; end(); resolve(x) }
        const bad = (e) => { if (settled) return; settled = true; end(); reject(e || new Error('decode')) }
        try {
          const p = ac.decodeAudioData(buf, ok, bad)
          if (p && typeof p.then === 'function') p.then(ok, bad)
        } catch (e) { bad(e) }
      })
    }
    /** 解出来的声音 → n 根 0..1 的柱子（RMS 为主、峰值为辅，轮廓更稳） */
    function peaksOf(ab, n) {
      const chs = Math.max(1, Math.min(2, (ab && ab.numberOfChannels) || 1))
      const data = []
      for (let c = 0; c < chs; c++) {
        const d = ab.getChannelData(c)
        if (d && d.length) data.push(d)
      }
      const len = data.length ? data[0].length : 0
      if (!len) return null
      const raw = new Array(n)
      let max = 0
      for (let i = 0; i < n; i++) {
        const a = Math.floor((i * len) / n)
        const b = Math.max(a + 1, Math.floor(((i + 1) * len) / n))
        let peak = 0
        let sum = 0
        let cnt = 0
        for (const d of data) {
          for (let j = a; j < b && j < d.length; j++) {
            const x = d[j] < 0 ? -d[j] : d[j]
            if (x > peak) peak = x
            sum += x * x
            cnt++
          }
        }
        const v = Math.sqrt(sum / (cnt || 1)) * 0.7 + peak * 0.3
        raw[i] = v
        if (v > max) max = v
      }
      return raw.map((v) => (max > 0 ? Math.round(Math.max(0.08, v / max) * 1000) / 1000 : 0.08))
    }
    /** 读取响应体并硬性限制在 maxBytes 以内：分别验两个长度头，防止文件在 HEAD 后被覆写成大文件 */
    async function readBoundedBuffer(r, maxBytes) {
      let xSize = 0
      let cLen = 0
      if (r && r.headers && typeof r.headers.get === 'function') {
        xSize = Number(r.headers.get('x-dsh-video-size')) || 0
        cLen = Number(r.headers.get('content-length')) || 0
      }
      if (xSize > maxBytes || cLen > maxBytes) {
        try { if (r.body && typeof r.body.cancel === 'function') await r.body.cancel() } catch (_) { /* ignore */ }
        return null
      }
      if (r.body && typeof r.body.getReader === 'function') {
        const reader = r.body.getReader()
        const chunks = []
        let total = 0
        try {
          for (;;) {
            const step = await reader.read()
            if (step.done) break
            const chunk = step.value
            if (!chunk || !chunk.byteLength) continue
            total += chunk.byteLength
            if (total > maxBytes) {
              try { await reader.cancel() } catch (_) { /* ignore */ }
              return null
            }
            chunks.push(chunk)
          }
        } finally {
          try { reader.releaseLock() } catch (_) { /* ignore */ }
        }
        if (!total) return null
        const out = new Uint8Array(total)
        let off = 0
        for (const c of chunks) { out.set(c, off); off += c.byteLength }
        return out.buffer
      }
      // 没有流式 reader 时，只有响应头明确给出合规长度才允许 arrayBuffer 兜底
      const known = Math.max(xSize, cLen)
      if (!(known > 0 && known <= maxBytes) || typeof r.arrayBuffer !== 'function') return null
      const buf = await r.arrayBuffer()
      return buf && buf.byteLength > 0 && buf.byteLength <= maxBytes ? buf : null
    }
    /** 单独 fetch 一份来解（不碰 <audio>，也不给它加 crossOrigin）；任何一步不行都返回 null */
    function loadPeaks(url, signal) {
      const ctor = waveCtor()
      if (!ctor || typeof fetch !== 'function') return Promise.resolve(null)
      return fetch(url, { credentials: 'same-origin', signal })
        .then((r) => (r && r.ok ? readBoundedBuffer(r, WAVE_MAX_BYTES) : null))
        .then((buf) => (buf && buf.byteLength ? decodeAudio(ctor, buf) : null))
        .then((ab) => (ab ? peaksOf(ab, WAVE_BARS) : null))
        .then((peaks) => { if (peaks) wavePut(url, peaks); return peaks })
        .catch(() => null)
    }
    /** want：用户点了播放 / 打开了侧栏。大小未知、太大、太长、环境不支持都不解，直接用细轨 */
    function useWaveform(url, want, size, dur) {
      const [w, setW] = react.useState({ url: '', peaks: null })
      const cached = waveGet(url)
      const ok = !!url && !!want && waveAllowed(size, dur)
      react.useEffect(() => {
        if (!ok || waves.has(url)) return
        let alive = true
        const ac = typeof AbortController === 'function' ? new AbortController() : null
        loadPeaks(url, ac ? ac.signal : undefined).then((peaks) => { if (alive && peaks) setW({ url, peaks }) })
        return () => {
          alive = false
          if (ac) { try { ac.abort() } catch (_) { /* ignore */ } }
        }
      }, [url, ok])
      return cached || (w.url === url ? w.peaks : null)
    }

    /** 播放器出错 → 先诊断再给人话；绑定 URL 与请求代次，换源只拒旧 URL、绝不误杀新 URL 的提前诊断 */
    function useMediaError(url) {
      const [st, setSt] = react.useState({ url, reason: '' })
      const gate = react.useRef({ seq: 0, url, alive: true })
      gate.current.url = url
      react.useEffect(() => {
        gate.current.alive = true
        return () => { gate.current.alive = false }
      }, [])
      react.useEffect(() => {
        setSt((o) => (o.url === url ? o : { url, reason: '' }))
      }, [url])
      const setReason = (r) => {
        if (gate.current.alive && gate.current.url === url) setSt({ url, reason: r || '' })
      }
      const onError = () => {
        if (!url) return
        const seq = ++gate.current.seq
        const target = url
        diagnose(target).then((r) => {
          if (gate.current.alive && gate.current.seq === seq && gate.current.url === target) {
            setSt({ url: target, reason: r })
          }
        })
      }
      return [st.url === url ? st.reason : '', onError, setReason]
    }

    /** 文件大小 + 一出来就发现的错误 */
    function useProbe(url, setReason) {
      const [meta, setMeta] = react.useState({ size: 0 })
      react.useEffect(() => {
        let alive = true
        if (url) probe(url).then((r) => { if (!alive) return; setMeta({ size: r.size }); if (r.reason) setReason(r.reason) })
        return () => { alive = false }
      }, [url])
      return meta
    }

    function tr(t, k) { return t(k, ZH[k]) }

    /** 「用系统播放器打开」失败时给人看的字：服务端给的原因原样显示，其它的翻成大白话 */
    function openMsg(err, t) {
      if (err === 'noPath') return t('noPath', ZH.noPath)
      if (err === 'noServer') return t('noServer', ZH.noServer)
      if (err === 'unauthorized') return t('unauthorized', ZH.unauthorized)
      if (err === 'denied') return t('denied', ZH.denied)
      if (err === 'notFound') return t('notFound', ZH.notFound)
      if (err === 'failed') return t('openFailed', ZH.openFailed)
      const head = t('openFailed', ZH.openFailed)
      return head + (/[\u4e00-\u9fff]/.test(head) ? '：' : ': ') + err
    }

    /**
     * 「用系统播放器打开」按钮：点了交给电脑的默认播放器（MKV / HEVC / AVI 这类 DSH 放不了的，
     * 或者文件太大不想在网页里拖）。成功给个短提示自己消失，失败把原因摆出来。
     * variant：默认是出错卡里的大按钮；'bar' = 侧边栏底栏的小幽灵按钮；'icon' = 顶栏 / 音频卡里的图标按钮
     * （提示用小气泡，tip: 'up' 往上冒）。
     */
    function OpenButton(props) {
      const { path, t, variant } = props
      const [st, setSt] = react.useState({ busy: false, msg: '', bad: false })
      const aliveRef = react.useRef(true)
      const timerRef = react.useRef(null)
      react.useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
        }
      }, [])
      if (!path) return null
      const go = (e) => {
        stop(e)
        if (st.busy) return
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
        setSt({ busy: true, msg: t('opening', ZH.opening), bad: false })
        openExternally(path).then((err) => {
          if (!aliveRef.current) return
          if (err) return setSt({ busy: false, msg: openMsg(err, t), bad: true })
          setSt({ busy: false, msg: t('opened', ZH.opened), bad: false })
          timerRef.current = setTimeout(() => {
            timerRef.current = null
            if (aliveRef.current) setSt({ busy: false, msg: '', bad: false })
          }, 2400)
        })
      }
      const label = t('openSystem', ZH.openSystem)
      if (variant === 'icon') {
        return h('span', { className: 'dvp-tipwrap' },
          h('button', {
            className: 'dvp-cbtn', type: 'button', 'data-k': 'open', onClick: go, disabled: st.busy,
            onKeyDown: stop, title: label, 'aria-label': label,
          }, ico(I.ext, 15)),
          st.msg ? h('span', { className: 'dvp-tip is-float' + (props.tip === 'up' ? ' is-up' : '') + (st.bad ? ' is-err' : ''), role: 'status' }, st.msg) : null)
      }
      return h('span', null,
        h('button', {
          className: 'dvp-open' + (variant === 'bar' ? ' is-bar' : ''),
          type: 'button', onClick: go, disabled: st.busy,
          // 卡片上有空格 / 回车快捷键：别冒上去
          onKeyDown: stop,
          title: label,
          'aria-label': label,
        }, variant === 'bar' ? t('openExternally', ZH.openExternally) : label),
        st.msg ? h('span', { className: 'dvp-tip' + (variant === 'bar' ? ' is-bar' : '') + (st.bad ? ' is-err' : ''), role: 'status' }, st.msg) : null)
    }

    /** 出错卡：常规短提示，附一个「用系统播放器打开」 */
    function ErrorCard(props) {
      const { reason, media, t } = props
      const path = pathOfUrl(media.url)
      return h('div', { className: 'dvp-note', role: 'alert' },
        h('b', { title: media.name }, media.name || t('media', ZH.media)),
        h('span', { className: 'dvp-err' }, t(reason, ZH[reason] || ZH.failed)),
        h(OpenButton, { path, t }))
    }

    // ── 视频播放器：对话卡 / 影院 / 侧栏共用一套控制条 ─────────────────────────────

    /** 当前缓冲到哪儿（包含当前播放点的那一段） */
    function bufferedEnd(v) {
      try {
        const b = v.buffered
        const at = v.currentTime || 0
        for (let i = b.length - 1; i >= 0; i--) if (b.start(i) <= at + 0.5) return b.end(i)
      } catch (_) { /* ignore */ }
      return 0
    }
    const fsElement = () => (hasDoc() ? (document.fullscreenElement || document.webkitFullscreenElement || null) : null)

    /**
     * mode：'tile'（对话卡：没开播时是封面 + 悬停静音预览）/ 'theater'（影院）/ 'stage'（侧栏，控制条停靠）
     * videoRef / ctlRef：外面要用的 <video> 元素和 { activate, stopPreview, isActive }
     * init + autoStart：影院从卡片当前进度、倍速、音量接着播
     */
    function VideoPlayer(props) {
      const { media, t } = props
      const mode = props.mode || 'tile'
      const tile = mode === 'tile'
      const docked = mode === 'stage'
      const subtitle = props.subtitle || { src: '', cross: false }
      const ownRef = react.useRef(null)
      const ref = props.videoRef || ownRef
      const rootRef = react.useRef(null)
      const timers = react.useRef({ idle: 0, hover: 0, ready: 0, flash: 0, focus: 0, inited: false })
      const live = react.useRef(null)
      const init = props.init
      const [s, setS] = react.useState({
        active: !tile, previewing: false, playing: false, wait: false,
        at: init && init.at > 0 ? init.at : 0, dur: 0, buf: 0,
        vol: init && typeof init.vol === 'number' ? clamp(init.vol, 0, 1) : prefs.vol,
        muted: !!(init && init.muted),
        rate: init && init.rate > 0 ? init.rate : 1,
        cc: init && typeof init.cc === 'boolean' ? init.cc : true,
        remain: prefs.remain, idle: false,
        hover: -1, drag: false, ready: false, fs: false, pip: false, flash: '', flashN: 0,
      })
      live.current = { s, props }
      const set = (patch) => setS((o) => ({ ...o, ...patch }))

      react.useEffect(() => () => {
        const T = timers.current
        clearTimeout(T.idle); clearTimeout(T.hover); clearTimeout(T.ready); clearTimeout(T.flash); clearTimeout(T.focus)
      }, [])
      // 字幕轨迟到挂载或用户切 CC 时统一同步轨道显示态
      react.useEffect(() => {
        const v = ref.current
        try { const track = v && v.textTracks && v.textTracks[0]; if (track) track.mode = s.cc ? 'showing' : 'hidden' } catch (_) { /* ignore */ }
      }, [subtitle.src, s.cc])
      // 全屏 / 画中画进出：React 没有这几个事件，直接挂原生的
      react.useEffect(() => {
        const v = ref.current
        const root = rootRef.current
        const offs = []
        const on = (target, type, fn) => {
          if (!target || typeof target.addEventListener !== 'function') return
          target.addEventListener(type, fn)
          offs.push(() => target.removeEventListener(type, fn))
        }
        if (hasDoc()) {
          const onFs = () => set({ fs: !!root && fsElement() === root })
          on(document, 'fullscreenchange', onFs)
          on(document, 'webkitfullscreenchange', onFs)
        }
        on(v, 'enterpictureinpicture', () => set({ pip: true }))
        on(v, 'leavepictureinpicture', () => set({ pip: false }))
        on(v, 'webkitendfullscreen', () => set({ fs: false }))
        return () => offs.forEach((off) => off())
      }, [])

      const el = () => ref.current
      const durOf = () => {
        const v = el()
        const d = v && isFinite(v.duration) && v.duration > 0 ? v.duration : live.current.s.dur
        return d > 0 && isFinite(d) ? d : 0
      }
      const flash = (text) => {
        const T = timers.current
        clearTimeout(T.flash)
        setS((o) => ({ ...o, flash: text, flashN: o.flashN + 1 }))
        T.flash = setTimeout(() => set({ flash: '' }), 800)
      }
      // 有控件拿着键盘焦点时别把控制条藏起来
      const keepChrome = () => {
        try {
          const a = document.activeElement
          const root = rootRef.current
          return !!(a && root && a !== root && root.contains(a) && a.matches(':focus-visible'))
        } catch (_) { return false }
      }
      const poke = () => {
        const T = timers.current
        clearTimeout(T.idle)
        if (rootRef.current && rootRef.current.classList) rootRef.current.classList.remove('is-idle')
        if (live.current.s.idle) set({ idle: false })
        if (docked) return
        T.idle = setTimeout(() => {
          const v = el()
          const L = live.current.s
          if (v && !v.paused && !L.drag && !keepChrome()) set({ idle: true, hover: -1 })
        }, IDLE_MS)
      }
      const toggle = () => {
        const v = el()
        if (!v) return
        if (v.paused || v.ended) playEl(v)
        else v.pause()
      }
      /** 封面 → 正式播：带声音、从头开始（影院关掉回来时完整带回进度 / 倍速 / 音量 / 静音 / 字幕） */
      const activate = (opts) => {
        const v = el()
        if (!v) return
        const o = opts || {}
        const T = timers.current
        clearTimeout(T.hover)
        v.loop = !!media.loop
        if (o.rate > 0) { try { v.playbackRate = o.rate; v.defaultPlaybackRate = o.rate } catch (_) { /* ignore */ } }
        if (typeof o.vol === 'number') { try { v.volume = clamp(o.vol, 0, 1) } catch (_) { /* ignore */ } }
        const nextMuted = o.muted !== undefined ? !!o.muted : false
        v.muted = nextMuted
        if (typeof o.cc === 'boolean') {
          try { const track = v.textTracks && v.textTracks[0]; if (track) track.mode = o.cc ? 'showing' : 'hidden' } catch (_) { /* ignore */ }
        }
        if (o.at !== undefined) { try { v.currentTime = o.at } catch (_) { /* ignore */ } }
        else if (!live.current.s.active) { try { v.currentTime = 0 } catch (_) { /* ignore */ } }
        const patch = { active: true, previewing: false, idle: false, muted: nextMuted }
        if (o.rate > 0) patch.rate = o.rate
        if (typeof o.vol === 'number') patch.vol = clamp(o.vol, 0, 1)
        if (typeof o.cc === 'boolean') patch.cc = o.cc
        if (o.at !== undefined) patch.at = o.at
        set(patch)
        if (o.play !== false) {
          // 仅对已经在播的静音预览立刻互斥（play() 不会再发 play 事件）；未播视频交给 onPlay，防止开播失败误停其它音频
          if (!v.paused && !v.muted && v.volume !== 0) solo(v)
          playEl(v)
        }
        // 键盘在封面按回车开播后封面会被卸载，把焦点顺手接回播放器
        try {
          const root = rootRef.current
          if (root && typeof root.focus === 'function' && hasDoc()) {
            const ae = document.activeElement
            if (ae && root.contains(ae) && ae !== root) {
              clearTimeout(T.focus)
              T.focus = setTimeout(() => { try { root.focus({ preventScroll: true }) } catch (_) { /* ignore */ } }, 0)
            }
          }
        } catch (_) { /* ignore */ }
      }
      const stopPreview = () => {
        clearTimeout(timers.current.hover)
        const v = el()
        const L = live.current.s
        if (!v || L.active || !L.previewing) return
        try { v.pause(); v.currentTime = 0.1 } catch (_) { /* ignore */ }
        set({ previewing: false, at: 0 })
      }
      const snapshot = () => {
        const v = el()
        const L = live.current.s
        const initSnap = live.current.props.init
        // 影院尚未载入元数据就关闭时，直接沿用入场快照，避免用默认值 0/1× 盖掉原卡状态
        if (initSnap && !timers.current.inited) {
          return {
            at: initSnap.at || 0,
            playing: !!(v && !v.paused && !v.ended) || !!initSnap.playing,
            rate: initSnap.rate > 0 ? initSnap.rate : L.rate,
            vol: typeof initSnap.vol === 'number' ? initSnap.vol : L.vol,
            muted: !!initSnap.muted,
            cc: typeof initSnap.cc === 'boolean' ? initSnap.cc : L.cc,
          }
        }
        return {
          at: L.active && v && !v.ended ? v.currentTime || 0 : (L.active ? L.at : 0),
          playing: !!(v && !v.paused && !v.ended),
          rate: v && v.playbackRate > 0 ? v.playbackRate : L.rate,
          vol: v && typeof v.volume === 'number' ? v.volume : L.vol,
          muted: L.active && v ? !!v.muted : L.muted,
          cc: L.cc,
        }
      }
      if (props.ctlRef) props.ctlRef.current = { activate, stopPreview, poke, isActive: () => !!live.current.s.active, snapshot }

      const seek = (sec) => {
        const v = el()
        const d = durOf()
        if (!v || !d) return
        const x = clamp(sec, 0, d)
        try { v.currentTime = x } catch (_) { /* ignore */ }
        set({ at: x })
      }
      const seekBy = (dt) => { const v = el(); if (v) seek((v.currentTime || 0) + dt) }
      const cycleRate = (dir) => {
        const i = RATES.indexOf(live.current.s.rate)
        const r = RATES[((i < 0 ? 2 : i) + dir + RATES.length) % RATES.length]
        const v = el()
        if (v) { v.playbackRate = r; try { v.defaultPlaybackRate = r } catch (_) { /* ignore */ } }
        set({ rate: r })
      }
      const setVol = (x) => {
        const v = el()
        const vol = Math.round(clamp(x, 0, 1) * 100) / 100
        if (v) { v.volume = vol; v.muted = vol === 0 }
        if (vol > 0) prefs.vol = vol
        set({ vol, muted: vol === 0 })
        return vol
      }
      const toggleMute = () => {
        const v = el()
        if (!v) return false
        const m = !v.muted
        v.muted = m
        if (!m && !(v.volume > 0)) v.volume = prefs.vol > 0 ? prefs.vol : 1
        set({ muted: m, vol: v.volume })
        return m
      }
      const setCc = (on) => {
        const v = el()
        try { const track = v && v.textTracks && v.textTracks[0]; if (track) track.mode = on ? 'showing' : 'hidden' } catch (_) { /* ignore */ }
        set({ cc: on })
      }
      const toggleFs = () => {
        const root = rootRef.current
        const v = el()
        try {
          if (fsElement()) {
            const exit = document.exitFullscreen || document.webkitExitFullscreen
            if (exit) { const p = exit.call(document); if (p && p.catch) p.catch(() => {}) }
            return
          }
          if (root && typeof root.requestFullscreen === 'function') { const p = root.requestFullscreen(); if (p && p.catch) p.catch(() => {}); return }
          if (root && typeof root.webkitRequestFullscreen === 'function') { root.webkitRequestFullscreen(); return }
          if (v && typeof v.webkitEnterFullscreen === 'function') v.webkitEnterFullscreen()
        } catch (_) { /* 进不了全屏就算了 */ }
      }
      const togglePip = () => {
        const v = el()
        if (!v || !hasDoc()) return
        try {
          const p = document.pictureInPictureElement === v ? document.exitPictureInPicture() : v.requestPictureInPicture()
          if (p && p.catch) p.catch(() => {})
        } catch (_) { /* ignore */ }
      }
      const toggleRemain = () => { const r = !live.current.s.remain; prefs.remain = r; set({ remain: r }) }

      // 悬停 250ms 才开始静音预览：快速滚过去不乱闪
      const enter = () => {
        const L = live.current
        if (L.s.active) { poke(); return }
        if (!tile || L.props.suspend) return
        const T = timers.current
        clearTimeout(T.hover)
        T.hover = setTimeout(() => {
          const v = el()
          const L2 = live.current
          if (!v || L2.s.active || L2.props.suspend) return
          v.muted = true
          v.loop = true
          playEl(v)
          set({ previewing: true })
        }, PREVIEW_DELAY_MS)
      }
      const leave = () => {
        const T = timers.current
        clearTimeout(T.hover)
        const L = live.current.s
        if (L.active) {
          if (!docked && L.playing && !L.drag && !keepChrome()) { clearTimeout(T.idle); set({ idle: true, hover: -1 }) }
          return
        }
        const v = el()
        if (!v || !L.previewing) return
        v.pause()
        try { v.currentTime = 0.1 } catch (_) { /* ignore */ } // 回到封面那一帧
        set({ previewing: false, at: 0 })
      }
      const onKey = (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        const k = e.key
        const onCtl = e.target !== e.currentTarget && isControl(e.target)
        if (!live.current.s.active) {
          if ((k === 'Enter' || k === ' ') && !onCtl) { e.preventDefault(); activate() }
          return
        }
        if (k === 'Tab') { if (live.current.s.active) poke(); return }
        if ((k === ' ' || k === 'Enter') && onCtl) return // 按钮自己处理空格 / 回车
        const L = live.current.s
        switch (k) {
          case ' ': case 'Enter': toggle(); break
          case 'ArrowLeft': seekBy(-5); flash('−5s'); break
          case 'ArrowRight': seekBy(5); flash('+5s'); break
          case 'ArrowUp': flash(Math.round(setVol((L.muted ? 0 : L.vol) + 0.1) * 100) + '%'); break
          case 'ArrowDown': flash(Math.round(setVol((L.muted ? 0 : L.vol) - 0.1) * 100) + '%'); break
          case 'm': case 'M': flash(toggleMute() ? tr(t, 'muted') : Math.round((el() ? el().volume : L.vol) * 100) + '%'); break
          case 'f': case 'F': toggleFs(); break
          case 'c': case 'C':
            if (!subtitle.src) return
            setCc(!L.cc); flash(!L.cc ? tr(t, 'ccOn') : tr(t, 'ccOff')); break
          case 'Escape':
            if (fsElement() || !props.onEscape) return
            props.onEscape(); break
          default: return
        }
        e.preventDefault()
        stop(e)
        poke()
      }

      const onMeta = (e) => {
        const v = e.currentTarget
        const T = timers.current
        const w = v.videoWidth || 0
        const hh = v.videoHeight || 0
        const d = isFinite(v.duration) && v.duration > 0 ? v.duration : 0
        if (!T.inited) {
          T.inited = true
          const init = props.init
          try {
            if (init) {
              v.playbackRate = init.rate > 0 ? init.rate : 1
              v.volume = clamp(typeof init.vol === 'number' ? init.vol : prefs.vol, 0, 1)
              v.muted = !!init.muted
              if (init.at > 0) v.currentTime = d && init.at >= d ? Math.max(0, d - 0.05) : init.at
            } else v.volume = prefs.vol
          } catch (_) { /* ignore */ }
          if (props.autoStart) playEl(v)
        } else if (live.current.s.rate !== 1) {
          // 桌面直连失败换地址后倍速会被重置
          try { v.playbackRate = live.current.s.rate } catch (_) { /* ignore */ }
        }
        try { const track = v.textTracks && v.textTracks[0]; if (track) track.mode = live.current.s.cc ? 'showing' : 'hidden' } catch (_) { /* ignore */ }
        set({ dur: d })
        if (props.onMeta) props.onMeta({ w, h: hh, dur: d })
        // 有的环境只给元数据不给首帧事件：再等一下就把骨架撤掉
        clearTimeout(T.ready)
        T.ready = setTimeout(() => set({ ready: true }), 700)
      }
      const markReady = () => { if (!live.current.s.ready) set({ ready: true }) }

      const dur = s.dur > 0 && isFinite(s.dur) ? s.dur : 0
      const at = clamp(s.at, 0, dur || s.at)
      const ratio = dur ? at / dur : 0
      const canPip = hasDoc() && !!document.pictureInPictureEnabled
      const canFs = !hasDoc() || document.fullscreenEnabled !== false || !!document.webkitFullscreenEnabled
      const name = media.name || tr(t, 'media')

      const video = h('video', {
        ref,
        className: 'dvp-media',
        src: props.src || undefined,
        controls: false,
        autoPlay: tile ? !!media.autoplay : false,
        loop: !!media.loop,
        playsInline: true,
        preload: 'metadata',
        // 只在字幕是跨源直连时才加：没字幕时加了会影响播放
        crossOrigin: subtitle.cross ? 'anonymous' : undefined,
        onClick: () => { if (live.current.s.active) { toggle(); poke() } else activate() },
        onDoubleClick: () => { if (live.current.s.active) toggleFs() },
        onLoadedMetadata: onMeta,
        onDurationChange: (e) => { const d = e.currentTarget.duration; set({ dur: isFinite(d) && d > 0 ? d : 0 }) },
        onLoadedData: markReady,
        onCanPlay: markReady,
        onSeeked: markReady,
        onTimeUpdate: (e) => { if (!live.current.s.drag) set({ at: e.currentTarget.currentTime || 0, buf: bufferedEnd(e.currentTarget) }) },
        onProgress: (e) => set({ buf: bufferedEnd(e.currentTarget) }),
        onPlay: (e) => {
          const v = e.currentTarget
          if (!v.muted) { solo(v); if (tile && !live.current.s.active) set({ active: true, previewing: false }) }
          set({ playing: true })
          poke()
        },
        onPlaying: () => set({ wait: false, ready: true }),
        onWaiting: () => set({ wait: true }),
        onPause: () => { clearTimeout(timers.current.idle); set({ playing: false, idle: false, wait: false }) },
        onEnded: () => { clearTimeout(timers.current.idle); set({ playing: false, idle: false, wait: false }) },
        onVolumeChange: (e) => {
          const v = e.currentTarget
          if (live.current.s.active && !v.muted && v.volume > 0) {
            prefs.vol = v.volume
            if (!v.paused) solo(v)
          }
          set({ vol: v.volume, muted: v.muted })
        },
        onRateChange: (e) => set({ rate: e.currentTarget.playbackRate || 1 }),
        onError: () => { if (props.onError) props.onError() },
      }, subtitle.src ? h('track', {
        kind: 'subtitles', src: subtitle.src, label: t('subtitle', ZH.subtitle), default: true,
        onLoad: (e) => { try { const trk = e.currentTarget && e.currentTarget.track; if (trk) trk.mode = live.current.s.cc ? 'showing' : 'hidden' } catch (_) { /* ignore */ } },
      }) : null)

      const timeText = s.remain && dur
        ? '-' + fmtTime(Math.max(0, dur - at))
        : [h('span', { key: 'a' }, fmtTime(at)), dur ? h('span', { key: 'b', className: 'dvp-ctime-total' }, ' / ' + fmtTotal(dur)) : null]

      const scrub = h('div', {
        className: 'dvp-scrub' + (s.drag ? ' is-drag' : ''), role: 'slider', tabIndex: 0, 'data-k': 'seek',
        'aria-label': tr(t, 'seek'), 'aria-valuemin': 0, 'aria-valuemax': Math.round(dur), 'aria-valuenow': Math.round(at),
        'aria-valuetext': dur ? `${fmtTime(at)} / ${fmtTotal(dur)}` : fmtTime(at),
        onPointerDown: (e) => {
          if (!isPrimaryDown(e)) return
          const d = durOf()
          if (!d) return
          capture(e)
          const x = ratioIn(e)
          set({ drag: true, hover: x })
          seek(x * d)
        },
        onPointerMove: (e) => {
          const x = ratioIn(e)
          if (live.current.s.drag) seek(x * durOf())
          set({ hover: x })
        },
        onPointerUp: (e) => { release(e); set({ drag: false }) },
        onPointerCancel: () => set({ drag: false }),
        onLostPointerCapture: () => set({ drag: false }),
        onPointerLeave: () => { if (!live.current.s.drag) set({ hover: -1 }) },
        onKeyDown: (e) => {
          const k = e.key
          if (k === 'ArrowLeft') seekBy(-5)
          else if (k === 'ArrowRight') seekBy(5)
          else if (k === 'Home') seek(0)
          else if (k === 'End') seek(durOf())
          else return
          e.preventDefault()
          stop(e)
          poke()
        },
      },
        h('span', { className: 'dvp-scrub-rail' },
          h('span', { className: 'dvp-scrub-buf', style: { width: pct(dur ? s.buf / dur : 0) } }),
          h('span', { className: 'dvp-scrub-fill', style: { width: pct(ratio) } })),
        h('span', { className: 'dvp-scrub-knob', style: { left: pct(ratio) } }),
        s.hover >= 0 && dur ? h('span', { className: 'dvp-scrub-tip', style: { left: tipLeft(s.hover) } }, fmtTime(s.hover * dur)) : null)

      const ctl = s.active ? h('div', { className: 'dvp-ctl', onClick: stop, onDoubleClick: stop },
        btn({ k: 'play', icon: s.playing ? I.pause : I.play, label: s.playing ? tr(t, 'pause') : tr(t, 'play'), kbd: 'Space', onClick: toggle }),
        h('button', {
          type: 'button', className: 'dvp-cbtn dvp-ctime', 'data-k': 'time',
          title: s.remain ? tr(t, 'showElapsed') : tr(t, 'showRemaining'),
          onClick: (e) => { stop(e); toggleRemain() },
        }, timeText),
        scrub,
        h('span', { className: 'dvp-ctl-gap' }),
        btn({
          k: 'rate', cls: 'dvp-rate', text: fmtRate(s.rate),
          label: `${tr(t, 'speed')} ${fmtRate(s.rate)} · ${tr(t, 'speedHint')}`,
          onClick: (e) => cycleRate(e && e.shiftKey ? -1 : 1),
        }),
        volumeCtl({ vol: s.vol, muted: s.muted, t, onMute: toggleMute, onSet: setVol }),
        subtitle.src ? btn({ k: 'cc', icon: I.cc, on: s.cc, pressed: s.cc, label: s.cc ? tr(t, 'captionsOff') : tr(t, 'captionsOn'), kbd: 'C', onClick: () => setCc(!live.current.s.cc) }) : null,
        canPip ? btn({ k: 'pip', cls: 'dvp-pip', icon: I.pip, pressed: s.pip, label: s.pip ? tr(t, 'exitPip') : tr(t, 'pip'), onClick: togglePip }) : null,
        canFs ? btn({ k: 'fs', icon: s.fs ? I.fsExit : I.fs, label: s.fs ? tr(t, 'exitFullscreen') : tr(t, 'fullscreen'), kbd: 'F', onClick: toggleFs }) : null)
        : null

      const cls = 'dvp-player is-' + mode
        + (s.active ? ' is-active' : '')
        + (s.playing ? ' is-playing' : '')
        + (s.previewing ? ' is-previewing' : '')
        + (s.idle && s.playing && !docked ? ' is-idle' : '')
        + (s.ready ? ' is-ready' : '')
        + (s.fs ? ' is-fs' : '')

      return h('div', {
        ref: rootRef,
        className: cls,
        style: props.style,
        tabIndex: s.active ? 0 : undefined,
        role: s.active ? 'group' : undefined,
        'aria-label': s.active ? name : undefined,
        onKeyDown: onKey,
        onFocus: () => { if (live.current.s.active) poke() },
        onMouseEnter: enter,
        onMouseLeave: leave,
        onPointerMove: () => { if (live.current.s.active) poke() },
        onPointerDown: () => { if (live.current.s.active) poke() },
      },
        h('div', { className: 'dvp-screen' },
          video,
          h('span', { className: 'dvp-skel', 'aria-hidden': true }),
          s.wait && s.playing ? h('span', { className: 'dvp-spin', 'aria-hidden': true }) : null,
          s.active ? null : h('div', {
            className: 'dvp-cover', role: 'button', tabIndex: 0,
            'aria-label': t('play', ZH.play) + ' ' + (media.name || ''),
            onClick: (e) => { stop(e); activate() },
          }),
          h('span', { className: 'dvp-center', 'aria-hidden': true }, ico(I.play, 20)),
          s.previewing && dur ? h('span', { className: 'dvp-badge' }, fmtTotal(Math.max(0.01, dur - at))) : null,
          s.previewing && dur ? h('span', { className: 'dvp-peek', style: { width: pct(ratio) } }) : null,
          s.flash ? h('span', { key: 'flash' + s.flashN, className: 'dvp-flash', role: 'status', 'aria-live': 'polite' }, s.flash) : null,
          props.top && props.top.length ? h('div', { className: 'dvp-top' }, ...props.top) : null),
        ctl)
    }

    /** 影院灯箱：视口级暗幕，捕获阶段截 Esc 并锁 Tab 焦点不逃逸到宿主；有 react-dom 就挂到 body 上 */
    function isVisibleNode(n) {
      if (!n || n.hidden) return false
      if (n.getClientRects && n.getClientRects().length === 0) return false
      try {
        if (typeof getComputedStyle === 'function') {
          const cs = getComputedStyle(n)
          if (cs && (cs.visibility === 'hidden' || cs.display === 'none')) return false
        }
      } catch (_) { /* ignore */ }
      return true
    }
    function focusablesOf(root) {
      if (!root || typeof root.querySelectorAll !== 'function') return []
      return Array.from(root.querySelectorAll('button:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])')).filter(isVisibleNode)
    }
    function Theater(props) {
      const rootRef = react.useRef(null)
      const live = react.useRef(null)
      live.current = props
      react.useEffect(() => {
        if (!hasDoc()) return
        const root = rootRef.current
        const prev = document.activeElement
        const onKey = (e) => {
          if (e.key === 'Escape') {
            stop(e)
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
            if (fsElement()) return // 全屏中保留浏览器默认行为退全屏，同时阻止落到灯箱关闭逻辑
            e.preventDefault()
            live.current.onClose()
            return
          }
          if (e.key === 'Tab' && root) {
            // 播放空闲把控制条藏起来了：按 Tab 先同步唤醒控制条，再算首尾焦点，键盘就能进播放/进度/音量
            try {
              const idlePlayer = root.querySelector && root.querySelector('.dvp-player.is-idle')
              if (idlePlayer && idlePlayer.classList) idlePlayer.classList.remove('is-idle')
              if (live.current.onWake) live.current.onWake()
            } catch (_) { /* ignore */ }
            const list = focusablesOf(root)
            if (!list.length) return
            const first = list[0]
            const last = list[list.length - 1]
            const cur = document.activeElement
            if (e.shiftKey) {
              if (!root.contains(cur) || cur === first) { e.preventDefault(); last.focus() }
            } else if (!root.contains(cur) || cur === last) {
              e.preventDefault(); first.focus()
            }
          }
        }
        // 暗幕下面的对话别跟着滚
        const noWheel = (e) => { if (e.cancelable) e.preventDefault() }
        document.addEventListener('keydown', onKey, true)
        if (root && root.addEventListener) root.addEventListener('wheel', noWheel, { passive: false })
        try {
          const player = root && root.querySelector('.dvp-player')
          if (player && player.focus) player.focus({ preventScroll: true })
        } catch (_) { /* ignore */ }
        return () => {
          document.removeEventListener('keydown', onKey, true)
          if (root && root.removeEventListener) root.removeEventListener('wheel', noWheel)
          try { if (prev && prev.focus) prev.focus({ preventScroll: true }) } catch (_) { /* ignore */ }
        }
      }, [])
      const t = props.t
      const node = h('div', {
        ref: rootRef, className: 'dvp-theater', role: 'dialog', 'aria-modal': 'true', 'aria-label': props.title,
        onClick: (e) => { stop(e); if (e.target === e.currentTarget) props.onClose() },
        onKeyDown: (e) => {
          if (e.key === 'Escape') {
            stop(e)
            if (fsElement()) return
            e.preventDefault()
            props.onClose()
            return
          }
          stop(e)
        },
      },
        h('div', { className: 'dvp-theater-head' },
          h('div', { className: 'dvp-theater-title' }, h('b', null, props.title), props.sub ? h('span', null, props.sub) : null),
          ...(props.actions || []),
          btn({ k: 'close', cls: 'dvp-hbtn', icon: I.close, label: tr(t, 'closeTheater'), kbd: 'Esc', onClick: props.onClose })),
        h('div', { className: 'dvp-theater-stage', style: { '--dvp-ar': String(props.ar) } }, props.player))
      try {
        if (reactDom && typeof reactDom.createPortal === 'function' && hasDoc() && document.body) return reactDom.createPortal(node, document.body)
      } catch (_) { /* 退回原地渲染 */ }
      return node
    }

    // ── 对话里的视频卡 ────────────────────────────────────────────────────────

    function VideoTile(props) {
      const { media, t, dvp } = props
      const [reason, onError, setReason] = useMediaError(media.url)
      const meta = useProbe(media.url, setReason)
      const [src, fallback, info] = usePlayable(media.url)
      const subtitle = useSubtitle(media.url, info, true)
      const vref = react.useRef(null)
      const tref = react.useRef(null)
      const ctl = react.useRef(null)
      const tctl = react.useRef(null)
      const [st, setSt] = react.useState({ big: false, theater: null, w: 0, h: 0, dur: 0 })
      if (reason) return h(ErrorCard, { reason, media, t })

      const path = pathOfUrl(media.url)
      const canPane = !!paneOf(dvp) && isAbsPath(path) && !path.startsWith('\\\\') && !path.startsWith('//')
      const onMediaError = () => { if (!fallback()) onError() }
      const onMeta = (m) => setSt((o) => (o.w === m.w && o.h === m.h && o.dur === m.dur ? o : { ...o, w: m.w, h: m.h, dur: m.dur }))

      // 尺寸：按真实宽高比，横屏约 236 高、竖屏约 320 高、放大最高 480；太细长的留边不硬撑
      const ar = st.w > 0 && st.h > 0 ? st.w / st.h : 16 / 9
      const H = st.big ? TILE_H_BIG : ar < 0.95 ? TILE_H_TALL : TILE_H
      const boxAr = Math.max(ar, TILE_MIN_W / H)
      const boxW = Math.round(H * boxAr)

      const pauseInline = () => {
        const v = vref.current
        if (ctl.current) ctl.current.stopPreview()
        if (v && !v.paused) { try { v.pause() } catch (_) { /* ignore */ } }
      }
      const toPane = (dest) => { pauseInline(); openInPane(dvp, path, dest) }
      const openTheater = () => {
        const snap = ctl.current && typeof ctl.current.snapshot === 'function'
          ? ctl.current.snapshot()
          : { at: 0, rate: 1, vol: prefs.vol, muted: false, cc: true }
        pauseInline()
        setSt((o) => ({ ...o, theater: snap }))
      }
      const closeTheater = (opts) => {
        const silent = !!(opts && opts.silent)
        const lv = tref.current
        const snap = tctl.current && typeof tctl.current.snapshot === 'function'
          ? tctl.current.snapshot()
          : { at: lv ? lv.currentTime || 0 : -1, playing: !!(lv && !lv.paused && !lv.ended) }
        if (lv) { try { lv.pause() } catch (_) { /* ignore */ } }
        setSt((o) => (o.theater ? { ...o, theater: null } : o))
        if (!silent && snap.at >= 0 && ctl.current) {
          ctl.current.activate({
            at: snap.at, play: snap.playing,
            rate: snap.rate, vol: snap.vol, muted: snap.muted, cc: snap.cc,
          })
        }
      }
      const paneBtns = (after) => (canPane ? [
        btn({ k: 'sidebar', icon: I.sidebar, label: tr(t, 'openSidebar'), onClick: () => { if (after) after(); toPane('sidebar') } }),
        btn({ k: 'float', cls: 'dvp-floatbtn', icon: I.float, label: tr(t, 'openFloat'), onClick: () => { if (after) after(); toPane('float') } }),
      ] : [])
      const top = [
        ...paneBtns(null),
        btn({ k: 'expand', icon: st.big ? I.shrink : I.expand, label: st.big ? tr(t, 'shrink') : tr(t, 'enlarge'), onClick: () => setSt((o) => ({ ...o, big: !o.big })) }),
        btn({ k: 'theater', icon: I.theater, label: tr(t, 'theater'), onClick: openTheater }),
        h(OpenButton, { path, t, variant: 'icon' }),
        h(DownloadLink, { url: media.url, name: media.name, title: t('download', ZH.download) }),
      ]
      const ext = extOf(path || media.name)
      const card = h('div', {
        key: 'card',
        className: 'dvp-vcard' + (st.big ? ' is-big is-span' : ''),
        style: { width: `min(100%, ${boxW}px)` },
      },
        h(VideoPlayer, {
          mode: 'tile', media, t, subtitle,
          // #t=0.1：没开播时也画出第一帧当封面，不是一块黑
          src: src ? src + '#t=0.1' : '',
          videoRef: vref, ctlRef: ctl, onError: onMediaError, onMeta, suspend: !!st.theater, top,
          style: { aspectRatio: String(Math.round(boxAr * 10000) / 10000) },
        }),
        h('div', { className: 'dvp-meta' },
          h('span', { className: 'dvp-meta-name', title: media.name }, media.name || t('media', ZH.media)),
          ext ? h('span', { className: 'dvp-chip' }, ext) : null,
          st.dur > 0 ? h('span', { className: 'dvp-meta-dim' }, fmtTotal(st.dur)) : null,
          meta.size ? h('span', { className: 'dvp-meta-dim is-size' }, fmtSize(meta.size)) : null,
          subtitle.src ? h('span', { className: 'dvp-chip', title: t('subtitle', ZH.subtitle) }, t('ccBadge', ZH.ccBadge)) : null))

      const theater = st.theater ? h(Theater, {
        key: 'theater', t, ar: Math.round(ar * 10000) / 10000,
        title: media.name || t('media', ZH.media),
        sub: [st.w && st.h ? `${st.w}×${st.h}` : '', fmtSize(meta.size)].filter(Boolean).join(' · '),
        onClose: closeTheater,
        onWake: () => { if (tctl.current && typeof tctl.current.poke === 'function') tctl.current.poke() },
        actions: [
          ...paneBtns(() => closeTheater({ silent: true })),
          h(OpenButton, { path, t, variant: 'icon' }),
          h(DownloadLink, { url: media.url, name: media.name, title: t('download', ZH.download) }),
        ],
        player: h(VideoPlayer, {
          mode: 'theater', media, t, subtitle, src, videoRef: tref, ctlRef: tctl,
          init: st.theater, autoStart: true, onError: onMediaError, onEscape: closeTheater,
        }),
      }) : null
      // 外形固定成 [卡片, 灯箱]：开关灯箱时卡片里的 <video> 不会被重建
      return [card, theater]
    }

    // ── 音频：对话卡 AudioCard 和侧栏音频台 AudioStage 共用一套状态 ────────────────

    function useAudio(media, opts) {
      const ref = react.useRef(null)
      const live = react.useRef(null)
      const [s, setS] = react.useState({
        playing: false, at: 0, dur: 0, drag: false, hover: -1, rate: 1,
        vol: prefs.vol, muted: false, loop: !!media.loop, remain: prefs.remain, started: false,
      })
      live.current = s
      const set = (patch) => setS((o) => ({ ...o, ...patch }))
      const el = () => ref.current
      const durOf = () => {
        const a = el()
        const d = a && isFinite(a.duration) && a.duration > 0 ? a.duration : live.current.dur
        return d > 0 && isFinite(d) ? d : 0
      }
      const toggle = () => {
        const a = el()
        if (!a) return
        if (a.paused || a.ended) { set({ started: true }); playEl(a) } else a.pause()
      }
      const seek = (sec) => {
        const a = el()
        const d = durOf()
        if (!a || !d) return
        const x = clamp(sec, 0, d)
        try { a.currentTime = x } catch (_) { /* ignore */ }
        set({ at: x })
      }
      const seekBy = (dt) => { const a = el(); if (a) seek((a.currentTime || 0) + dt) }
      const cycleRate = (dir) => {
        const i = ARATES.indexOf(live.current.rate)
        const r = ARATES[((i < 0 ? 0 : i) + dir + ARATES.length) % ARATES.length]
        const a = el()
        if (a) { a.playbackRate = r; try { a.defaultPlaybackRate = r } catch (_) { /* ignore */ } }
        set({ rate: r })
      }
      const toggleMute = () => {
        const a = el()
        if (!a) return
        const m = !a.muted
        a.muted = m
        if (!m && !(a.volume > 0)) a.volume = prefs.vol > 0 ? prefs.vol : 1
        set({ muted: m, vol: a.volume })
      }
      const setVol = (x) => {
        const a = el()
        const v = Math.round(clamp(x, 0, 1) * 100) / 100
        if (a) { a.volume = v; a.muted = v === 0 }
        if (v > 0) prefs.vol = v
        set({ vol: v, muted: v === 0 })
      }
      const toggleLoop = () => {
        const on = !live.current.loop
        const a = el()
        if (a) a.loop = on
        set({ loop: on })
      }
      const toggleRemain = () => { const r = !live.current.remain; prefs.remain = r; set({ remain: r }) }
      const onKey = (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        const k = e.key
        if ((k === ' ' || k === 'Enter') && e.target !== e.currentTarget && isControl(e.target)) return
        if (k === ' ' || k === 'Enter') toggle()
        else if (k === 'ArrowLeft') seekBy(-5)
        else if (k === 'ArrowRight') seekBy(5)
        else if (k === 'm' || k === 'M') toggleMute()
        else return
        e.preventDefault()
      }
      const mediaProps = {
        ref,
        className: 'dvp-media',
        src: opts.src || undefined,
        preload: 'metadata',
        autoPlay: !!media.autoplay,
        loop: s.loop,
        onLoadedMetadata: (e) => {
          const a = e.currentTarget
          try { a.volume = prefs.vol; if (live.current.rate !== 1) a.playbackRate = live.current.rate } catch (_) { /* ignore */ }
          set({ dur: isFinite(a.duration) && a.duration > 0 ? a.duration : 0 })
        },
        onDurationChange: (e) => { const d = e.currentTarget.duration; set({ dur: isFinite(d) && d > 0 ? d : 0 }) },
        onTimeUpdate: (e) => { if (!live.current.drag) set({ at: e.currentTarget.currentTime || 0 }) },
        onPlay: (e) => { solo(e.currentTarget); set({ playing: true, started: true }) },
        onPause: () => set({ playing: false }),
        onEnded: () => set({ playing: false, at: 0 }),
        onVolumeChange: (e) => {
          const a = e.currentTarget
          if (!a.muted && a.volume > 0) {
            prefs.vol = a.volume
            if (!a.paused) solo(a)
          }
          set({ vol: a.volume, muted: a.muted })
        },
        onRateChange: (e) => set({ rate: e.currentTarget.playbackRate || 1 }),
        onError: () => { if (opts.onError) opts.onError() },
      }
      return { ref, live, s, set, el, durOf, toggle, seek, seekBy, cycleRate, toggleMute, setVol, toggleLoop, toggleRemain, onKey, mediaProps }
    }

    /** 波形进度条（解不出来就是细轨）：点 / 拖跳转，悬停出时间线和气泡，已播未播两种颜色 */
    function waveEl(A, peaks, t, big) {
      const s = A.s
      const dur = s.dur > 0 && isFinite(s.dur) ? s.dur : 0
      const at = clamp(s.at, 0, dur || s.at)
      const ratio = dur ? at / dur : 0
      const bars = peaks ? peaks.map((p, i) => h('i', { key: i, style: { height: Math.max(8, Math.round(p * 100)) + '%' } })) : null
      return h('div', {
        className: 'dvp-wave' + (peaks ? '' : ' is-flat') + (s.drag ? ' is-drag' : '') + (big ? ' is-big' : ''),
        role: 'slider', tabIndex: 0, 'data-k': 'seek',
        'aria-label': tr(t, 'seek'), 'aria-valuemin': 0, 'aria-valuemax': Math.round(dur), 'aria-valuenow': Math.round(at),
        'aria-valuetext': dur ? `${fmtTime(at)} / ${fmtTotal(dur)}` : fmtTime(at),
        onPointerDown: (e) => {
          if (!isPrimaryDown(e)) return
          const d = A.durOf()
          if (!d) return
          capture(e)
          const x = ratioIn(e)
          A.set({ drag: true, hover: x })
          A.seek(x * d)
        },
        onPointerMove: (e) => {
          const x = ratioIn(e)
          if (A.live.current.drag) A.seek(x * A.durOf())
          A.set({ hover: x })
        },
        onPointerUp: (e) => { release(e); A.set({ drag: false }) },
        onPointerCancel: () => A.set({ drag: false }),
        onLostPointerCapture: () => A.set({ drag: false }),
        onPointerLeave: () => { if (!A.live.current.drag) A.set({ hover: -1 }) },
        onKeyDown: (e) => {
          const k = e.key
          if (k === 'ArrowLeft') A.seekBy(-5)
          else if (k === 'ArrowRight') A.seekBy(5)
          else if (k === 'Home') A.seek(0)
          else if (k === 'End') A.seek(A.durOf())
          else return
          e.preventDefault()
          stop(e)
        },
      },
        peaks
          ? [
              h('span', { key: 'base', className: 'dvp-wave-bars dvp-wave-base' }, bars),
              h('span', { key: 'played', className: 'dvp-wave-bars dvp-wave-played', style: { clipPath: `inset(0 ${pct(1 - ratio)} 0 0)` } }, bars),
            ]
          : [h('span', { key: 'rail', className: 'dvp-rail' }), h('span', { key: 'fill', className: 'dvp-fill', style: { width: pct(ratio) } })],
        h('span', { className: 'dvp-knob', style: { left: pct(ratio) } }),
        s.hover >= 0 && dur ? h('span', { className: 'dvp-wave-line', style: { left: pct(s.hover) } }) : null,
        s.hover >= 0 && dur ? h('span', { className: 'dvp-wave-tip', style: { left: tipLeft(s.hover) } }, fmtTime(s.hover * dur)) : null)
    }

    /** 音频卡和音频台共用的一排小控件（音频台的 ±10s 在大传输键两边，withSkip 传 false） */
    function audioAux(A, t, extra, withSkip) {
      const s = A.s
      return [
        withSkip === false ? null : btn({ k: 'back', icon: I.back, size: 17, label: tr(t, 'back10'), onClick: () => A.seekBy(-10) }),
        withSkip === false ? null : btn({ k: 'fwd', icon: I.fwd, size: 17, label: tr(t, 'fwd10'), onClick: () => A.seekBy(10) }),
        btn({ k: 'rate', cls: 'dvp-rate', text: fmtRate(s.rate), label: `${tr(t, 'speed')} ${fmtRate(s.rate)} · ${tr(t, 'speedHint')}`, onClick: (e) => A.cycleRate(e && e.shiftKey ? -1 : 1) }),
        volumeCtl({ vol: s.vol, muted: s.muted, t, onMute: A.toggleMute, onSet: A.setVol }),
        btn({ k: 'loop', icon: I.loop, on: s.loop, pressed: s.loop, label: tr(t, 'loop'), onClick: A.toggleLoop }),
        ...(extra || []),
      ]
    }

    function audioTime(s) {
      const dur = s.dur > 0 && isFinite(s.dur) ? s.dur : 0
      if (s.remain && dur) return '-' + fmtTime(Math.max(0, dur - s.at))
      const total = fmtTotal(dur)
      return s.at > 0 || s.playing ? (total ? `${fmtTime(s.at)} / ${total}` : fmtTime(s.at)) : total
    }

    function AudioCard(props) {
      const { media, t, dvp } = props
      const [reason, onError, setReason] = useMediaError(media.url)
      const meta = useProbe(media.url, setReason)
      const [src, fallback] = usePlayable(media.url)
      const A = useAudio(media, { src, onError: () => { if (!fallback()) onError() } })
      const peaks = useWaveform(media.url, A.s.started, meta.size, A.s.dur)
      if (reason) return h(ErrorCard, { reason, media, t })

      const s = A.s
      const path = pathOfUrl(media.url)
      const ext = extOf(path || media.name)
      const time = audioTime(s)
      const toPane = (dest) => { const a = A.el(); if (a && !a.paused) a.pause(); openInPane(dvp, path, dest) }
      const canPane = !!paneOf(dvp) && isAbsPath(path) && !path.startsWith('\\\\') && !path.startsWith('//')
      return h('div', {
        className: 'dvp-acard' + (s.playing ? ' is-playing' : ''),
        role: 'group', tabIndex: 0, 'aria-label': media.name || tr(t, 'audioPlayer'),
        onKeyDown: A.onKey,
      },
        h('audio', A.mediaProps),
        h('div', { className: 'dvp-alead' },
          h('button', {
            type: 'button', className: 'dvp-abtn' + (s.playing ? ' is-playing' : ''), 'data-k': 'play',
            onClick: (e) => { stop(e); A.toggle() },
            'aria-label': s.playing ? t('pause', ZH.pause) : t('play', ZH.play),
            title: `${s.playing ? t('pause', ZH.pause) : t('play', ZH.play)} (Space)`,
          }, ico(s.playing ? I.pause : I.play, 16)),
          ext ? h('span', { className: 'dvp-afmt' }, ext) : null),
        h('div', { className: 'dvp-amain' },
          h('div', { className: 'dvp-ahead' },
            h('span', { className: 'dvp-aname', title: media.name }, media.name || t('media', ZH.media)),
            meta.size ? h('span', { className: 'dvp-asize' }, fmtSize(meta.size)) : null,
            time ? h('button', {
              type: 'button', className: 'dvp-atime', 'data-k': 'time',
              title: s.remain ? tr(t, 'showElapsed') : tr(t, 'showRemaining'),
              onClick: (e) => { stop(e); A.toggleRemain() },
            }, time) : null),
          waveEl(A, peaks, t, false),
          h('div', { className: 'dvp-aaux' }, ...audioAux(A, t, [
            h('span', { key: 'gap', className: 'dvp-ctl-gap' }),
            canPane ? btn({ k: 'sidebar', icon: I.sidebar, label: tr(t, 'openSidebar'), onClick: () => toPane('sidebar') }) : null,
            canPane ? btn({ k: 'float', cls: 'dvp-floatbtn', icon: I.float, label: tr(t, 'openFloat'), onClick: () => toPane('float') }) : null,
            h(OpenButton, { key: 'open', path, t, variant: 'icon', tip: 'up' }),
            h(DownloadLink, { key: 'dl', url: media.url, name: media.name, title: t('download', ZH.download) }),
          ]))))
    }

    /** 侧栏 / 悬浮窗里的音频台：居中大方，跟着主题走，打开就解波形 */
    function AudioStage(props) {
      const { media, t, path } = props
      const A = useAudio(media, { src: props.src, onError: props.onError })
      const peaks = useWaveform(media.url, true, props.size, A.s.dur)
      const s = A.s
      const dur = s.dur > 0 && isFinite(s.dur) ? s.dur : 0
      const ext = extOf(path || media.name)
      return h('div', {
        className: 'dvp-astage' + (s.playing ? ' is-playing' : ''),
        role: 'group', tabIndex: 0, 'aria-label': media.name || tr(t, 'audioPlayer'),
        onKeyDown: A.onKey,
      },
        h('audio', A.mediaProps),
        h('div', { className: 'dvp-disc' + (s.playing ? ' is-playing' : ''), 'aria-hidden': true },
          h('span', { className: 'dvp-disc-core' }, ico(I.note, 26))),
        h('div', { className: 'dvp-stitle' },
          h('b', { title: media.name }, media.name || t('media', ZH.media)),
          h('div', { className: 'dvp-stags' },
            ext ? h('span', { className: 'dvp-chip' }, ext) : null,
            props.size ? h('span', null, fmtSize(props.size)) : null,
            dur ? h('span', null, fmtTotal(dur)) : null)),
        h('div', { className: 'dvp-swave' },
          waveEl(A, peaks, t, true),
          h('div', { className: 'dvp-stimes' },
            h('span', null, fmtTime(s.at)),
            dur ? h('button', {
              type: 'button', className: 'dvp-atime', 'data-k': 'time',
              title: s.remain ? tr(t, 'showElapsed') : tr(t, 'showRemaining'),
              onClick: (e) => { stop(e); A.toggleRemain() },
            }, s.remain ? '-' + fmtTime(Math.max(0, dur - s.at)) : fmtTotal(dur)) : null)),
        h('div', { className: 'dvp-strans' },
          btn({ k: 'back', icon: I.back, size: 20, label: tr(t, 'back10'), onClick: () => A.seekBy(-10) }),
          h('button', {
            type: 'button', className: 'dvp-abtn is-big' + (s.playing ? ' is-playing' : ''), 'data-k': 'play',
            onClick: (e) => { stop(e); A.toggle() },
            'aria-label': s.playing ? t('pause', ZH.pause) : t('play', ZH.play),
            title: `${s.playing ? t('pause', ZH.pause) : t('play', ZH.play)} (Space)`,
          }, ico(s.playing ? I.pause : I.play, 22)),
          btn({ k: 'fwd', icon: I.fwd, size: 20, label: tr(t, 'fwd10'), onClick: () => A.seekBy(10) })),
        h('div', { className: 'dvp-saux' }, ...audioAux(A, t, [
          h(OpenButton, { key: 'open', path, t, variant: 'icon', tip: 'up' }),
          h(DownloadLink, { key: 'dl', url: media.url, name: media.name, title: t('download', ZH.download) }),
        ], false)))
    }

    function MediaCard(props) {
      return props.media.kind === 'audio' ? h(AudioCard, props) : h(VideoTile, props)
    }

    /** 翻译函数：优先宿主 locale 服务，查不到回退中文默认值 */
    function makeT(ctx) {
      const loc = ctx && ctx.locale
      if (loc && typeof loc.t === 'function') {
        return (k, def) => loc.t(NS + '.' + k) || loc.t(k) || def || k
      }
      return (k, def) => def || k
    }

    /** 从工具块里把播放地址挖出来 —— 多个来源都试一遍，稳一点 */
    function readMedia(block) {
      if (!block) return null
      const meta = block.presentationMeta || block.meta || {}
      const call = block.call || {}
      // 工具结果的文本内容：这个框架形态在 content 数组里（[{type:'text',text}]）
      let text = String(block.output || block.text || '')
      if (Array.isArray(block.content)) {
        text = block.content.map((c) => (c && c.text) || '').join('\n')
      }
      let url = meta.url || ''
      let kind = meta.kind || ''
      let name = meta.name || meta.title || call.title || ''
      let size = meta.size || ''

      // 兜底：从输出文本里找 /dsh-video-preview/media 开头的地址（地址单独一行，到空白为止；文件名里的括号也算）
      if (!url) {
        const m = text.match(/\/dsh-video-preview\/media\?\S+/)
        if (m) url = m[0]
        if (!name) {
          const n = text.match(/▶️\s*(.+?)（/)
          if (n) name = n[1]
        }
        const sz = text.match(/（[^（]*?([\d.]+\s*[KMG]?B)）/)
        if (sz) size = sz[1]
      }
      if (!kind) {
        const k = String(text).match(/（(视频|音频)，/)
        kind = k ? (k[1] === '音频' ? 'audio' : 'video') : 'video'
      }
      if (!url) return null
      return { url: withBase(url), kind, name, size, autoplay: !!meta.autoplay, loop: !!meta.loop }
    }

    function failedMediaPath(block, msg) {
      const meta = (block && (block.presentationMeta || block.meta)) || {}
      const raw = (meta.rawInput && meta.rawInput.path)
        || (block && block.call && block.call.path)
        || (block && block.args && block.args.path)
        || ''
      if (typeof raw === 'string' && isAbsPath(raw) && SYSTEM_MEDIA_RE.test(raw)) return raw
      const m = String(msg || '').match(/ffmpeg -i '((?:[^'\\]|'\\''|\\.)+)'/)
      if (m) {
        const unq = m[1].replace(/'\\''/g, "'")
        if (isAbsPath(unq) && SYSTEM_MEDIA_RE.test(unq)) return unq
      }
      return ''
    }

    /** 工具块里的兜底播放器（展开 play_video 的调用块才看得到） */
    function ToolView(props) {
      const block = props.block
      const t = typeof props.t === 'function' ? props.t : (k, def) => def || k
      const running = !block || block.kind === 'tool-call' || !('content' in block)
      const failed = block && (block.isError || block.error !== undefined)
      if (failed) {
        const rawErr = block.error && typeof block.error === 'object' ? block.error.message : block.error
        const msg = typeof rawErr === 'string' && rawErr.trim() ? rawErr : t('failed', ZH.failed)
        const missing = /找不到文件|不是文件/.test(msg)
        const openPath = missing ? '' : failedMediaPath(block, msg)
        const isUnsupported = !missing && /放不了|不支持|转成|转一下|转码|unsupported/i.test(msg)
        return h('div', { className: 'dvp-note', role: 'alert' },
          h('span', { className: 'dvp-err dvp-pre' }, isUnsupported ? t('unsupported', ZH.unsupported) : msg),
          openPath ? h('div', { className: 'dvp-actions' }, h(OpenButton, { path: openPath, t })) : null)
      }
      const media = running ? null : readMedia(block)
      if (!media) return h('div', { className: 'dvp-note' }, running ? t('preparing', ZH.preparing) : t('noUrl', ZH.noUrl))
      return h('div', { className: 'dvp-list' }, h(MediaCard, { key: media.url, media, t, dvp: props.dvp }))
    }

    // ── turnTail 内联播放器：这一轮 present 过的视频直接渲染在最终输出下方 ─────────
    // 官方 deliverables 把 presented 文件挂在 turn.data 上并在 turnTail 画芯片；
    // 我们在同一个链上追加一个条目，把媒体文件渲染成真正的播放器。

    function TurnTailPlayers(props) {
      const turn = props.turn
      const t = typeof props.t === 'function' ? props.t : (k, def) => def || k
      const [open, setOpen] = react.useState(false)
      const data = turn && typeof turn.data !== 'undefined' && turn.data && typeof turn.data.get === 'function' ? turn.data : null
      const rawFiles = data ? data.get('deliverables')?.presented : null
      const files = Array.isArray(rawFiles) ? rawFiles : []
      const seen = new Set()
      const items = []
      for (const f of files) {
        const p = String((f && f.path) || '')
        const isAudio = AUDIO_RE.test(p)
        // 只管播得了的格式；avi 之类留给原生文件芯片，不给一个放不出来的黑框
        if (!isAudio && !VIDEO_RE.test(p)) continue
        if (seen.has(p)) continue
        seen.add(p)
        // play_video 的 title / autoplay / loop 跟着交付文件一起写进来
        items.push({
          url: withBase('/dsh-video-preview/preview?p=' + encodeURIComponent(p)),
          kind: isAudio ? 'audio' : 'video',
          name: (typeof f.title === 'string' && f.title) || p.split(/[\\/]/).pop() || p,
          autoplay: !!f.autoplay,
          loop: !!f.loop,
        })
      }
      if (!items.length) return null
      // 多了先折叠：一轮生成一堆的时候不刷屏（多出来的只差一个就不折，省得「还有 1 个」）
      const fold = items.length > FOLD_AT + 1 && !open
      const shown = fold ? items.slice(0, FOLD_AT) : items
      const rest = items.length - shown.length
      // 两个以上视频排成网格（宽屏两列、窄了一列）；音频和放大的视频自己占一整行
      const grid = shown.filter((m) => m.kind === 'video').length >= 2
      return h('div', { className: 'dvp-list' + (grid ? ' is-grid' : '') },
        shown.map((m) => h(MediaCard, { key: m.url, media: m, t, dvp: props.dvp })),
        fold
          ? h('button', { className: 'dvp-more', type: 'button', 'aria-expanded': false, onClick: () => setOpen(true) },
              t('more', ZH.more).replace('{n}', String(rest)), ' ▾')
          : items.length > FOLD_AT + 1
            ? h('button', { className: 'dvp-more', type: 'button', 'aria-expanded': true, onClick: () => setOpen(false) }, t('less', ZH.less), ' ▴')
            : null)
    }

    // ── 侧边栏视频预览：注册 documentPreviews 渲染器，预览面板直接变播放器 ────────
    const MEDIA_EXTS = ['mp4', 'm4v', 'mov', 'webm', 'ogv', 'mkv', '3gp',
      'mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba']

    /**
     * 地址 → 地址里写的路径（照 DSH 的 parseFileAddress，一段一段解码）：
     *   dsh-resource://file/session/<会话>/<路径>  工作区里的文件是相对路径；工作区外的绝对路径前面多一个 /（地址里是 //）
     *   dsh-resource://file/absolute/<去掉开头 / 的绝对路径>  Windows 盘符（C:）开头的不补 /，UNC 是 absolute//server/share
     * 相对路径要靠宿主解析成真实路径（见 VideoPreviewBody），这里不猜。
     */
    function previewPathOf(resourceAddress) {
      let s = ''
      if (!resourceAddress) return ''
      if (typeof resourceAddress === 'string') s = resourceAddress
      else if (typeof resourceAddress.path === 'string') return resourceAddress.path
      else return ''
      if (s.indexOf('dsh-resource://') === 0) {
        if (s.indexOf('dsh-resource://file/') !== 0) return ''
        try {
          const end = s.search(/[?#]/)
          const [scope, ...rest] = s.slice('dsh-resource://file/'.length, end === -1 ? undefined : end).split('/')
          if (scope === 'session' && rest.length > 1 && rest[0]) return rest.slice(1).map(decodeURIComponent).join('/')
          if (scope === 'absolute') {
            const unc = rest[0] === '' && rest.length > 1
            const segs = (unc ? rest.slice(1) : rest).map(decodeURIComponent)
            if (!segs.length || !segs[0]) return ''
            if (unc) return '//' + segs.join('/')
            return /^[A-Za-z]:$/.test(segs[0]) ? segs.join('/') : '/' + segs.join('/')
          }
        } catch (_) { /* 编码坏了 */ }
        return ''
      }
      if (s.indexOf('file://') === 0) {
        try { return decodeURIComponent(s.replace(/^file:\/\//, '')).replace(/^\/([A-Za-z]:\/)/, '$1') } catch (_) { return '' }
      }
      return s
    }

    function VideoPreviewBody(props) {
      const t = typeof props.t === 'function' ? props.t : (k, def) => def || k
      // 宿主解析好的真实路径：会话工作区里的文件，地址里只有相对路径，得靠它（宿主给每个预览体都传了 useResource）
      const res = typeof props.useResource === 'function'
        ? props.useResource(typeof props.resourceAddress === 'string' ? props.resourceAddress : '')
        : null
      const hostPath = res && res.value && typeof res.value.absolutePath === 'string' ? res.value.absolutePath : ''
      const raw = previewPathOf(props.resourceAddress)
      const p = hostPath || (isAbsPath(raw) ? raw : '')
      const src = p ? withBase('/dsh-video-preview/preview?p=' + encodeURIComponent(p)) : ''
      const audio = AUDIO_RE.test(p)
      const [reason, onError, setReason] = useMediaError(src)
      const meta = useProbe(src, setReason)
      const [playSrc, fallback, info] = usePlayable(src)
      const subtitle = useSubtitle(src, info, !!p && !audio)
      const [dims, setDims] = react.useState({ w: 0, h: 0 })
      react.useEffect(() => { setDims({ w: 0, h: 0 }) }, [src])
      const onMediaError = () => { if (!fallback()) onError() }
      if (!p) {
        // 相对路径还在等宿主解析 / 宿主说文件不在 / 压根没有路径
        const status = res ? res.status : ''
        const key = status === 'loading' ? 'preparing' : status === 'failed' ? 'notFound' : 'noPath'
        return h('div', { className: 'dvp-pane is-msg', role: key === 'preparing' ? 'status' : undefined },
          key === 'preparing' ? h('span', { className: 'dvp-pane-skel', 'aria-hidden': true }) : null,
          h('p', { className: 'dvp-pane-text' }, t(key, ZH[key])))
      }
      const name = p.split(/[\\/]/).pop() || p
      const media = { url: src, kind: audio ? 'audio' : 'video', name }
      if (reason) return h('div', { className: 'dvp-pane is-msg' }, h(ErrorCard, { reason, media, t }))
      if (audio) {
        // 音频不再是一条黑底的系统播放条：自绘音频台，同样跟别的播放器互斥
        return h('div', { className: 'dvp-pane' },
          h(AudioStage, { key: src, media, t, path: p, src: playSrc, size: meta.size, onError: onMediaError }))
      }
      return h('div', { className: 'dvp-pane' },
        h(VideoPlayer, {
          key: src, mode: 'stage', media, t, subtitle, src: playSrc, onError: onMediaError,
          onMeta: (m) => setDims((o) => (o.w === m.w && o.h === m.h ? o : { w: m.w, h: m.h })),
        }),
        h('div', { className: 'dvp-pbar' },
          h('span', { className: 'dvp-meta-name', title: name }, name),
          dims.w && dims.h ? h('span', { className: 'dvp-meta-dim' }, `${dims.w}×${dims.h}`) : null,
          meta.size ? h('span', { className: 'dvp-meta-dim' }, fmtSize(meta.size)) : null,
          subtitle.src ? h('span', { className: 'dvp-chip', title: t('subtitle', ZH.subtitle) }, t('ccBadge', ZH.ccBadge)) : null,
          h(OpenButton, { path: p, t, variant: 'bar' }),
          h(DownloadLink, { url: src, name, title: t('download', ZH.download) })))
    }

    /**
     * 问一下现在是谁在应答 /dsh-video-preview/*：服务端每个回应都带 X-DSH-Video-Preview 头，
     * 新版的值是包名，旧版（dsh-video-preview）是 '1'。旧版还装着时新版服务端整个让开，
     * 新版客户端也得让开，不然两份抢同一批槽位。头都没有 = 路由还没挂上（宿主刚起），过一会儿再问。
     */
    function whoServes(done) {
      let stopped = false
      let timer = null
      let tries = 0
      const ask = () => {
        fetch(withBase('/dsh-video-preview/preview'), { method: 'HEAD', credentials: 'same-origin', cache: 'no-store' })
          .then((r) => r.headers.get('x-dsh-video-preview'), () => null)
          .then((who) => {
            if (stopped) return
            if (who) return done(who)
            if (++tries < 10) timer = setTimeout(ask, Math.min(1000 * 2 ** tries, 30000))
          })
      }
      ask()
      return () => { stopped = true; clearTimeout(timer) }
    }

    function apply(ctx) {
      if (!ctx || !ctx.slots) return
      if (typeof fetch !== 'function') return mount(ctx)
      const wait = () => whoServes((who) => {
        if (who === PKG) mount(ctx)
        else console.warn('[' + PKG + '] 旧版 dsh-video-preview 还装着，这份先不挂；到插件页移除旧版并重启 DSH')
      })
      if (ctx.effect) ctx.effect(wait, PKG + ': wait for server')
      else wait()
    }

    function mount(ctx) {
      ensureStyle()

      // 注册词典（en/zh）：失败不致命，t() 会回退到中文默认值
      try {
        if (ctx.locale && typeof ctx.locale.register === 'function') {
          if (ctx.effect) ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'dsh-video-preview: locale')
          else ctx.locale.register(NS, { en: EN, zh: ZH })
        } else if (ctx.locale && typeof ctx.locale.define === 'function') {
          ctx.locale.define('en', NS, EN)
          ctx.locale.define('zh', NS, ZH)
        }
      } catch (_) { /* 词典注册失败不挡播放器 */ }

      const t = makeT(ctx)
      // 侧栏服务（sidebarRight）同样是可选的：不写进 inject，用的时候再反射读；有 openResource 才出「在侧栏 / 悬浮窗打开」
      const dvp = {
        sidebar() {
          let s = null
          try { s = typeof ctx.get === 'function' ? ctx.get('sidebarRight') : ctx.sidebarRight } catch (_) { s = null }
          return s && typeof s.openResource === 'function' ? s : null
        },
      }
      const register = () => ctx.slots.register(
        { name: 'tool.call.toolview', key: 'play_video', locale: NS },
        (props) => h(ToolView, { ...props, t, dvp })
      )
      // turnTail：这一轮 present 过的媒体 → 内联播放器，直接出现在最终输出下方
      const registerTail = () => ctx.slots.register(
        { name: 'conversation.chat.turnTail', id: 'dsh-video-preview', locale: NS },
        (props) => h(TurnTailPlayers, { ...props, t, dvp })
      )
      // 侧边栏视频预览渲染器：deliverable 芯片点「在侧边栏预览」→ 这里播放
      // documentPreviews 是**可选**服务：老宿主 / 精简宿主里没有它时，只是侧边栏预览面板不接管，
      // 回复下方的播放器和工具块里的兜底播放器照常挂（以前写进 inject 里，缺服务就整个插件一直 pending）
      const registerRenderer = () => {
        // Cordis 4.2 严格校验 inject：未写进 exports.inject 的可选服务必须走 ctx.get() 反射读取
        const previews = typeof ctx.get === 'function' ? ctx.get('documentPreviews') : ctx.documentPreviews
        if (!previews || typeof previews.register !== 'function') return false
        previews.register({
          id: 'dsh-video-preview',
          extensions: MEDIA_EXTS,
          binaryExtensions: MEDIA_EXTS,
          priority: 'plugin',
          title: () => t('previewTitle', ZH.previewTitle),
          loading: 'renderer',
          wrap: false,
        })
        return true
      }
      const registerPreview = () => {
        try {
          // 服务可能比插件晚到：先试一次，没到就过会儿再试几次；一直不到就算了
          if (!registerRenderer()) {
            let tries = 0
            let timer = null
            const retry = () => {
              let ok = false
              try { ok = registerRenderer() } catch (e) { console.warn('[dsh-video-preview] 预览渲染器注册失败:', e); return }
              if (!ok && ++tries < 6) timer = setTimeout(retry, 500 * tries)
            }
            timer = setTimeout(retry, 500)
            if (ctx.effect) ctx.effect(() => () => clearTimeout(timer), 'dsh-video-preview: wait for documentPreviews')
          }
        } catch (e) { console.warn('[dsh-video-preview] 预览渲染器注册失败:', e) }
        ctx.slots.register(
          { name: 'sidebar.right.tab.document', key: 'dsh-video-preview', locale: NS },
          (props) => h(VideoPreviewBody, { ...props, t, dvp })
        )
      }

      try {
        if (typeof ctx.slots.inject === 'function') {
          ctx.slots.inject('tool.call.toolview', () => {
            try { register() } catch (e) { console.warn('[dsh-video-preview] 注册失败:', e) }
          })
          ctx.slots.inject('conversation.chat.turnTail', () => {
            try { registerTail() } catch (e) { console.warn('[dsh-video-preview] turnTail 注册失败:', e) }
          })
          ctx.slots.inject('sidebar.right.tab.document', () => {
            try { registerPreview() } catch (e) { console.warn('[dsh-video-preview] 预览槽注册失败:', e) }
          })
          return
        }
      } catch (e) { console.warn('[dsh-video-preview] slots.inject 失败，改用直接注册:', e) }

      try { register() } catch (e) { console.warn('[dsh-video-preview] 直接注册失败:', e) }
      try { registerTail() } catch (e) { console.warn('[dsh-video-preview] turnTail 直接注册失败:', e) }
      try { registerPreview() } catch (e) { console.warn('[dsh-video-preview] 预览槽直接注册失败:', e) }
    }

    exports.apply = apply
    // 注意：这里是**客户端服务名**（短的），不是包名。写包名会一直 pending。
    // documentPreviews / sidebarRight 不写进来：都是可选的，缺这些服务的宿主上也得把内联播放器挂上
    exports.inject = ['slots', 'locale']
    return module.exports
  },
})
