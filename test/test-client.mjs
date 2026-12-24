/**
 * 客户端冒烟测试（不用开 DSH）：
 *   node test/test-client.mjs
 *
 * 用假的 __ModuleLoader__ / react / slots 把 lib/client.js 跑一遍：三个挂载点都注册上，
 * 几种输入渲染不抛错，播放出错时按服务端的回应给出对应的人话。
 */
import fs from 'node:fs'

const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

// 极简 react：createElement 只记结构；useState 记在全局，方便测试里触发 setState
const states = []
const react = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => { const box = { v: init }; states.push(box); return [box.v, (v) => { box.v = typeof v === 'function' ? v(box.v) : v }] },
  useEffect: () => {},
  useRef: (v = null) => ({ current: v }),
}
const realUseState = react.useState
let mod
globalThis.window = { __ModuleLoader__: { load: ({ factory }) => { mod = factory((name) => (name === 'react' ? react : null)) } } }
globalThis.location = { href: 'http://127.0.0.1:1234/' }
new Function(src)()

const PKG = '@orderg-x/dsh-video-preview'
const tick = () => new Promise((r) => setTimeout(r, 0))
const heads = []
// 服务端每个回应都带 X-DSH-Video-Preview：新版的值是包名，旧版是 '1'；null = 路由还没挂上
const serving = (who) => async (url, init) => {
  heads.push(`${(init && init.method) || 'GET'} ${url}`)
  return { status: who === PKG ? 204 : who ? 403 : 404, ok: who === PKG, headers: { get: (k) => (k === 'x-dsh-video-preview' ? who : null) } }
}
function fakeCtx() {
  const c = { slots: [], previews: [], disposers: [] }
  c.ctx = {
    slots: { register: (opts, render) => { c.slots.push({ opts, render }); return () => {} } },
    documentPreviews: { register: (o) => c.previews.push(o) },
    locale: { register: () => {}, t: () => '' },
    effect: (fn) => { const d = fn(); if (typeof d === 'function') c.disposers.push(d) },
  }
  return c
}

// 改名后旧版 dsh-video-preview 还装着：是旧版服务端在应答，新版客户端一个槽都不挂
globalThis.fetch = serving('1')
const old = fakeCtx()
mod.apply(old.ctx)
await tick()
const oldCopyQuiet = old.slots.length === 0 && old.previews.length === 0 && heads[0] === 'HEAD /dsh-video-preview/preview'
// 路由还没挂上（宿主刚起）：先不挂，过一会儿再问；插件被停用就别再问了
heads.length = 0
globalThis.fetch = serving(null)
const early = fakeCtx()
mod.apply(early.ctx)
await tick()
const earlyQuiet = early.slots.length === 0 && heads.length === 1
early.disposers.forEach((d) => d())
await new Promise((r) => setTimeout(r, 2100))
const stopsAfterDispose = heads.length === 1

globalThis.fetch = serving(PKG)
const own = fakeCtx()
const { slots, previews, ctx } = own
mod.apply(ctx)
await tick()

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}
/** 把元素树里所有文字拼起来，顺便展开函数组件 */
function text(el) {
  if (el == null || el === false) return ''
  if (typeof el === 'string' || typeof el === 'number') return String(el)
  if (Array.isArray(el)) return el.map(text).join('')
  if (typeof el.type === 'function') return text(el.type(el.props))
  return text(el.props && el.props.children) + (el.children || []).map(text).join('')
}
/** 把最外层的函数组件展开成它画出来的东西 */
const expand = (el) => (el && typeof el.type === 'function' ? expand(el.type(el.props)) : el)
function find(el, pred) {
  return findAll(el, pred)[0] || null
}
function findAll(el, pred, out = []) {
  if (!el || typeof el !== 'object') return out
  if (Array.isArray(el)) { for (const c of el) findAll(c, pred, out); return out }
  if (typeof el.type === 'function') return findAll(el.type(el.props), pred, out)
  if (pred(el)) out.push(el)
  return findAll(el.children, pred, out)
}

check('旧版服务端在应答（改名后旧版还装着）→ 新版客户端一个槽都不挂', oldCopyQuiet, JSON.stringify({ slots: old.slots.length, heads }))
check('路由还没挂上 → 先不挂，等会儿再问', earlyQuiet)
check('插件停用后不再去问', stopsAfterDispose, heads.join(','))

const names = slots.map((s) => s.opts.name)
check('挂上 toolview / turnTail / 侧边栏三个槽', ['tool.call.toolview', 'conversation.chat.turnTail', 'sidebar.right.tab.document'].every((n) => names.includes(n)), names.join(','))
check('侧边栏预览只认播得了的格式', previews.length === 1 && previews[0].extensions.includes('mp4') && !previews[0].extensions.includes('avi'), previews[0] && previews[0].extensions.join(' '))

const slot = (n) => slots.find((s) => s.opts.name === n).render
const turn = (paths) => ({ data: { get: (k) => (k === 'deliverables' ? { presented: paths.map((p) => (typeof p === 'string' ? { path: p } : p)) } : undefined) } })

const tail = (paths) => slot('conversation.chat.turnTail')({ turn: turn(paths) })
let el = tail(['/m/a.mp4', '/m/b.mp3', '/m/c.avi', '/m/a.mp4', '/m/readme.md'])
let videos = findAll(el, (e) => e.type === 'video')
let audios = findAll(el, (e) => e.type === 'audio')
check('turnTail：mp4 + mp3 各一个播放器，avi / md 不画，重复的去掉', videos.length === 1 && audios.length === 1, `${videos.length} ${audios.length}`)
check('turnTail：视频没开播时不带系统播放条、src 带封面帧', videos[0] && videos[0].props.controls === false && videos[0].props.src.endsWith('#t=0.1'))
check('turnTail：视频卡能用键盘点开', !!find(el, (e) => e.props && e.props.role === 'button' && e.props.tabIndex === 0))
check('turnTail：音频是自绘的条（系统播放条不露）', audios[0] && !audios[0].props.controls && !!find(el, (e) => e.props && e.props.role === 'slider'))
check('turnTail：音频条上有文件名', text(el).includes('b.mp3'))
check('turnTail：没有交付文件时什么都不画', expand(tail([])) === null)
el = tail(['/m/1.mp4', '/m/2.mp4', '/m/3.mp4', '/m/4.mp4', '/m/5.mp3'])
check('turnTail：5 个 → 先露 3 个 + 「还有 2 个」', findAll(el, (e) => e.type === 'video' || e.type === 'audio').length === 3 && text(el).includes('还有 2 个媒体文件'), text(el))
el = tail(['/m/1.mp4', '/m/2.mp4', '/m/3.mp4', '/m/4.mp4'])
check('turnTail：4 个 → 全露，不折叠', findAll(el, (e) => e.type === 'video').length === 4 && !text(el).includes('还有'))
el = tail([{ path: '/m/a.mp4', title: '演示', autoplay: true, loop: true }, { path: '/m/b.mp3', loop: true }, '/m/c.mp4'])
videos = findAll(el, (e) => e.type === 'video')
audios = findAll(el, (e) => e.type === 'audio')
check('turnTail：play_video 的 title / autoplay / loop 生效', videos[0].props.autoPlay === true && videos[0].props.loop === true && text(el).includes('演示') && !text(el).includes('a.mp4'), text(el))
check('turnTail：音频的 loop 也生效', audios[0].props.loop === true && audios[0].props.autoPlay === false)
check('turnTail：没带这些参数的照旧', videos[1].props.autoPlay === false && videos[1].props.loop === false && text(el).includes('c.mp4'))

el = slot('tool.call.toolview')({ block: { kind: 'tool-call' } })
check('工具块：还在跑 → 准备播放', text(el).includes('准备播放'))
el = slot('tool.call.toolview')({ block: { content: [{ type: 'text', text: '▶️ 样片（视频，1.0 MB）\n/dsh-video-preview/media?t=abc&p=%2Fm%2Fa.mp4' }] } })
check('工具块：从输出里挖出地址', !!find(el, (e) => e.type === 'video' && e.props.src.includes('/dsh-video-preview/media?t=abc')))
el = slot('tool.call.toolview')({ block: { content: [{ type: 'text', text: `▶️ a (1).mp4（视频，1.0 MB）\n/dsh-video-preview/media?t=abc&p=${encodeURIComponent('/m/a (1).mp4')}` }] } })
check('工具块：文件名带括号，地址不截断', !!find(el, (e) => e.type === 'video' && e.props.src === `/dsh-video-preview/media?t=abc&p=${encodeURIComponent('/m/a (1).mp4')}#t=0.1`), JSON.stringify(find(el, (e) => e.type === 'video')?.props.src))
el = slot('tool.call.toolview')({ block: { content: [], isError: true, error: { message: '找不到文件：/x.mp4' } } })
check('工具块：出错显示错误', text(el).includes('找不到文件'))

const sidebar = (props) => slot('sidebar.right.tab.document')(props)
const srcOf = (e) => (find(e, (x) => x.type === 'video' || x.type === 'audio') || { props: {} }).props.src || ''
// DSH 的地址：工作区外的绝对路径在会话 id 后面是 //
el = sidebar({ resourceAddress: 'dsh-resource://file/session/s1//m/song.flac' })
check('侧边栏：音频用 audio（绝对路径地址）', !!find(el, (e) => e.type === 'audio' && e.props.src === '/dsh-video-preview/preview?p=%2Fm%2Fsong.flac'), srcOf(el))
el = sidebar({ resourceAddress: { path: '/m/clip.mov' } })
check('侧边栏：视频用 video', !!find(el, (e) => e.type === 'video'))
el = sidebar({ resourceAddress: 'dsh-resource://file/absolute/m/a%20b.mp4' })
check('侧边栏：absolute 地址', srcOf(el) === '/dsh-video-preview/preview?p=%2Fm%2Fa%20b.mp4', srcOf(el))
// 工作区里的文件：地址里是相对路径，真实路径找宿主的 useResource 要
let asked = ''
el = sidebar({ resourceAddress: 'dsh-resource://file/session/s1/out%20put.mp4', useResource: (a) => { asked = a; return { status: 'live', value: { absolutePath: '/w/out put.mp4', version: '1' } } } })
check('侧边栏：相对路径用宿主给的 absolutePath', srcOf(el) === '/dsh-video-preview/preview?p=%2Fw%2Fout%20put.mp4' && asked === 'dsh-resource://file/session/s1/out%20put.mp4', srcOf(el))
el = sidebar({ resourceAddress: 'dsh-resource://file/session/s1/out.mp4', useResource: () => ({ status: 'loading' }) })
check('侧边栏：宿主还没解析完 → 准备中，不去根目录找', srcOf(el) === '' && text(el).includes('准备播放'), srcOf(el) + text(el))
el = sidebar({ resourceAddress: 'dsh-resource://file/session/s1/out.mp4', useResource: () => ({ status: 'failed', failure: {} }) })
check('侧边栏：宿主说找不到 → 文件找不到了', srcOf(el) === '' && text(el).includes('找不到'), srcOf(el) + text(el))
el = sidebar({ resourceAddress: 'dsh-resource://file/session/s1/out.mp4' })
check('侧边栏：老宿主没有 useResource → 不把相对路径当成 /out.mp4', srcOf(el) === '' && text(el).includes('拿不到文件路径'), srcOf(el) + text(el))
el = sidebar({ resourceAddress: 'dsh-resource://file/session/s1//m/a.mp4', useResource: () => ({ status: 'loading' }) })
check('侧边栏：绝对路径地址不用等宿主', srcOf(el) === '/dsh-video-preview/preview?p=%2Fm%2Fa.mp4', srcOf(el))

// 出错诊断：HEAD 回什么就说什么
async function diagnoseWith(response, file = '/m/x.mkv') {
  globalThis.fetch = async () => response
  states.length = 0
  let video = find(tail([file]), (e) => e.type === 'video')
  video.props.onError()
  await new Promise((r) => setTimeout(r, 0))
  const errBox = states.find((s) => s.v && typeof s.v === 'object' && typeof s.v.reason === 'string' && s.v.reason)
  const reason = errBox ? errBox.v.reason : ''
  // 用诊断结果重新渲染一次，拿到要显示的字
  react.useState = (init) => [init && typeof init === 'object' && 'reason' in init ? { ...init, reason } : init, () => {}]
  const shown = text(tail([file]))
  const hasOpen = !!find(tail([file]), (e) => e.type === 'button' && e.props.className === 'dvp-open')
  const hasCode = !!find(tail([file]), (e) => e.props && e.props.className === 'dvp-code')
  react.useState = realUseState
  return { reason, text: shown, hasOpen, hasCode }
}
const ok = (status) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => (k === 'x-dsh-video-preview' ? '1' : null) } })
let d = await diagnoseWith(ok(200))
check('出错 + 服务端 200 → 简短提示不支持，附系统打开，不堆命令行', d.reason === 'unsupported' && d.text.includes('不支持') && d.hasOpen && !d.hasCode && !d.text.includes('ffmpeg'), d.text)
d = await diagnoseWith(ok(404))
check('出错 + 404 → 文件找不到了', d.reason === 'notFound' && d.text.includes('找不到'), d.text)
for (const marked of [true, false]) {
  const response = (status) => marked ? ok(status) : { status, ok: false, headers: { get: () => null } }
  d = await diagnoseWith(response(401))
  check(`出错 + 401（${marked ? '插件' : '宿主'}）→ 提示重新登录`, d.reason === 'unauthorized' && d.text.includes('重新登录'), d.text)
  d = await diagnoseWith(response(403))
  check(`出错 + 403（${marked ? '插件' : '宿主'}）→ 没有权限`, d.reason === 'denied' && d.text.includes('没有权限'), d.text)
}
d = await diagnoseWith({ status: 404, ok: false, headers: { get: () => null } })
check('出错 + 不是插件回的 404 → 服务没挂上，提示重启', d.reason === 'noServer' && d.text.includes('重启'), d.text)

// Cordis 4.2 严格 inject：直接读 ctx.documentPreviews 抛错，必须走 ctx.get('documentPreviews')
{
  globalThis.fetch = serving(PKG)
  const strict = { slots: [], previews: [], disposers: [] }
  const docSvc = { register: (o) => strict.previews.push(o) }
  const strictCtx = {
    slots: { register: (opts, render) => { strict.slots.push({ opts, render }); return () => {} } },
    locale: { register: () => {}, t: () => '' },
    get: (name) => (name === 'documentPreviews' ? docSvc : undefined),
    effect: (fn) => { const d = fn(); if (typeof d === 'function') strict.disposers.push(d) },
  }
  Object.defineProperty(strictCtx, 'documentPreviews', {
    get() { throw new Error('cannot get property "documentPreviews" without inject') },
  })
  mod.apply(strictCtx)
  await tick()
  strict.disposers.forEach((d) => d())
  check('Cordis 严格 inject：走 ctx.get("documentPreviews") 成功注册侧边栏预览', strict.previews.length === 1 && strict.slots.length === 3, JSON.stringify({ p: strict.previews.length, s: strict.slots.length }))
}

// play_video 对 .avi 报错时，工具块出错卡应附带「用系统播放器打开」按钮
{
  const tool = slot('tool.call.toolview')
  const aviErr = tool({
    block: {
      isError: true,
      error: "DSH 的播放器（Chromium 内核）放不了 .avi 格式。先转成 .mp4 再播：\nffmpeg -i '/m/clip.avi' -c:v libx264 '/m/clip-h264.mp4'",
      presentationMeta: { rawInput: { path: '/m/clip.avi' } },
    },
  })
  const btn = find(aviErr, (e) => e.type === 'button' && e.props.className === 'dvp-open')
  check('工具块 .avi 报错 → 附带「用系统播放器打开」按钮', !!btn && text(btn).includes('用系统播放器打开'), text(aviErr))
  const missingErr = tool({
    block: { isError: true, error: '找不到文件：/m/missing.avi', presentationMeta: { rawInput: { path: '/m/missing.avi' } } },
  })
  check('工具块找不到文件 → 不出系统打开按钮', !find(missingErr, (e) => e.type === 'button' && e.props.className === 'dvp-open'))
}

// ── 旗舰播放器：下面的用例要点按钮、再渲染看结果，换一个带状态的最小 hooks ──────────
// 按调用顺序存 state / ref（跨渲染保留，跟真 React 一样），effect 攒着手动跑；整棵树一次展开完再查
const baseHooks = { useState: react.useState, useRef: react.useRef, useEffect: react.useEffect }
function resolve(node) {
  if (node == null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(resolve)
  if (typeof node.type === 'function') return resolve(node.type(node.props))
  return { ...node, children: (node.children || []).map(resolve) }
}
function stateful() {
  const hooks = []
  let at = 0
  let effects = []
  react.useState = (init) => { const k = at++; if (!(k in hooks)) hooks[k] = init; return [hooks[k], (v) => { hooks[k] = typeof v === 'function' ? v(hooks[k]) : v }] }
  react.useRef = (v = null) => { const k = at++; if (!(k in hooks)) hooks[k] = { current: v }; return hooks[k] }
  react.useEffect = (fn) => { at++; effects.push(fn) }
  return {
    render: (fn) => { at = 0; effects = []; return resolve(fn()) },
    effects: async () => { const list = effects; effects = []; list.forEach((fn) => fn()); for (let i = 0; i < 6; i++) await tick() },
  }
}
const restoreHooks = () => Object.assign(react, baseHooks)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const byK = (tree, k) => find(tree, (e) => e.props && e.props['data-k'] === k)
const hasClass = (e, c) => !!(e && e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(c))
const byClass = (tree, c) => find(tree, (e) => hasClass(e, c))
const ev = (extra = {}) => ({ prevented: false, stopPropagation() {}, preventDefault() { this.prevented = true }, target: { tagName: 'DIV' }, currentTarget: {}, ...extra })
function fakeMedia(over = {}) {
  return {
    paused: true, ended: false, muted: false, volume: 1, playbackRate: 1, defaultPlaybackRate: 1,
    currentTime: 0, duration: 60, loop: false, videoWidth: 1920, videoHeight: 1080,
    textTracks: [{ mode: 'showing' }], buffered: { length: 0 }, plays: 0,
    play() { this.paused = false; this.plays++; return Promise.resolve() },
    pause() { this.paused = true },
    ...over,
  }
}
const calls = []
/** 假服务端：HEAD 带插件头和文件大小，字幕探测按 subs 决定，GET 媒体给一段字节，POST /open 成功 */
function fakeServer({ size = 2 * 1024 * 1024, subs = false } = {}) {
  calls.length = 0
  return async (url, init) => {
    const u = String(url)
    const method = (init && init.method) || 'GET'
    calls.push(`${method} ${u}`)
    const head = { get: (k) => (k === 'x-dsh-video-preview' ? PKG : k === 'x-dsh-video-size' ? String(size) : null) }
    if (u.startsWith('/dsh-video-preview/subtitle')) return { status: subs ? 200 : 404, ok: subs, headers: head }
    if (u.startsWith('/dsh-video-preview/open')) return { status: 200, ok: true, headers: head, text: async () => '{"ok":true}', body: init && init.body }
    if (method === 'GET') return { status: 200, ok: true, headers: head, arrayBuffer: async () => new ArrayBuffer(64) }
    return { status: 200, ok: true, headers: head }
  }
}
/** 把 <video> / <audio> 和播放器根节点接上假元素（ref 跨渲染保留，接一次就行） */
function attach(tree, type, fake) {
  const m = find(tree, (e) => e.type === type)
  m.props.ref.current = fake
  return m
}

// 网格：两个以上视频才排网格；音频卡占整行
{
  const grid = tail(['/m/1.mp4', '/m/2.mp4', '/m/3.mp3'])
  const list = find(grid, (e) => hasClass(e, 'dvp-list'))
  check('多视频：2 个以上视频排成自适应网格', hasClass(list, 'is-grid'), list && list.props.className)
  const single = find(tail(['/m/1.mp4', '/m/3.mp3']), (e) => hasClass(e, 'dvp-list'))
  check('多视频：只有 1 个视频不排网格', !hasClass(single, 'is-grid'))
}

// 视频卡：自研控制条、尺寸、键盘、放大、影院
{
  globalThis.fetch = fakeServer({ subs: true })
  const S = stateful()
  const draw = () => S.render(() => tail(['/m/clip.mp4']))
  let tree = draw()
  const fv = fakeMedia()
  let video = attach(tree, 'video', fv)
  const froot = { fs: 0, requestFullscreen() { this.fs++; return Promise.resolve() } }
  byClass(tree, 'dvp-player').props.ref.current = froot
  check('视频卡：没有侧栏服务 → 不出「在侧栏 / 悬浮窗打开」', !byK(tree, 'sidebar') && !byK(tree, 'float'))
  check('视频卡：顶栏有放大 / 影院 / 系统打开 / 下载', ['expand', 'theater', 'open', 'download'].every((k) => byK(tree, k)))
  check('视频卡：没开播是封面态，不出控制条', !byK(tree, 'play') && !!find(tree, (e) => e.props && e.props.role === 'button' && e.props.tabIndex === 0))
  check('视频卡：载入前有骨架微光', !!byClass(tree, 'dvp-skel') && !hasClass(byClass(tree, 'dvp-player'), 'is-ready'))
  await S.effects()
  tree = draw()
  video = find(tree, (e) => e.type === 'video')
  video.props.onLoadedMetadata({ currentTarget: fv })
  video.props.onLoadedData({ currentTarget: fv })
  tree = draw()
  const card = byClass(tree, 'dvp-vcard')
  const meta = byClass(tree, 'dvp-meta')
  check('视频卡：按真实比例出宽（横屏 236 高 → 420 宽）', card.props.style.width === 'min(100%, 420px)', card.props.style.width)
  check('视频卡：常显元信息行（文件名 / MP4 / 时长 / 大小 / 字幕）', ['clip.mp4', 'MP4', '1:00', '2.0 MB', '字幕'].every((s) => text(meta).includes(s)), text(meta))
  check('视频卡：骨架在首帧出来后撤掉', hasClass(byClass(tree, 'dvp-player'), 'is-ready'))
  check('视频卡：有同名字幕时挂默认轨道，不加 crossOrigin（同源）', !!find(tree, (e) => e.type === 'track' && e.props.default === true) && find(tree, (e) => e.type === 'video').props.crossOrigin === undefined)

  // 键盘点开：从头带声音播，控制条出来
  fv.currentTime = 3
  fv.muted = true
  byClass(tree, 'dvp-player').props.onKeyDown(ev({ key: 'Enter' }))
  find(tree, (e) => e.type === 'video').props.onPlay({ currentTarget: fv })
  tree = draw()
  check('视频卡：回车开播 → 取消静音、从头放', fv.plays === 1 && fv.muted === false && fv.currentTime === 0)
  check('视频卡：开播后换成自研控制条（播放 / 时间 / 进度 / 倍速 / 音量 / 字幕 / 全屏）', ['play', 'time', 'seek', 'rate', 'mute', 'volume', 'cc', 'fs'].every((k) => byK(tree, k)) && find(tree, (e) => e.type === 'video').props.controls === false)
  check('视频卡：开播后顶栏操作照样在', ['expand', 'theater', 'open', 'download'].every((k) => byK(tree, k)))
  check('视频卡：没有画中画能力时不出画中画按钮', !byK(tree, 'pip'))

  // 倍速：点一下往上切，Shift 往回
  byK(tree, 'rate').props.onClick(ev())
  tree = draw()
  check('倍速：1× → 1.25×', fv.playbackRate === 1.25 && text(byK(tree, 'rate')) === '1.25×', text(byK(tree, 'rate')))
  byK(tree, 'rate').props.onClick(ev({ shiftKey: true }))
  tree = draw()
  check('倍速：Shift 点 → 回到 1×', fv.playbackRate === 1 && text(byK(tree, 'rate')) === '1×')
  for (let i = 0; i < 4; i++) { byK(tree, 'rate').props.onClick(ev()); tree = draw() }
  check('倍速：一路切到 2× 再回 0.5×', fv.playbackRate === 0.5, String(fv.playbackRate))
  for (let i = 0; i < 2; i++) { byK(tree, 'rate').props.onClick(ev()); tree = draw() }

  // 字幕开关：直接切 textTracks[0].mode
  check('字幕：默认打开（按钮按下）', byK(tree, 'cc').props['aria-pressed'] === true)
  byK(tree, 'cc').props.onClick(ev())
  tree = draw()
  check('字幕：点一下 → 轨道 hidden，按钮弹起', fv.textTracks[0].mode === 'hidden' && byK(tree, 'cc').props['aria-pressed'] === false)
  byClass(tree, 'dvp-player').props.onKeyDown(ev({ key: 'c' }))
  tree = draw()
  check('字幕：按 C → 轨道 showing，并有提示', fv.textTracks[0].mode === 'showing' && text(byClass(tree, 'dvp-flash')).includes('字幕已打开'))

  // 时间：点一下看剩余
  fv.currentTime = 15
  find(tree, (e) => e.type === 'video').props.onTimeUpdate({ currentTarget: fv })
  tree = draw()
  check('时间：当前 / 总时长', text(byK(tree, 'time')) === '0:15 / 1:00', text(byK(tree, 'time')))
  byK(tree, 'time').props.onClick(ev())
  tree = draw()
  check('时间：点一下 → 剩余 -0:45', text(byK(tree, 'time')) === '-0:45', text(byK(tree, 'time')))
  byK(tree, 'time').props.onClick(ev())
  tree = draw()

  // 键盘快捷键
  const key = (k) => { byClass(tree, 'dvp-player').props.onKeyDown(ev({ key: k })); tree = draw() }
  key('ArrowRight')
  check('键盘：→ 前进 5 秒', fv.currentTime === 20, String(fv.currentTime))
  key('ArrowLeft')
  check('键盘：← 后退 5 秒', fv.currentTime === 15)
  key('ArrowDown')
  check('键盘：↓ 音量 -10%，有提示', fv.volume === 0.9 && text(byClass(tree, 'dvp-flash')) === '90%', `${fv.volume} ${text(byClass(tree, 'dvp-flash'))}`)
  key('ArrowUp')
  check('键盘：↑ 音量 +10%', fv.volume === 1)
  key('m')
  check('键盘：M 静音', fv.muted === true && text(byClass(tree, 'dvp-flash')) === '已静音')
  key('M')
  check('键盘：再按 M 取消静音', fv.muted === false)
  key('f')
  check('键盘：F 全屏（整个播放器进全屏，控制条跟着）', froot.fs === 1)
  fv.paused = false
  key(' ')
  check('键盘：空格暂停', fv.paused === true)
  key(' ')
  check('键盘：再按空格继续', fv.paused === false)

  // 原地放大 / 缩小
  byK(tree, 'expand').props.onClick(ev())
  tree = draw()
  let c2 = byClass(tree, 'dvp-vcard')
  check('放大：撑满一整行，高最多 480', hasClass(c2, 'is-span') && c2.props.style.width === 'min(100%, 853px)' && byK(tree, 'expand').props['aria-label'] === '缩小', c2.props.style.width)
  byK(tree, 'expand').props.onClick(ev())
  tree = draw()
  c2 = byClass(tree, 'dvp-vcard')
  check('放大：再点收回原尺寸', !hasClass(c2, 'is-span') && c2.props.style.width === 'min(100%, 420px)')

  // 影院灯箱：暂停原卡片、从当前进度续播；关掉写回进度
  fv.paused = false
  fv.currentTime = 12.5
  const playsBefore = fv.plays
  byK(tree, 'theater').props.onClick(ev())
  tree = draw()
  const lightbox = byClass(tree, 'dvp-theater')
  const videos2 = findAll(tree, (e) => e.type === 'video')
  check('影院：打开 → 视口级灯箱 + 第二个播放器，原卡片暂停', !!lightbox && lightbox.props.role === 'dialog' && videos2.length === 2 && fv.paused === true)
  const ftv = fakeMedia({ volume: 0.5 })
  videos2[1].props.ref.current = ftv
  videos2[1].props.onLoadedMetadata({ currentTarget: ftv })
  check('影院：从卡片当前进度接着播', ftv.currentTime === 12.5 && ftv.plays === 1 && ftv.volume === 1, `${ftv.currentTime} ${ftv.plays} ${ftv.volume}`)
  check('影院：灯箱里也是自研控制条，不露原生', videos2[1].props.controls === false && !!byClass(lightbox, 'is-theater'))
  ftv.currentTime = 31
  byClass(byClass(tree, 'dvp-theater'), 'dvp-player').props.onKeyDown(ev({ key: 'Escape' }))
  tree = draw()
  check('影院：Esc 退出 → 进度写回卡片并接着播', !byClass(tree, 'dvp-theater') && fv.currentTime === 31 && fv.plays === playsBefore + 1 && fv.muted === false && ftv.paused === true, `${fv.currentTime} ${fv.plays}`)
  byK(tree, 'theater').props.onClick(ev())
  tree = draw()
  const scrim = byClass(tree, 'dvp-theater')
  const same = {}
  scrim.props.onClick(ev({ target: same, currentTarget: same }))
  tree = draw()
  check('影院：点暗处也能退出', !byClass(tree, 'dvp-theater'))
  byK(tree, 'theater').props.onClick(ev())
  tree = draw()
  byK(byClass(tree, 'dvp-theater'), 'close').props.onClick(ev())
  tree = draw()
  check('影院：关闭键退出', !byClass(tree, 'dvp-theater'))
  restoreHooks()
}

// 竖屏视频：按真实比例竖着放，不硬撑 200 宽
{
  globalThis.fetch = fakeServer()
  const S = stateful()
  const draw = () => S.render(() => tail(['/m/phone.mp4']))
  let tree = draw()
  const fv = fakeMedia({ videoWidth: 1080, videoHeight: 1920 })
  attach(tree, 'video', fv).props.onLoadedMetadata({ currentTarget: fv })
  tree = draw()
  const card = byClass(tree, 'dvp-vcard')
  const player = byClass(tree, 'dvp-player')
  check('竖屏：320 高 → 180 宽，画面比例 9:16', card.props.style.width === 'min(100%, 180px)' && player.props.style.aspectRatio === '0.5625', `${card.props.style.width} ${player.props.style.aspectRatio}`)
  restoreHooks()
}

// 悬停预览：停 250ms 才静音预览，快速划过不闪
{
  globalThis.fetch = fakeServer()
  const S = stateful()
  const draw = () => S.render(() => tail(['/m/hover.mp4']))
  let tree = draw()
  const fv = fakeMedia()
  attach(tree, 'video', fv)
  const root = () => byClass(tree, 'dvp-player')
  root().props.onMouseEnter()
  await sleep(100)
  root().props.onMouseLeave()
  await sleep(250)
  check('悬停预览：快速划过（<250ms）不开播', fv.plays === 0)
  root().props.onMouseEnter()
  await sleep(300)
  tree = draw()
  check('悬停预览：停够 250ms → 静音循环预览', fv.plays === 1 && fv.muted === true && fv.loop === true && hasClass(root(), 'is-previewing'))
  root().props.onMouseLeave()
  tree = draw()
  check('悬停预览：移开 → 停下回到封面帧', fv.paused === true && fv.currentTime === 0.1 && !hasClass(root(), 'is-previewing'))
  restoreHooks()
}

// 画中画按能力显隐
{
  globalThis.fetch = fakeServer()
  globalThis.document = { pictureInPictureEnabled: true, querySelectorAll: () => [] }
  const S = stateful()
  const draw = () => S.render(() => tail(['/m/pip.mp4']))
  let tree = draw()
  const fv = fakeMedia({ requestPictureInPicture() { this.pipAsked = true; return Promise.resolve() } })
  attach(tree, 'video', fv)
  byClass(tree, 'dvp-player').props.onKeyDown(ev({ key: ' ' }))
  tree = draw()
  check('画中画：浏览器支持时出按钮', !!byK(tree, 'pip'))
  byK(tree, 'pip').props.onClick(ev())
  check('画中画：点了请求进画中画', fv.pipAsked === true)
  delete globalThis.document
  restoreHooks()
}

// 侧栏 / 悬浮窗：有 sidebarRight.openResource 才出按钮，点了先暂停再按 DSH 的地址格式打开
{
  globalThis.fetch = serving(PKG)
  const opened = []
  const sidebarRight = { openResource(address, options) { opened.push({ address, options, self: this }) } }
  const reg = []
  const paneCtx = {
    slots: { register: (opts, render) => { reg.push({ opts, render }); return () => {} } },
    locale: { register: () => {}, t: () => '' },
    get: (name) => (name === 'sidebarRight' ? sidebarRight : undefined),
    effect: (fn) => { fn() },
  }
  Object.defineProperty(paneCtx, 'sidebarRight', { get() { throw new Error('cannot get property "sidebarRight" without inject') } })
  mod.apply(paneCtx)
  await tick()
  const paneTail = (paths) => reg.find((s) => s.opts.name === 'conversation.chat.turnTail').render({ turn: turn(paths) })
  globalThis.fetch = fakeServer()
  const S = stateful()
  let tree = S.render(() => paneTail(['/m/a b.mp4']))
  const fv = fakeMedia({ paused: false })
  attach(tree, 'video', fv)
  check('侧栏服务在：视频卡顶栏出「在侧栏打开 / 悬浮窗打开」', !!byK(tree, 'sidebar') && !!byK(tree, 'float'))
  byK(tree, 'sidebar').props.onClick(ev())
  check('在侧栏打开：先暂停内联播放，地址照 absoluteFileAddress', fv.paused === true && opened[0] && opened[0].address === 'dsh-resource://file/absolute/m/a%20b.mp4' && opened[0].options.destination === 'sidebar' && opened[0].self === sidebarRight, JSON.stringify(opened[0] && { a: opened[0].address, o: opened[0].options }))
  byK(tree, 'float').props.onClick(ev())
  check('悬浮窗打开：destination = float', opened[1] && opened[1].options.destination === 'float')
  sidebarRight.mounted = { getSnapshot: () => 's/1' }
  byK(tree, 'sidebar').props.onClick(ev())
  check('会话地址保留 POSIX 路径并编码会话 ID', opened.at(-1).address === 'dsh-resource://file/session/s%2F1//m/a%20b.mp4')
  sidebarRight.mounted.getSnapshot = () => undefined
  const prior = opened.length
  byK(tree, 'sidebar').props.onClick(ev())
  check('没有挂载会话时不开错误的资源', opened.length === prior)
  delete sidebarRight.mounted
  opened.pop()

  restoreHooks()

  const S2 = stateful()
  tree = S2.render(() => paneTail(['C:/Users/me/clip 1.mp4']))
  byK(tree, 'sidebar').props.onClick(ev())
  check('Windows 路径：盘符冒号不转义', opened[2] && opened[2].address === 'dsh-resource://file/absolute/C:/Users/me/clip%201.mp4', opened[2] && opened[2].address)
  sidebarRight.mounted = { getSnapshot: () => 's2' }
  byK(tree, 'float').props.onClick(ev())
  check('Windows 悬浮窗使用带会话的盘符地址', opened.at(-1).address === 'dsh-resource://file/session/s2/C:/Users/me/clip%201.mp4')
  delete sidebarRight.mounted
  opened.pop()
  restoreHooks()

  const S3 = stateful()
  tree = S3.render(() => paneTail(['/m/song.mp3']))
  const fa = fakeMedia({ paused: false })
  attach(tree, 'audio', fa)
  byK(tree, 'float').props.onClick(ev())
  check('音频卡也能开到悬浮窗（先暂停）', fa.paused === true && opened[3] && opened[3].address === 'dsh-resource://file/absolute/m/song.mp3' && opened[3].options.destination === 'float')
  restoreHooks()

  // 地址往返：拼出来的地址交给侧栏预览，还原成同一个路径
  const paneBody = reg.find((s) => s.opts.name === 'sidebar.right.tab.document').render
  const back = (p) => srcOf(paneBody({ resourceAddress: '' + 'dsh-resource://file/absolute/' + (p.startsWith('//') ? '/' : '') + p.replace(/^\/+/, '').split('/').map((x) => encodeURIComponent(x).replace(/%3A/gi, ':')).join('/') }))
  check('侧栏地址往返：POSIX / Windows / UNC 都还原成原路径', ['/m/a b.mp4', 'C:/Users/me/a b.mp4', '//srv/share/x.mp4'].every((p) => back(p) === '/dsh-video-preview/preview?p=' + encodeURIComponent(p)), ['/m/a b.mp4', 'C:/Users/me/a b.mp4', '//srv/share/x.mp4'].map(back).join(' | '))
}
{
  el = sidebar({ resourceAddress: 'dsh-resource://file/absolute/C:/Users/me/a%20b.mp4' })
  check('侧边栏：Windows absolute 地址不多拼前导 /', srcOf(el) === '/dsh-video-preview/preview?p=' + encodeURIComponent('C:/Users/me/a b.mp4'), srcOf(el))
  el = sidebar({ resourceAddress: 'dsh-resource://file/absolute//srv/share/x.mp4' })
  check('侧边栏：UNC absolute 地址', srcOf(el) === '/dsh-video-preview/preview?p=' + encodeURIComponent('//srv/share/x.mp4'), srcOf(el))
}

// 音频卡：自绘控件 + 按需真实波形
class FakeOffline {
  constructor(...args) { FakeOffline.made.push(args) }
  decodeAudioData() {
    FakeOffline.decodes++
    if (FakeOffline.fail) return Promise.reject(new Error('bad data'))
    const data = Float32Array.from({ length: 6400 }, (_, i) => Math.sin(i / 40) * (0.2 + i / 8000))
    return Promise.resolve({ numberOfChannels: 1, getChannelData: () => data })
  }
}
FakeOffline.made = []
FakeOffline.decodes = 0
FakeOffline.fail = false
globalThis.OfflineAudioContext = FakeOffline
const gets = () => calls.filter((c) => c.startsWith('GET /dsh-video-preview/preview')).length
{
  globalThis.fetch = fakeServer({ size: 1024 * 1024 })
  const S = stateful()
  const draw = () => S.render(() => tail(['/m/song.mp3']))
  let tree = draw()
  const fa = fakeMedia({ duration: 120 })
  attach(tree, 'audio', fa)
  check('音频卡：没有原生播放条，格式微标 MP3', !find(tree, (e) => e.type === 'audio').props.controls && text(byClass(tree, 'dvp-afmt')) === 'MP3')
  check('音频卡：没解码前是细轨（可拖、可读屏）', hasClass(byK(tree, 'seek'), 'is-flat') && byK(tree, 'seek').props.role === 'slider')
  await S.effects()
  tree = draw()
  find(tree, (e) => e.type === 'audio').props.onLoadedMetadata({ currentTarget: fa })
  tree = draw()
  await S.effects()
  check('波形：没点播放不去下载解码', gets() === 0 && FakeOffline.decodes === 0)
  byK(tree, 'play').props.onClick(ev())
  find(tree, (e) => e.type === 'audio').props.onPlay({ currentTarget: fa })
  tree = draw()
  check('音频卡：点播放开播', fa.plays === 1)
  await S.effects()
  tree = draw()
  const wave = byK(tree, 'seek')
  check('波形：点了播放 → 单独下载解码出 64 根柱子', !hasClass(wave, 'is-flat') && findAll(byClass(wave, 'dvp-wave-base'), (e) => e.type === 'i').length === 64 && gets() === 1, `${gets()} ${wave && wave.props.className}`)
  check('波形：离线上下文按 8 kHz 解、不碰 <audio> 的 crossOrigin', JSON.stringify(FakeOffline.made[0]) === '[1,1,8000]' && find(tree, (e) => e.type === 'audio').props.crossOrigin === undefined)
  fa.currentTime = 30
  find(tree, (e) => e.type === 'audio').props.onTimeUpdate({ currentTarget: fa })
  tree = draw()
  check('波形：已播部分按进度裁出来', byClass(byK(tree, 'seek'), 'dvp-wave-played').props.style.clipPath === 'inset(0 75% 0 0)', byClass(byK(tree, 'seek'), 'dvp-wave-played').props.style.clipPath)
  check('音频卡：时间显示 当前 / 总时长', text(byK(tree, 'time')) === '0:30 / 2:00', text(byK(tree, 'time')))

  // ±10s / 倍速 / 循环 / 空格 / M
  byK(tree, 'back').props.onClick(ev()); tree = draw()
  check('音频卡：后退 10 秒', fa.currentTime === 20)
  byK(tree, 'fwd').props.onClick(ev()); tree = draw()
  check('音频卡：前进 10 秒', fa.currentTime === 30)
  const rates = []
  for (let i = 0; i < 4; i++) { byK(tree, 'rate').props.onClick(ev()); tree = draw(); rates.push(fa.playbackRate) }
  check('音频卡：倍速循环 1.25 → 1.5 → 2 → 1', rates.join(',') === '1.25,1.5,2,1', rates.join(','))
  check('音频卡：循环默认跟 media.loop（关）', byK(tree, 'loop').props['aria-pressed'] === false && find(tree, (e) => e.type === 'audio').props.loop === false)
  byK(tree, 'loop').props.onClick(ev()); tree = draw()
  check('音频卡：点循环 → 打开', fa.loop === true && byK(tree, 'loop').props['aria-pressed'] === true && find(tree, (e) => e.type === 'audio').props.loop === true)
  const acard = () => byClass(tree, 'dvp-acard')
  acard().props.onKeyDown(ev({ key: ' ' })); tree = draw()
  check('音频卡：聚焦按空格暂停', fa.paused === true)
  acard().props.onKeyDown(ev({ key: 'ArrowRight' })); tree = draw()
  check('音频卡：→ 前进 5 秒', fa.currentTime === 35)
  acard().props.onKeyDown(ev({ key: 'm' })); tree = draw()
  check('音频卡：M 静音', fa.muted === true)
  const onBtn = { tagName: 'BUTTON' }
  acard().props.onKeyDown(ev({ key: ' ', target: onBtn })); tree = draw()
  check('音频卡：焦点在按钮上时空格交给按钮，不重复触发', fa.paused === true)

  // 用系统播放器打开
  byK(tree, 'open').props.onClick(ev())
  for (let i = 0; i < 4; i++) await tick()
  tree = draw()
  check('音频卡：用系统播放器打开 → POST /open，带上路径并提示', calls.includes('POST /dsh-video-preview/open') && text(byClass(tree, 'dvp-tip')).includes('已用系统播放器打开'), text(byClass(tree, 'dvp-tip')))
  restoreHooks()

  // 缓存：同一个文件的另一张卡直接出波形，不再下载
  const S2 = stateful()
  const before = gets()
  tree = S2.render(() => tail(['/m/song.mp3']))
  await S2.effects()
  check('波形缓存：同一文件第二张卡直接出波形，不重复下载', !hasClass(byK(tree, 'seek'), 'is-flat') && gets() === before)
  restoreHooks()
}
// 波形降级：太大 / 解码失败 / 环境不支持 → 细轨，播放不受影响
async function waveCase(name, { size = 1024 * 1024, fail = false, noCtx = false } = {}) {
  globalThis.fetch = fakeServer({ size })
  FakeOffline.fail = fail
  if (noCtx) delete globalThis.OfflineAudioContext
  const S = stateful()
  const draw = () => S.render(() => tail([`/m/${name}.wav`]))
  let tree = draw()
  const fa = fakeMedia({ duration: 30 })
  attach(tree, 'audio', fa)
  await S.effects()
  tree = draw()
  find(tree, (e) => e.type === 'audio').props.onLoadedMetadata({ currentTarget: fa })
  tree = draw()
  byK(tree, 'play').props.onClick(ev())
  tree = draw()
  await S.effects()
  tree = draw()
  restoreHooks()
  FakeOffline.fail = false
  globalThis.OfflineAudioContext = FakeOffline
  return { flat: hasClass(byK(tree, 'seek'), 'is-flat'), played: fa.plays === 1, gets: calls.filter((c) => c.startsWith('GET /dsh-video-preview/preview')).length }
}
{
  let r = await waveCase('big', { size: 20 * 1024 * 1024 })
  check('波形降级：超过 15 MB 不下载，退回细轨', r.flat && r.played && r.gets === 0, JSON.stringify(r))
  r = await waveCase('broken', { fail: true })
  check('波形降级：解码失败静默退回细轨，照样能播', r.flat && r.played && r.gets === 1, JSON.stringify(r))
  r = await waveCase('noctx', { noCtx: true })
  check('波形降级：没有 AudioContext 不下载，退回细轨', r.flat && r.played && r.gets === 0, JSON.stringify(r))
  r = await waveCase('unknown', { size: 0 })
  check('波形降级：大小未知不下载', r.flat && r.played && r.gets === 0, JSON.stringify(r))
}

// 侧栏音频：自研音频台，不再是黑底原生 <audio controls>；同样全局互斥；打开就解波形
{
  globalThis.fetch = fakeServer({ size: 1024 * 1024 })
  const S = stateful()
  const draw = () => S.render(() => sidebar({ resourceAddress: 'dsh-resource://file/absolute/m/stage.flac' }))
  let tree = draw()
  const audio = find(tree, (e) => e.type === 'audio')
  const fa = fakeMedia({ duration: 200 })
  audio.props.ref.current = fa
  check('侧栏音频：走自研音频台，没有原生控制条', !!byClass(tree, 'dvp-astage') && !audio.props.controls && hasClass(audio, 'dvp-media'))
  check('侧栏音频：大传输键（-10s / 播放 / +10s）+ 倍速 / 音量 / 循环 / 系统打开 / 下载', ['back', 'play', 'fwd', 'rate', 'mute', 'loop', 'open', 'download'].every((k) => byK(tree, k)))
  const other = { paused: false, muted: false, pause() { this.paused = true } }
  const quiet = { paused: false, muted: true, pause() { this.paused = true } }
  globalThis.document = { querySelectorAll: (sel) => (sel === '.dvp-media' ? [other, quiet, fa] : []) }
  audio.props.onPlay({ currentTarget: fa })
  delete globalThis.document
  check('侧栏音频：开播时把别的有声播放器停掉（静音预览不管）', other.paused === true && quiet.paused === false)
  await S.effects()
  tree = draw()
  find(tree, (e) => e.type === 'audio').props.onLoadedMetadata({ currentTarget: fa })
  tree = draw()
  await S.effects()
  tree = draw()
  check('侧栏音频：打开就解出波形（大号）', hasClass(byK(tree, 'seek'), 'is-big') && !hasClass(byK(tree, 'seek'), 'is-flat'))
  check('侧栏音频：标签里有格式 / 大小 / 时长', ['FLAC', '1.0 MB', '3:20'].every((s) => text(byClass(tree, 'dvp-stags')).includes(s)), text(byClass(tree, 'dvp-stags')))
  restoreHooks()
}

// 侧栏视频：同一套控制条停靠在下面，底栏元信息（尺寸 / 大小）跟主题走
{
  globalThis.fetch = fakeServer()
  const S = stateful()
  const draw = () => S.render(() => sidebar({ resourceAddress: 'dsh-resource://file/absolute/m/wide.mp4' }))
  let tree = draw()
  const fv = fakeMedia()
  attach(tree, 'video', fv)
  check('侧栏视频：停靠式自研控制条，不露原生', hasClass(byClass(tree, 'dvp-player'), 'is-stage') && !!byK(tree, 'play') && find(tree, (e) => e.type === 'video').props.controls === false)
  check('侧栏视频：src 不带封面帧片段（地址保持原样）', find(tree, (e) => e.type === 'video').props.src === '/dsh-video-preview/preview?p=%2Fm%2Fwide.mp4')
  await S.effects()
  tree = draw()
  find(tree, (e) => e.type === 'video').props.onLoadedMetadata({ currentTarget: fv })
  tree = draw()
  check('侧栏视频：底栏有尺寸 / 大小 / 系统打开 / 下载', ['wide.mp4', '1920×1080', '2.0 MB'].every((s) => text(byClass(tree, 'dvp-pbar')).includes(s)) && !!find(byClass(tree, 'dvp-pbar'), (e) => hasClass(e, 'dvp-open')) && !!byK(byClass(tree, 'dvp-pbar'), 'download'), text(byClass(tree, 'dvp-pbar')))
  check('侧栏：不再写死 #000 / #111 / #aaa / #888', !/#000|#111|#aaa|#888/.test(JSON.stringify(tree)))
  restoreHooks()
}

// 工具块报错：常规多行保留换行；格式不支持只显示简洁提示 + 系统打开
{
  const S = stateful()
  const multi = { isError: true, error: '读取失败\n请检查磁盘路径' }
  let tree = S.render(() => slot('tool.call.toolview')({ block: multi }))
  check('工具块报错：多行文字保留换行', text(byClass(tree, 'dvp-pre')) === '读取失败\n请检查磁盘路径', JSON.stringify(text(byClass(tree, 'dvp-pre'))))
  restoreHooks()

  const aviBlock = {
    isError: true,
    error: "DSH 的播放器放不了 .avi 格式。\nffmpeg -i '/m/clip.avi' -c:v libx264 '/m/clip-h264.mp4'",
    presentationMeta: { rawInput: { path: '/m/clip.avi' } },
  }
  const S2 = stateful()
  tree = S2.render(() => slot('tool.call.toolview')({ block: aviBlock }))
  check('工具块报错：格式不支持只给简洁提示，不堆转码命令', text(byClass(tree, 'dvp-pre')).includes('不支持') && !text(tree).includes('ffmpeg') && !byClass(tree, 'dvp-code'))
  check('工具块报错：系统打开按钮还在', !!find(tree, (e) => e.type === 'button' && e.props.className === 'dvp-open'))
  restoreHooks()
}

// 双语：新加的文字中英都有
{
  const zh = new Map()
  const en = new Map()
  const c = fakeCtx()
  c.ctx.locale.register = (ns, dicts) => { Object.entries(dicts.zh).forEach(([k, v]) => zh.set(k, v)); Object.entries(dicts.en).forEach(([k, v]) => en.set(k, v)) }
  globalThis.fetch = serving(PKG)
  mod.apply(c.ctx)
  await tick()
  const missing = [...zh.keys()].filter((k) => !en.has(k)).concat([...en.keys()].filter((k) => !zh.has(k)))
  check('双语：中英词典键一一对应', zh.size > 40 && missing.length === 0, missing.join(','))
}

// ── 审查回归守卫（10 项全覆盖） ───────────────────────────────────────────────

// 1. 静音预览转正式播放 + 音量解除静音时全局互斥（防双重出声）
{
  globalThis.fetch = fakeServer()
  const S = stateful()
  const draw = () => S.render(() => tail(['/m/solo-preview.mp4']))
  let tree = draw()
  const fv = fakeMedia({ muted: true, paused: false, volume: 1 })
  attach(tree, 'video', fv)
  const other = { paused: false, muted: false, volume: 1, pause() { this.paused = true } }
  globalThis.document = { querySelectorAll: (sel) => (sel === '.dvp-media' ? [other, fv] : []) }
  byClass(tree, 'dvp-cover').props.onClick(ev())
  check('互斥：静音预览直接点击开播也会停掉其它有声播放器', other.paused === true && fv.muted === false)
  // 取消静音也会触发互斥
  other.paused = false
  tree = draw()
  fv.muted = false
  fv.paused = false
  fv.volume = 0.8
  find(tree, (e) => e.type === 'video').props.onVolumeChange({ currentTarget: fv })
  check('互斥：播着时从静音解除静音也会停掉其它播放器', other.paused === true)
  restoreHooks()
  // 暂停态视频点击开播时（尚未触发 onPlay）不提前打断其它音频，交给 onPlay 处理
  other.paused = false
  const S2 = stateful()
  const t2 = S2.render(() => tail(['/m/solo-paused.mp4']))
  const fvPaused = fakeMedia({ muted: true, paused: true, volume: 1 })
  attach(t2, 'video', fvPaused)
  byClass(t2, 'dvp-cover').props.onClick(ev())
  check('互斥：暂停态视频未确认开播前不误停其它有声播放器', other.paused === false)
  delete globalThis.document
  restoreHooks()
}

// 2. 波形 GET 响应超 15MB 时（无论响应头声明还是流式分块超限）立刻取消且不解码
{
  let decoded = 0
  class GuardOffline { decodeAudioData() { decoded++; return Promise.resolve({ numberOfChannels: 1, getChannelData: () => new Float32Array(16) }) } }
  const prevOffline = globalThis.OfflineAudioContext
  globalThis.OfflineAudioContext = GuardOffline

  let hdrCanceled = false
  globalThis.fetch = async (url, init) => {
    const m = (init && init.method) || 'GET'
    if (m === 'HEAD') return { status: 200, ok: true, headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : k === 'x-dsh-video-size' ? '1024' : null) } }
    return {
      status: 200, ok: true,
      headers: { get: (k) => (k === 'x-dsh-video-size' ? '1024' : k === 'content-length' ? String(512 * 1024 * 1024) : null) },
      body: { cancel: async () => { hdrCanceled = true } },
    }
  }
  const S1 = stateful()
  const draw1 = () => S1.render(() => tail(['/m/overwritten-hdr.mp3']))
  let t1 = draw1()
  const fa1 = fakeMedia({ duration: 30 })
  attach(t1, 'audio', fa1)
  await S1.effects()
  t1 = draw1()
  find(t1, (e) => e.type === 'audio').props.onLoadedMetadata({ currentTarget: fa1 })
  byK(t1, 'play').props.onClick(ev())
  t1 = draw1()
  await S1.effects()
  await tick(); await tick()
  t1 = draw1()
  check('波形限流：文件覆写变 512MB 时按响应头直接取消且不解码', hdrCanceled && decoded === 0 && hasClass(byK(t1, 'seek'), 'is-flat'))
  restoreHooks()

  // 无 content-length 但流式块累计超 15MB
  let streamCanceled = false
  let pulls = 0
  globalThis.fetch = async (url, init) => {
    const m = (init && init.method) || 'GET'
    if (m === 'HEAD') return { status: 200, ok: true, headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : k === 'x-dsh-video-size' ? '1024' : null) } }
    return {
      status: 200, ok: true,
      headers: { get: () => null },
      body: {
        getReader: () => ({
          read: async () => (++pulls <= 4 ? { done: false, value: new Uint8Array(6 * 1024 * 1024) } : { done: true }),
          cancel: async () => { streamCanceled = true },
          releaseLock: () => {},
        }),
      },
    }
  }
  const S2 = stateful()
  const draw2 = () => S2.render(() => tail(['/m/overwritten-stream.mp3']))
  let t2 = draw2()
  const fa2 = fakeMedia({ duration: 30 })
  attach(t2, 'audio', fa2)
  await S2.effects()
  t2 = draw2()
  find(t2, (e) => e.type === 'audio').props.onLoadedMetadata({ currentTarget: fa2 })
  byK(t2, 'play').props.onClick(ev())
  t2 = draw2()
  await S2.effects()
  for (let i = 0; i < 6; i++) await tick()
  t2 = draw2()
  check('波形限流：流式分块实收超 15MB 立刻 cancel 且不解码', streamCanceled && decoded === 0 && pulls <= 3 && hasClass(byK(t2, 'seek'), 'is-flat'), JSON.stringify({ streamCanceled, decoded, pulls }))
  restoreHooks()
  globalThis.OfflineAudioContext = prevOffline
}

// 3. 旧文件错误诊断晚到时绝不覆盖新文件
{
  let resolveOld
  globalThis.fetch = (url) => {
    if (String(url).includes('old.mp4')) {
      return new Promise((r) => { resolveOld = () => r({ status: 404, ok: false, headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : null) } }) })
    }
    return Promise.resolve({ status: 200, ok: true, headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : k === 'x-dsh-video-size' ? '1024' : null) } })
  }
  const S = stateful()
  let addr = 'dsh-resource://file/absolute/m/old.mp4'
  const draw = () => S.render(() => sidebar({ resourceAddress: addr }))
  let tree = draw()
  find(tree, (e) => e.type === 'video').props.onError()
  addr = 'dsh-resource://file/absolute/m/fresh.mp4'
  tree = draw()
  await S.effects()
  resolveOld()
  await tick(); await tick()
  tree = draw()
  check('错误诊断防串台：旧文件 404 晚到不会把新文件替换成错误卡', !!find(tree, (e) => e.type === 'video') && !byClass(tree, 'dvp-err'))
  restoreHooks()

  // 当前文件首次挂载 effect 跑在 onError 之后时，不能作废当前文件自己的诊断
  const pending = []
  globalThis.fetch = () => new Promise((r) => {
    pending.push(() => r({ status: 200, ok: true, headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : null) } }))
  })
  const S3 = stateful()
  const draw3 = () => S3.render(() => tail(['/m/early-err.mkv']))
  let t3 = draw3()
  find(t3, (e) => e.type === 'video').props.onError()
  await S3.effects() // 首次 effect 在 onError 之后执行
  pending.forEach((fn) => fn())
  await tick(); await tick()
  t3 = draw3()
  check('错误诊断时序：首帧前触发 onError 不会被首次 effect 误吞', !!byClass(t3, 'dvp-err') && text(t3).includes('不支持'))
  restoreHooks()

  // 侧栏从 A 切到 B：A 的晚到 404 探测不能写到 B 名下，且 B 提前触发的 onError 不会被换源 effect 误吞
  const aResolvers = []
  const bResolvers = []
  globalThis.fetch = (url) => new Promise((r) => {
    const u = String(url)
    if (u.includes('file-a.mp4')) {
      aResolvers.push(() => r({ status: 404, ok: false, headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : null) } }))
    } else if (u.includes('file-b.mkv')) {
      bResolvers.push(() => r({ status: 200, ok: true, headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : null) } }))
    } else {
      r({ status: 200, ok: true, headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : k === 'x-dsh-video-size' ? '1024' : null) } })
    }
  })
  const S4 = stateful()
  let curAddr = 'dsh-resource://file/absolute/m/file-a.mp4'
  const draw4 = () => S4.render(() => sidebar({ resourceAddress: curAddr }))
  draw4()
  await S4.effects() // A 的 probe 请求挂起
  curAddr = 'dsh-resource://file/absolute/m/file-b.mkv'
  let t4 = draw4()
  // 换源后在旧清理跑之前，A 的 404 晚到 + B 提前触发 onError
  aResolvers.forEach((fn) => fn())
  await tick()
  const afterStaleA = draw4()
  const staleABlocked = !byClass(afterStaleA, 'dvp-err')
  find(t4, (e) => e.type === 'video').props.onError() // B 提前报错（在换源 effect 之前）
  await S4.effects() // 执行换源 effect
  bResolvers.forEach((fn) => fn())
  await tick(); await tick()
  t4 = draw4()
  check('错误诊断换源：A 的晚到 404 不污染 B，且 B 提前报错不会被换源 effect 误吞',
    staleABlocked && !!byClass(t4, 'dvp-err') && text(t4).includes('不支持') && !text(t4).includes('找不到'))
  restoreHooks()
}

// 4. 报错兜底：非字符串错误对象不显示 [object Object]
{
  const tool = slot('tool.call.toolview')
  const objErr = tool({ block: { isError: true, error: { code: 5 } } })
  check('报错兜底：无 message 的错误对象不显示 [object Object]', !text(objErr).includes('[object Object]') && text(objErr).includes('播放失败'), text(objErr))
}

// 5. 影院灯箱完整双向同步（at / rate / vol / muted / cc，含片尾 120ms）+ 进侧栏不重开内联播放
{
  const opened = []
  const c = fakeCtx()
  c.ctx.sidebarRight = { openResource: (u, o) => opened.push({ u, o }) }
  globalThis.fetch = serving(PKG)
  mod.apply(c.ctx)
  await tick()
  const tailWithSb = c.slots.find((s) => s.opts.name === 'conversation.chat.turnTail').render
  globalThis.fetch = fakeServer({ subs: true })
  const S = stateful()
  const draw = () => S.render(() => tailWithSb({ turn: turn(['/m/sync.mp4']) }))
  let tree = draw()
  const fv = fakeMedia({ duration: 100, currentTime: 99.98, volume: 0.6, muted: true, playbackRate: 1.5 })
  const track = { mode: 'showing' }
  fv.textTracks = [track]
  attach(tree, 'video', fv)
  await S.effects()
  tree = draw()
  // 激活后关字幕并静音
  byClass(tree, 'dvp-cover').props.onClick(ev())
  tree = draw()
  fv.currentTime = 99.98; fv.muted = true; fv.playbackRate = 1.5; fv.volume = 0.6
  byK(tree, 'cc').props.onClick(ev())
  tree = draw()
  // 打开影院
  byK(tree, 'theater').props.onClick(ev())
  tree = draw()
  const dialog = byClass(tree, 'dvp-theater')
  // 尚未触发 onLoadedMetadata 就直接关影院：不能用默认值 0/1× 盖掉原卡 99.98s / 1.5× / muted
  const tvEarly = fakeMedia({ duration: 0, currentTime: 0, playbackRate: 1, muted: false })
  find(dialog, (e) => e.type === 'video').props.ref.current = tvEarly
  byK(dialog, 'close').props.onClick(ev())
  tree = draw()
  check('影院早退：未载入元数据就关影院保留入场快照（不重置为 0/1×）',
    !byClass(tree, 'dvp-theater') && fv.currentTime === 99.98 && fv.playbackRate === 1.5 && fv.muted === true && track.mode === 'hidden',
    JSON.stringify({ t: fv.currentTime, r: fv.playbackRate, m: fv.muted, cc: track.mode }))
  // 再进影院并触发 onLoadedMetadata：保留 99.98s（片尾最后 20ms 不被强剪到 99.95s）
  byK(tree, 'theater').props.onClick(ev())
  tree = draw()
  const dialogLoaded = byClass(tree, 'dvp-theater')
  const tv = fakeMedia({ duration: 100 })
  const ttrack = { mode: 'showing' }
  tv.textTracks = [ttrack]
  find(dialogLoaded, (e) => e.type === 'video').props.ref.current = tv
  find(dialogLoaded, (e) => e.type === 'video').props.onLoadedMetadata({ currentTarget: tv })
  check('影院同步：进入时保留片尾 20ms（99.98s）、倍速 1.5×、静音和关闭的 CC',
    tv.currentTime === 99.98 && tv.playbackRate === 1.5 && tv.muted === true && ttrack.mode === 'hidden',
    JSON.stringify({ t: tv.currentTime, r: tv.playbackRate, m: tv.muted, cc: ttrack.mode }))
  // 影院里改成 2×、暂停在 42s，关闭灯箱回写原卡
  tv.currentTime = 42; tv.playbackRate = 2; tv.muted = true; tv.paused = true
  byK(dialogLoaded, 'close').props.onClick(ev())
  tree = draw()
  check('影院同步：退出时回写进度、倍速、静音与 CC，不误解除静音',
    !byClass(tree, 'dvp-theater') && fv.currentTime === 42 && fv.playbackRate === 2 && fv.muted === true && track.mode === 'hidden',
    JSON.stringify({ t: fv.currentTime, r: fv.playbackRate, m: fv.muted, cc: track.mode }))
  // 从影院直接点「在侧栏打开」：不触发内联重新播放
  byK(tree, 'theater').props.onClick(ev())
  tree = draw()
  const playsBefore = fv.plays
  const d2 = byClass(tree, 'dvp-theater')
  const tv2 = fakeMedia({ duration: 100, paused: false })
  find(d2, (e) => e.type === 'video').props.ref.current = tv2
  byK(d2, 'sidebar').props.onClick(ev())
  tree = draw()
  check('影院交棒侧栏：关影院并打开侧栏，不重播原卡片',
    !byClass(tree, 'dvp-theater') && opened.length === 1 && opened[0].o.destination === 'sidebar' && fv.plays === playsBefore)
  restoreHooks()

  // 影院空闲隐藏控制条后，按 Tab / Shift+Tab 立刻唤醒控制条并把播放/全屏按钮纳入双向焦点环
  {
    const listeners = []
    let focused = null
    let idle = true
    const makeBtn = (name, hiddenWhenIdle) => ({
      name, hidden: false,
      getClientRects: () => [{}],
      focus() { focused = name },
      get _vis() { return hiddenWhenIdle && idle ? 'hidden' : 'visible' },
    })
    const openBtn = makeBtn('open', false)
    const dlLink = makeBtn('download', false)
    const closeBtn = makeBtn('close', false)
    const playBtn = makeBtn('play', true)
    const fsBtn = makeBtn('fs', true)
    const idlePlayer = { classList: { remove(c) { if (c === 'is-idle') idle = false } }, focus() { focused = 'player' } }
    // 按真实 DOM 顺序：顶栏操作项（open / download）→ 关闭键 → 播放器本体 → 控制栏按钮
    const fakeRoot = {
      querySelector: (sel) => (sel === '.dvp-player.is-idle' ? (idle ? idlePlayer : null) : sel === '.dvp-player' ? idlePlayer : null),
      querySelectorAll: () => [openBtn, dlLink, closeBtn, idlePlayer, playBtn, fsBtn],
      contains: (n) => [openBtn, dlLink, closeBtn, idlePlayer, playBtn, fsBtn].includes(n),
      addEventListener() {}, removeEventListener() {},
    }
    const prevDoc = globalThis.document
    const prevCs = globalThis.getComputedStyle
    globalThis.getComputedStyle = (n) => ({ visibility: n._vis || 'visible', display: 'block' })
    globalThis.document = {
      activeElement: openBtn,
      addEventListener: (type, fn, cap) => { if (type === 'keydown' && cap) listeners.push(fn) },
      removeEventListener: () => {},
    }
    globalThis.fetch = fakeServer()
    const ST = stateful()
    const drawT = () => ST.render(() => tail(['/m/tab-idle.mp4']))
    let tt = drawT()
    byK(tt, 'theater').props.onClick(ev())
    tt = drawT()
    const dlg = byClass(tt, 'dvp-theater')
    dlg.props.ref.current = fakeRoot
    await ST.effects()
    // 1) Shift+Tab 从顶栏首个按钮倒退：唤醒控制条后跳到最后一个控制按钮（fsBtn）
    const e1 = ev({ key: 'Tab', shiftKey: true })
    listeners[0](e1)
    const shiftHit = !idle && focused === 'fs' && e1.prevented
    // 2) Shift+Tab 从关闭键倒退：唤醒控制条并放行浏览器回到左侧下载链接
    idle = true
    globalThis.document.activeElement = closeBtn
    const eCloseBack = ev({ key: 'Tab', shiftKey: true })
    listeners[0](eCloseBack)
    const closeBackHit = !idle && !eCloseBack.prevented
    // 3) 再次进入空闲态，从播放器本体按 Tab：唤醒控制条且不拦默认行为，让焦点自然进入播放按钮
    idle = true
    focused = 'player'
    globalThis.document.activeElement = idlePlayer
    const eMid = ev({ key: 'Tab', shiftKey: false })
    listeners[0](eMid)
    const midHit = !idle && !eMid.prevented
    // 4) 再次进入空闲态，从最后一个按钮正按 Tab：唤醒控制条并回到顶栏首项（openBtn）
    idle = true
    globalThis.document.activeElement = fsBtn
    const e2 = ev({ key: 'Tab', shiftKey: false })
    listeners[0](e2)
    const fwdHit = !idle && focused === 'open' && e2.prevented
    check('影院焦点：空闲隐藏控制条后，Shift+Tab 与 Tab 均唤醒控制条并循环进播放控件',
      shiftHit && closeBackHit && midHit && fwdHit && src.includes('.dvp-theater .dvp-player.is-active:not(.is-idle) .dvp-ctl'),
      JSON.stringify({ shiftHit, closeBackHit, midHit, fwdHit, focused, idle }))
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc
    if (prevCs === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = prevCs
    restoreHooks()
  }
}

// 6. 畸形 file://% 路径不崩 + 非数组 presented 不崩 + POSIX 反斜杠文件名 + 侧栏切文件 key
{
  const bad = sidebar({ resourceAddress: 'file:///m/100%.mp4' })
  check('侧栏容错：file:// 含畸形 % 编码不崩', text(bad).includes('拿不到文件路径'))
  const badTurn = slot('conversation.chat.turnTail')({ turn: { data: { get: () => ({ presented: 'not-array' }) } } })
  check('turnTail 容错：presented 非数组不崩', expand(badTurn) === null)
  const opened = []
  const c = fakeCtx()
  c.ctx.sidebarRight = { openResource: (u) => opened.push(u) }
  globalThis.fetch = serving(PKG)
  mod.apply(c.ctx)
  await tick()
  const tailWithSb = c.slots.find((s) => s.opts.name === 'conversation.chat.turnTail').render
  const t = tailWithSb({ turn: turn(['/m/a\\b.mp4']) })
  byK(t, 'sidebar').props.onClick(ev())
  check('路径编码：POSIX 文件名里的字面反斜杠保留为 %5C', opened[0] === 'dsh-resource://file/absolute/m/a%5Cb.mp4', opened[0])
}

// 7. 侧栏 VideoPreviewBody 渲染带 key + 样式含窄容器防溢出和短画面防遮挡
{
  globalThis.fetch = fakeServer()
  const vPane = sidebar({ resourceAddress: 'dsh-resource://file/absolute/m/a.mp4' })
  const aPane = sidebar({ resourceAddress: 'dsh-resource://file/absolute/m/a.mp3' })
  const vChild = expand(vPane).children.find((x) => x && typeof x.type === 'function')
  const aChild = expand(aPane).children.find((x) => x && typeof x.type === 'function')
  check('侧栏切换：VideoPlayer 与 AudioStage 均绑定 src key 防串台',
    vChild && vChild.props && vChild.props.key === '/dsh-video-preview/preview?p=%2Fm%2Fa.mp4' &&
    aChild && aChild.props && aChild.props.key === '/dsh-video-preview/preview?p=%2Fm%2Fa.mp3')
  check('样式守卫：网格最小列宽带 min(100%, ...) 且视频卡保底最小高度防上下栏遮挡',
    src.includes('minmax(min(100%,max(240px,calc(50% - 5px))),1fr)') && src.includes('.dvp-player.is-tile{min-height:124px}'))
}

console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
