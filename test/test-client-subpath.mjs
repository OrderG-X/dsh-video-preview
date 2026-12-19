/**
 * 反向代理子路径客户端回归测试（不用开 DSH）：
 *   node test/test-client-subpath.mjs
 *
 * 把 document.baseURI 设为带路径前缀的地址重新加载 lib/client.js，验证：
 *   1. 工具卡播放地址（meta.url 与输出文本兜底两种）均补上前缀，且防重复叠加 / 不碰外部 URL
 *   2. turnTail、侧边栏 preview、direct、subtitle、open、HEAD 探测均带前缀
 *   3. pathOfUrl 对带前缀的 media / preview 地址仍能正确取出原始文件路径
 *   4. 根路径、index.html、双斜杠开头、无 document、about:blank、dsh-app://app/ 均正确
 */
import fs from 'node:fs'

const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const PKG = '@orderg-x/dsh-video-preview'
const tick = () => new Promise((r) => setTimeout(r, 0))

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

function findAll(el, pred, out = []) {
  if (!el || typeof el !== 'object') return out
  if (Array.isArray(el)) { for (const c of el) findAll(c, pred, out); return out }
  if (typeof el.type === 'function') return findAll(el.type(el.props), pred, out)
  if (pred(el)) out.push(el)
  return findAll(el.children, pred, out)
}
const find = (el, pred) => findAll(el, pred)[0] || null
const byK = (el, k) => find(el, (e) => e.props && e.props['data-k'] === k)
function text(el) {
  if (el == null || el === false) return ''
  if (typeof el === 'string' || typeof el === 'number') return String(el)
  if (Array.isArray(el)) return el.map(text).join('')
  if (typeof el.type === 'function') return text(el.type(el.props))
  return text(el.props && el.props.children) + (el.children || []).map(text).join('')
}

function saveGlobals() {
  const keys = ['document', 'location', 'window', 'fetch']
  const snap = {}
  for (const k of keys) snap[k] = { has: Object.prototype.hasOwnProperty.call(globalThis, k), val: globalThis[k] }
  return () => {
    for (const k of keys) {
      if (snap[k].has) globalThis[k] = snap[k].val
      else delete globalThis[k]
    }
  }
}

/** 在指定 document.baseURI / location.href 环境下独立加载并挂载一份 lib/client.js */
async function loadEnv({ baseURI, href = 'http://nas.test:5666/', hasDocument = true, fetchHandler, sidebarRight } = {}) {
  const restore = saveGlobals()
  const calls = []
  const disposers = []

  // 带状态的最小 hooks：支持渲染后执行 effects 并再次重画
  let hooks = []
  let at = 0
  let effects = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (init) => {
      const k = at++
      if (!(k in hooks)) hooks[k] = typeof init === 'function' ? init() : init
      return [hooks[k], (v) => { hooks[k] = typeof v === 'function' ? v(hooks[k]) : v }]
    },
    useEffect: (fn) => { at++; effects.push(fn) },
    useRef: (v = null) => {
      const k = at++
      if (!(k in hooks)) hooks[k] = { current: v }
      return hooks[k]
    },
  }

  globalThis.fetch = async (url, init = {}) => {
    const method = (init && init.method) || 'GET'
    const body = init && init.body !== undefined ? init.body : undefined
    calls.push({ method, url: String(url), body })
    if (fetchHandler) return fetchHandler(String(url), init)
    return {
      status: 200,
      ok: true,
      headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : null) },
      text: async () => JSON.stringify({ ok: true }),
      json: async () => ({ ok: true }),
    }
  }

  if (hasDocument) {
    globalThis.document = baseURI === undefined ? {} : { baseURI }
  } else {
    delete globalThis.document
  }
  globalThis.location = { href }

  let mod
  globalThis.window = {
    __ModuleLoader__: {
      load: ({ factory }) => { mod = factory((name) => (name === 'react' ? react : null)) },
    },
  }

  new Function(src)()

  const slots = []
  const ctx = {
    slots: { register: (opts, render) => { slots.push({ opts, render }); return () => {} } },
    documentPreviews: { register: () => {} },
    locale: { register: () => {}, t: () => '' },
    effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    ...(sidebarRight ? { sidebarRight } : {}),
  }
  mod.apply(ctx)
  await tick()

  const slot = (name) => slots.find((s) => s.opts.name === name)?.render
  const resetHooks = () => { hooks = []; at = 0; effects = [] }
  const expandAll = (el) => {
    if (!el || typeof el !== 'object') return el
    if (Array.isArray(el)) return el.map(expandAll)
    if (typeof el.type === 'function') return expandAll(el.type(el.props))
    return { ...el, children: (el.children || []).map(expandAll) }
  }
  const render = (fn) => { at = 0; effects = []; return expandAll(fn()) }
  const runEffects = async () => {
    const batch = effects.splice(0)
    for (const fn of batch) {
      const clean = fn()
      if (typeof clean === 'function') disposers.push(clean)
    }
    await tick()
    await tick()
  }
  const cleanup = () => {
    for (const d of disposers.splice(0)) { try { d() } catch (_) { /* ignore */ } }
    restore()
  }

  return { calls, slots, slot, resetHooks, render, runEffects, cleanup }
}

const makeTurn = (paths) => ({
  data: { get: (k) => (k === 'deliverables' ? { presented: paths.map((p) => (typeof p === 'string' ? { path: p } : p)) } : undefined) },
})

// ── 1. 反向代理子路径主场景：http://nas.test:5666/app/Harness/dsh/ ──────────
{
  const BASE = '/app/Harness/dsh/'
  const openedResources = []
  const env = await loadEnv({
    baseURI: 'http://nas.test:5666/app/Harness/dsh/',
    href: 'http://nas.test:5666/app/Harness/dsh/',
    sidebarRight: { openResource: (u) => openedResources.push(u) },
  })
  try {
    // HEAD 探测
    check('子路径：启动 HEAD 探测带前缀',
      env.calls[0] && env.calls[0].method === 'HEAD' && env.calls[0].url === `${BASE}dsh-video-preview/preview`,
      JSON.stringify(env.calls[0]))

    const toolview = env.slot('tool.call.toolview')
    const turnTail = env.slot('conversation.chat.turnTail')
    const sidebar = env.slot('sidebar.right.tab.document')

    // ① 工具卡：来自 meta.url
    env.resetHooks()
    env.calls.length = 0
    const metaUrl = `/dsh-video-preview/media?t=abc&p=${encodeURIComponent('/m/a.mp4')}`
    let el = env.render(() => toolview({
      block: { content: [{ type: 'text', text: 'ok' }], presentationMeta: { url: metaUrl, kind: 'video', name: 'a.mp4' } },
    }))
    let video = find(el, (e) => e.type === 'video')
    let dl = byK(el, 'download')
    const wantMeta = `${BASE}dsh-video-preview/media?t=abc&p=${encodeURIComponent('/m/a.mp4')}`
    check('子路径：工具卡 meta.url 播放与下载都带前缀',
      video?.props.src === wantMeta + '#t=0.1' && dl?.props.href === wantMeta,
      JSON.stringify({ src: video?.props.src, href: dl?.props.href }))

    await env.runEffects()
    check('子路径：工具卡 meta.url 的 probe 和 subtitle 探测都带前缀',
      env.calls.some((c) => c.method === 'HEAD' && c.url === wantMeta) &&
      env.calls.some((c) => c.method === 'HEAD' && c.url === `${BASE}dsh-video-preview/subtitle?p=${encodeURIComponent('/m/a.mp4')}`),
      JSON.stringify(env.calls))

    // 验证字幕挂上后的 <track src> 也带前缀
    el = env.render(() => toolview({
      block: { content: [{ type: 'text', text: 'ok' }], presentationMeta: { url: metaUrl, kind: 'video', name: 'a.mp4' } },
    }))
    const track = find(el, (e) => e.type === 'track')
    check('子路径：字幕轨道 track.src 带前缀',
      track?.props.src === `${BASE}dsh-video-preview/subtitle?p=${encodeURIComponent('/m/a.mp4')}`,
      JSON.stringify(track?.props.src))

    // 播放出错时 diagnose 发的 HEAD 也带前缀
    env.calls.length = 0
    find(el, (e) => e.type === 'video').props.onError()
    await tick()
    check('子路径：播放出错 diagnose 诊断请求带前缀',
      env.calls.some((c) => c.method === 'HEAD' && c.url === wantMeta),
      JSON.stringify(env.calls))

    // ① 工具卡：来自输出文本兜底 + ③ pathOfUrl 从带前缀 media 地址取出含括号路径
    env.resetHooks()
    env.calls.length = 0
    openedResources.length = 0
    const fancyPath = '/m/demo (1).mp4'
    const textUrl = `/dsh-video-preview/media?t=xyz&p=${encodeURIComponent(fancyPath)}`
    el = env.render(() => toolview({
      block: { content: [{ type: 'text', text: `▶️ 样片（视频，2.0 MB）\n${textUrl}` }] },
    }))
    video = find(el, (e) => e.type === 'video')
    dl = byK(el, 'download')
    const wantText = `${BASE}dsh-video-preview/media?t=xyz&p=${encodeURIComponent(fancyPath)}`
    check('子路径：工具卡文本兜底地址带前缀',
      video?.props.src === wantText + '#t=0.1' && dl?.props.href === wantText,
      JSON.stringify({ src: video?.props.src, href: dl?.props.href }))

    // 通过侧栏按钮与系统打开按钮同时验证 pathOfUrl 对带前缀 media 地址取出的路径准确无误
    byK(el, 'sidebar').props.onClick({})
    byK(el, 'open').props.onClick({})
    await tick()
    const openCall = env.calls.find((c) => c.method === 'POST')
    check('子路径：pathOfUrl 对带前缀 media 地址仍能取出完整路径（含空格与括号）',
      openedResources[0] === 'dsh-resource://file/absolute/m/demo%20(1).mp4' &&
      openCall?.url === `${BASE}dsh-video-preview/open` &&
      openCall?.body === JSON.stringify({ path: fancyPath }),
      JSON.stringify({ openedResources, openCall }))

    // ① 防叠加 & 外部 URL / 其它地址 / 空值原样返回
    env.resetHooks()
    const prefixedUrl = `${BASE}dsh-video-preview/media?t=dup&p=${encodeURIComponent('/m/c.mp4')}`
    el = env.render(() => toolview({ block: { content: [], presentationMeta: { url: prefixedUrl, kind: 'video', name: 'c.mp4' } } }))
    check('子路径：已带前缀的 meta.url 不重复叠加',
      find(el, (e) => e.type === 'video')?.props.src === prefixedUrl + '#t=0.1',
      find(el, (e) => e.type === 'video')?.props.src)

    env.resetHooks()
    el = env.render(() => toolview({ block: { content: [], presentationMeta: { url: 'https://cdn.example/x.mp4', kind: 'video', name: 'x.mp4' } } }))
    check('子路径：完整 URL 原样返回不加前缀',
      find(el, (e) => e.type === 'video')?.props.src === 'https://cdn.example/x.mp4#t=0.1',
      find(el, (e) => e.type === 'video')?.props.src)

    env.resetHooks()
    el = env.render(() => toolview({ block: { content: [], presentationMeta: { url: '/other/path/x.mp4', kind: 'video', name: 'x.mp4' } } }))
    check('子路径：非插件路径原样返回不加前缀',
      find(el, (e) => e.type === 'video')?.props.src === '/other/path/x.mp4#t=0.1',
      find(el, (e) => e.type === 'video')?.props.src)

    env.resetHooks()
    el = env.render(() => toolview({ block: { content: [], presentationMeta: { url: '' } } }))
    check('子路径：空播放地址照常提示拿不到播放地址', text(el).includes('拿不到播放地址'), text(el))

    // ② turnTail 卡片：视频 + 音频 + open + pathOfUrl（preview 地址）
    env.resetHooks()
    env.calls.length = 0
    el = env.render(() => turnTail({ turn: makeTurn(['/m/tail.mp4', '/m/song.mp3']) }))
    video = find(el, (e) => e.type === 'video')
    const audio = find(el, (e) => e.type === 'audio')
    const wantTailV = `${BASE}dsh-video-preview/preview?p=${encodeURIComponent('/m/tail.mp4')}`
    const wantTailA = `${BASE}dsh-video-preview/preview?p=${encodeURIComponent('/m/song.mp3')}`
    check('子路径：turnTail 视频与音频 preview 地址都带前缀',
      video?.props.src === wantTailV + '#t=0.1' && audio?.props.src === wantTailA,
      JSON.stringify({ v: video?.props.src, a: audio?.props.src }))

    byK(el, 'open').props.onClick({})
    await tick()
    const tailOpen = env.calls.find((c) => c.method === 'POST')
    check('子路径：turnTail 系统打开走带前缀 /open 且 pathOfUrl 取出正确路径',
      tailOpen?.url === `${BASE}dsh-video-preview/open` && tailOpen?.body === JSON.stringify({ path: '/m/tail.mp4' }),
      JSON.stringify(tailOpen))

    // ② 侧边栏 preview（视频 + 音频 + subtitle）
    env.resetHooks()
    env.calls.length = 0
    el = env.render(() => sidebar({ resourceAddress: 'dsh-resource://file/absolute/m/side.mp4' }))
    const sideVideo = find(el, (e) => e.type === 'video')
    const sideDl = byK(el, 'download')
    const wantSideV = `${BASE}dsh-video-preview/preview?p=${encodeURIComponent('/m/side.mp4')}`
    await env.runEffects()
    check('子路径：侧边栏视频 preview、下载、subtitle 探测都带前缀',
      sideVideo?.props.src === wantSideV &&
      sideDl?.props.href === wantSideV &&
      env.calls.some((c) => c.method === 'HEAD' && c.url === `${BASE}dsh-video-preview/subtitle?p=${encodeURIComponent('/m/side.mp4')}`),
      JSON.stringify({ src: sideVideo?.props.src, href: sideDl?.props.href, calls: env.calls }))

    env.resetHooks()
    env.calls.length = 0
    globalThis.window.OfflineAudioContext = class {
      decodeAudioData(_buf, ok) { ok({ numberOfChannels: 1, getChannelData: () => new Float32Array([0.5, -0.5, 0.25, -0.25]) }) }
    }
    el = env.render(() => sidebar({ resourceAddress: 'dsh-resource://file/absolute/m/side.flac' }))
    const sideAudio = find(el, (e) => e.type === 'audio')
    const wantSideA = `${BASE}dsh-video-preview/preview?p=${encodeURIComponent('/m/side.flac')}`
    check('子路径：侧边栏音频 preview 带前缀', sideAudio?.props.src === wantSideA, sideAudio?.props.src)
    // 触发 metadata 拿到时长，并让 probe 返回文件大小，再跑 effects 验证波形解码 GET 也带前缀
    const origFetch = globalThis.fetch
    globalThis.fetch = async (url, init = {}) => {
      const method = (init && init.method) || 'GET'
      env.calls.push({ method, url: String(url), body: init && init.body })
      return {
        status: 200,
        ok: true,
        headers: { get: (k) => (k === 'x-dsh-video-preview' ? PKG : k === 'x-dsh-video-size' ? '1024' : null) },
        arrayBuffer: async () => new ArrayBuffer(1024),
      }
    }
    await env.runEffects()
    sideAudio.props.onLoadedMetadata({ currentTarget: { duration: 12, volume: 1, playbackRate: 1 } })
    env.render(() => sidebar({ resourceAddress: 'dsh-resource://file/absolute/m/side.flac' }))
    await env.runEffects()
    globalThis.fetch = origFetch
    check('子路径：音频波形 useWaveform 的 GET 请求带前缀',
      env.calls.some((c) => c.method === 'GET' && c.url === wantSideA),
      JSON.stringify(env.calls))
  } finally {
    env.cleanup()
  }
}

// ── 2. 桌面壳 + 子路径：验证 direct 路径与 /media /preview 判断仍工作 ────────
{
  const BASE = '/app/Harness/dsh/'
  const DIRECT = 'http://127.0.0.1:4321/media?d=abc&e=9&p=%2Fm%2Fdesk.mp4'
  const env = await loadEnv({
    baseURI: 'dsh-app://app/app/Harness/dsh/',
    href: 'dsh-app://app/app/Harness/dsh/',
    fetchHandler: async (url) => {
      const head = { get: (k) => (k === 'x-dsh-video-preview' ? PKG : null) }
      if (url.startsWith(`${BASE}dsh-video-preview/direct`)) {
        return { status: 200, ok: true, headers: head, json: async () => ({ src: DIRECT, subtitle: '' }) }
      }
      return { status: 200, ok: true, headers: head }
    },
  })
  try {
    const turnTail = env.slot('conversation.chat.turnTail')
    env.resetHooks()
    env.calls.length = 0
    env.render(() => turnTail({ turn: makeTurn(['/m/desk.mp4']) }))
    await env.runEffects()
    check('子路径：桌面壳下 direct 请求带前缀且匹配带前缀的 preview 地址',
      env.calls.some((c) => c.method === 'GET' && c.url === `${BASE}dsh-video-preview/direct?p=${encodeURIComponent('/m/desk.mp4')}`),
      JSON.stringify(env.calls))

    // 工具卡的 media 地址也走带前缀 direct
    const toolview = env.slot('tool.call.toolview')
    env.resetHooks()
    env.calls.length = 0
    env.render(() => toolview({
      block: { content: [], presentationMeta: { url: `/dsh-video-preview/media?t=abc&p=${encodeURIComponent('/m/desk2.mp4')}`, kind: 'video', name: 'desk2.mp4' } },
    }))
    await env.runEffects()
    check('子路径：桌面壳下带前缀的 media 地址也能触发带前缀 direct 请求',
      env.calls.some((c) => c.method === 'GET' && c.url === `${BASE}dsh-video-preview/direct?p=${encodeURIComponent('/m/desk2.mp4')}`),
      JSON.stringify(env.calls))

    env.resetHooks()
    env.calls.length = 0
    env.render(() => turnTail({ turn: makeTurn(['/m/desk.mp4']) }))
    await env.runEffects()
    const video = find(env.render(() => turnTail({ turn: makeTurn(['/m/desk.mp4']) })), (e) => e.type === 'video')
    video.props.onError()
    const fallbackVideo = find(env.render(() => turnTail({ turn: makeTurn(['/m/desk.mp4']) })), (e) => e.type === 'video')
    check('子路径：直连失败退回带前缀的 preview 地址',
      fallbackVideo?.props.src === `${BASE}dsh-video-preview/preview?p=${encodeURIComponent('/m/desk.mp4')}#t=0.1`,
      fallbackVideo?.props.src)
  } finally {
    env.cleanup()
  }
}

// ── 3. 极端前缀：反代前缀本身恰为 /dsh-video-preview/ 时补一次且不叠成三层 ──
{
  const env = await loadEnv({
    baseURI: 'http://nas.test:5666/dsh-video-preview/',
    href: 'http://nas.test:5666/dsh-video-preview/',
  })
  try {
    const toolview = env.slot('tool.call.toolview')
    const raw = '/dsh-video-preview/media?t=1&p=%2Fm%2Fa.mp4'
    const once = '/dsh-video-preview/dsh-video-preview/media?t=1&p=%2Fm%2Fa.mp4'
    env.resetHooks()
    let el = env.render(() => toolview({ block: { content: [], presentationMeta: { url: raw, kind: 'video', name: 'a.mp4' } } }))
    const src1 = find(el, (e) => e.type === 'video')?.props.src
    env.resetHooks()
    el = env.render(() => toolview({ block: { content: [], presentationMeta: { url: once, kind: 'video', name: 'a.mp4' } } }))
    const src2 = find(el, (e) => e.type === 'video')?.props.src
    check('边界：前缀恰为 /dsh-video-preview/ 时只补一次且幂等不叠加',
      src1 === once + '#t=0.1' && src2 === once + '#t=0.1',
      JSON.stringify({ src1, src2 }))
  } finally {
    env.cleanup()
  }
}

// ── 4. 多种 document.baseURI 边界场景 ────────────────────────────────────────
async function checkBaseCase(label, envOpts, wantBase) {
  const env = await loadEnv(envOpts)
  try {
    const headUrl = env.calls[0]?.url
    const turnTail = env.slot('conversation.chat.turnTail')
    const toolview = env.slot('tool.call.toolview')
    env.resetHooks()
    const tailEl = env.render(() => turnTail({ turn: makeTurn(['/m/a.mp4']) }))
    const tailSrc = find(tailEl, (e) => e.type === 'video')?.props.src
    env.resetHooks()
    const toolEl = env.render(() => toolview({
      block: { content: [], presentationMeta: { url: '/dsh-video-preview/media?t=1&p=%2Fm%2Fa.mp4', kind: 'video', name: 'a.mp4' } },
    }))
    const toolSrc = find(toolEl, (e) => e.type === 'video')?.props.src
    const wantHead = `${wantBase}dsh-video-preview/preview`
    const wantTail = `${wantBase}dsh-video-preview/preview?p=${encodeURIComponent('/m/a.mp4')}#t=0.1`
    const wantTool = `${wantBase}dsh-video-preview/media?t=1&p=%2Fm%2Fa.mp4#t=0.1`
    const noProtocolRelative = ![headUrl, tailSrc, toolSrc].some((u) => typeof u === 'string' && u.startsWith('//'))
    check(label,
      headUrl === wantHead && tailSrc === wantTail && toolSrc === wantTool && noProtocolRelative,
      JSON.stringify({ headUrl, tailSrc, toolSrc, wantBase }))
  } finally {
    env.cleanup()
  }
}

await checkBaseCase('边界：根路径 http://nas.test:5666/ → 与改前完全一致',
  { baseURI: 'http://nas.test:5666/', href: 'http://nas.test:5666/' }, '/')
await checkBaseCase('边界：子路径以 index.html 结尾 → 正确切到目录前缀',
  { baseURI: 'http://nas.test:5666/app/Harness/dsh/index.html', href: 'http://nas.test:5666/app/Harness/dsh/index.html' }, '/app/Harness/dsh/')
await checkBaseCase('边界：根路径 index.html → 根路径 /',
  { baseURI: 'http://nas.test:5666/index.html', href: 'http://nas.test:5666/index.html' }, '/')
await checkBaseCase('边界：双斜杠开头路径 //evil.com/x/ → 合并为单斜杠 /evil.com/x/',
  { baseURI: 'http://nas.test:5666//evil.com/x/', href: 'http://nas.test:5666//evil.com/x/' }, '/evil.com/x/')
await checkBaseCase('边界：全斜杠路径 /// → 合并为根路径 /',
  { baseURI: 'http://nas.test:5666///', href: 'http://nas.test:5666///' }, '/')
await checkBaseCase('边界：没有 document → 根路径 /',
  { hasDocument: false, href: 'http://127.0.0.1:13080/' }, '/')
await checkBaseCase('边界：document.baseURI 为 about:blank → 根路径 /',
  { baseURI: 'about:blank', href: 'http://127.0.0.1:13080/' }, '/')

// 桌面版 dsh-app://app/ 完整验证（含 direct 地址与改前逐字一致）
{
  const DIRECT = 'http://127.0.0.1:4321/media?d=abc&e=9&p=%2Fm%2Fa.mp4'
  const env = await loadEnv({
    baseURI: 'dsh-app://app/',
    href: 'dsh-app://app/',
    fetchHandler: async (url) => {
      const head = { get: (k) => (k === 'x-dsh-video-preview' ? PKG : null) }
      if (url.startsWith('/dsh-video-preview/direct')) {
        return { status: 200, ok: true, headers: head, json: async () => ({ src: DIRECT, subtitle: '' }) }
      }
      return { status: 200, ok: true, headers: head }
    },
  })
  try {
    const headUrl = env.calls[0]?.url
    const turnTail = env.slot('conversation.chat.turnTail')
    env.resetHooks()
    env.calls.length = 0
    env.render(() => turnTail({ turn: makeTurn(['/m/a.mp4']) }))
    await env.runEffects()
    const directCall = env.calls.find((c) => c.method === 'GET' && c.url.includes('/direct'))
    check('边界：桌面版 dsh-app://app/ → 根路径 /，HEAD 与 direct 与改前完全一致',
      headUrl === '/dsh-video-preview/preview' && directCall?.url === `/dsh-video-preview/direct?p=${encodeURIComponent('/m/a.mp4')}`,
      JSON.stringify({ headUrl, directCall }))
  } finally {
    env.cleanup()
  }
}

console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
