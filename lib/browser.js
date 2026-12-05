/**
 * dsh-video-preview 与 dsh-pages 使用同一套无头 Chromium CDP 管道内核。
 * Video Preview 用它抽帧和分析音频，沿用自己的浏览器环境变量、临时目录和响应上限。
 * 找不到浏览器时，look_video 仍可报告从文件头读到的信息。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'

const PREFIX = 'dsh-video-browser-'
const BROWSER_ENV = ['DSH_VIDEO_BROWSER', 'DSH_DESIGN_BROWSER', 'CHROME_BIN']
const MAX_BYTES = 32 * 1024 * 1024 // 视频验收只收缩放后的取样图和测量结果
const RECOVER_OVERSIZE = true
const PAGE_DIAGNOSTICS = false // Pages 体检拦截跳转、采集脚本异常，并提供导出用的 CDP 接口
const FRAME_ERROR = 'CDP frame too large'

const IDLE_MS = 90000 // 闲置多久关掉
const CALL_MS = 30000 // 一条指令最多等多久
const CLOSE_MS = 600 // 让浏览器自己关，最多等多久再强杀
const LOAD_MS = 15000 // 页面载入最多等多久（到点照样往下走：有个图一直载不完也能量）
const MAX_PAGES = 3 // 同时开几个页面

/** 这台电脑上的 Chromium 系浏览器；DSH_VIDEO_BROWSER / DSH_DESIGN_BROWSER / CHROME_BIN 可以指定 */
export function findBrowser({ env = process.env, platform = process.platform, exists = fs.existsSync, home = os.homedir() } = {}) {
  const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)
  const mac = (app, bin) => [`/Applications/${app}.app/Contents/MacOS/${bin}`, `${home}/Applications/${app}.app/Contents/MacOS/${bin}`]
  const list = {
    darwin: [...mac('Google Chrome', 'Google Chrome'), ...mac('Microsoft Edge', 'Microsoft Edge'), ...mac('Chromium', 'Chromium'), ...mac('Brave Browser', 'Brave Browser')],
    win32: roots.flatMap((d) => [`${d}\\Google\\Chrome\\Application\\chrome.exe`, `${d}\\Microsoft\\Edge\\Application\\msedge.exe`, `${d}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`]),
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/usr/bin/brave-browser'],
  }
  for (const p of [...BROWSER_ENV.map((key) => env[key]), ...(list[platform] || [])]) {
    if (!p) continue
    try { if (exists(p)) return p } catch { /* 读不了就下一个 */ }
  }
  return null
}

/** CDP 管道上的消息：JSON 后面跟一个 \0。一块数据里可能有半条、也可能有好几条 */
export function frameReader(onMsg, onError = () => {}, maxBytes = MAX_BYTES, recoverOversize = RECOVER_OVERSIZE) {
  let buffer = Buffer.alloc(0), used = 0, oversized = false
  return (chunk) => {
    for (let start = 0; start < chunk.length;) {
      const end = chunk.indexOf(0, start)
      if (oversized) {
        if (!recoverOversize || end < 0) return
        oversized = false
        start = end + 1
        continue
      }
      let data = chunk.subarray(start, end < 0 ? chunk.length : end)
      const size = used + data.length
      if (size > maxBytes) {
        oversized = !recoverOversize || end < 0
        buffer = Buffer.alloc(0)
        used = 0
        onError(new Error(FRAME_ERROR))
        if (oversized) return
        start = end + 1
        continue
      }
      if (end < 0 || used) {
        // 分帧时按倍数扩容。即使每次只收到一字节，也不为每个分片保留一个 Buffer。
        if (size > buffer.length) {
          const grown = Buffer.allocUnsafe(Math.min(maxBytes, Math.max(size, 4096, buffer.length * 2)))
          buffer.copy(grown, 0, 0, used)
          buffer = grown
        }
        data.copy(buffer, used)
        used = size
        if (end < 0) return
        data = buffer.subarray(0, used)
        buffer = Buffer.alloc(0)
        used = 0
      }
      start = end + 1
      let msg
      try { msg = JSON.parse(data.toString('utf8')) } catch { continue }
      onMsg(msg)
    }
  }
}

/** 可取消地等待外部工作，并接收它在取消之后才报出的错误。 */
export function abortable(work, signal) {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    Promise.resolve(work).then(
      (value) => { signal.removeEventListener('abort', abort); resolve(value) },
      (err) => { signal.removeEventListener('abort', abort); reject(err) },
    )
  })
}

const STALE_MS = 3600 * 1000 // 一小时没动过的临时用户目录：上回没删掉的（DSH 被强退、插件进程直接退出）
let swept = false

/** 清掉以前留下的临时用户目录（每个进程只扫一次；正在用的浏览器闲置 90 秒就关，不会一小时不动） */
function sweep(dir = os.tmpdir(), now = Date.now()) {
  if (swept) return
  swept = true
  let names = []
  try { names = fs.readdirSync(dir) } catch { return }
  for (const n of names) {
    if (!n.startsWith(PREFIX)) continue
    const p = path.join(dir, n)
    try { if (now - fs.statSync(p).mtimeMs > STALE_MS) fs.rmSync(p, { recursive: true, force: true }) } catch { /* 下次再说 */ }
  }
}

export function createBrowser({ bin = findBrowser(), log = () => {}, idleMs = IDLE_MS, launch = spawn, platform = process.platform, run = execFile } = {}) {
  let lifetime = null
  let proc = null
  let starting = null
  let closing = null // 正在等浏览器自己退出
  let dir = ''
  let seq = 0
  let open = 0
  let idle = null
  let dead = false // destroy() 之后：不再开浏览器，排队的、新来的都直接失败
  const pending = new Map() // 指令 id → 拒绝 / 应答处理
  const listeners = new Set() // 一直听的：{ method, sessionId, fn }
  const queue = [] // 等空位开页面的

  const fail = (err) => {
    for (const { reject } of pending.values()) reject(err)
  }

  const onMsg = (msg) => {
    if (!msg || typeof msg !== 'object') return
    if (msg.id) {
      const request = pending.get(msg.id)
      if (!request) return
      if (msg.error) request.reject(new Error(msg.error.message || 'cdp error'))
      else request.resolve(msg.result || {})
      return
    }
    for (const l of [...listeners]) if (l.method === msg.method && l.sessionId === msg.sessionId) { try { l.fn(msg.params || {}) } catch { /* 听的人自己的错 */ } }
  }

  /** 一直听一个事件，返回取消函数 */
  function on(method, sessionId, fn) {
    const l = { method, sessionId, fn }
    listeners.add(l)
    return () => listeners.delete(l)
  }

  async function call(method, params = {}, sessionId, signal, owner = proc) {
    signal?.throwIfAborted()
    if (!owner || owner !== proc || closing) throw new Error('browser not running')
    return new Promise((resolve, reject) => {
      const id = ++seq
      const abort = () => finish(reject, signal.reason)
      const timer = setTimeout(() => finish(reject, new Error(`${method} timeout`)), CALL_MS)
      const finish = (complete, value) => {
        if (!pending.delete(id)) return
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        complete(value)
      }
      pending.set(id, {
        resolve: (value) => finish(resolve, value),
        reject: (err) => finish(reject, err),
      })
      signal?.addEventListener('abort', abort, { once: true })
      try {
        owner.stdio[3].write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`, (err) => {
          if (err) finish(reject, err)
        })
      } catch (err) { finish(reject, err) }
    })
  }

  /** 到点照样往下走，提前离开页面时清掉监听和计时器。 */
  function waitForLoad(sessionId) {
    let cancel
    const promise = new Promise((resolve) => {
      const off = on('Page.loadEventFired', sessionId, () => cancel())
      const timer = setTimeout(() => cancel(), LOAD_MS)
      cancel = () => { clearTimeout(timer); off(); resolve() }
    })
    return { promise, cancel }
  }

  // 宿主进程退出时浏览器来不及报「退出了」：那时同步删掉临时目录
  let onHostExit = null
  function cleanup() {
    if (onHostExit) { process.removeListener('exit', onHostExit); onHostExit = null }
    proc = null
    disconnect(new Error('browser exited'))
    lifetime = null
    const d = dir
    dir = ''
    // 自己建的临时用户目录：浏览器退了马上删（Windows 上进程刚退时文件可能还占着，隔一会儿再试，最多三次；
    // 还删不掉的，下次开浏览器时按时间清掉）
    if (d) {
      let tries = 0
      const rm = () => {
        try { fs.rmSync(d, { recursive: true, force: true }) } catch (e) {
          if (++tries < 4) setTimeout(rm, 2000).unref?.()
          else log(new Error(`临时目录删不掉，留在 ${d}：${e && e.message}`))
        }
      }
      rm()
    }
  }

  function disconnect(err) {
    fail(err)
    listeners.clear()
    lifetime?.abort(err)
  }

  async function start() {
    while (closing) await closing // 上一个还在关：等它退了再开，别往快关掉的浏览器发命令
    if (dead) throw new Error('browser closed')
    if (starting) return starting // 正在开：进程有了、还没回话，一起等它
    if (proc) return
    if (!bin) throw new Error('no-browser')
    sweep()
    starting = (async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX))
      const d = dir
      onHostExit = () => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* 下次开浏览器时按时间清 */ } }
      process.once('exit', onHostExit)
      const args = ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check',
        '--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-default-apps', '--disable-component-update',
        '--mute-audio', '--hide-scrollbars', '--force-color-profile=srgb',
        ...(platform === 'darwin' ? ['--use-mock-keychain'] : []),
        ...(platform === 'linux' && process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []),
        'about:blank']
      // Windows 上 USERPROFILE 被改到别处（测试、隔离环境里常这么做）时，浏览器卡住一句话都不回：给它系统记的真用户目录
      let env = process.env
      if (platform === 'win32') { try { env = { ...process.env, USERPROFILE: os.userInfo().homedir } } catch { /* 拿不到就照旧 */ } }
      const p = launch(bin, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true, env })
      proc = p
      lifetime = new AbortController()
      const exited = () => { if (proc === p) cleanup() }
      const broken = (err) => {
        if (proc !== p || closing) return
        log(err)
        stop(err)
      }
      p.once('exit', exited)
      p.once('close', exited) // spawn 失败时只有 error / close，没有 exit
      p.on('error', (err) => {
        if (p.pid) broken(err)
        else if (proc === p) { log(err); cleanup() }
      })
      const input = p.stdio[3]
      const output = p.stdio[4]
      // 保留读帧器原有的默认行为。真实连接超限时，两边都回收浏览器并让下一次请求重开。
      const read = frameReader(onMsg, broken, MAX_BYTES, false)
      output.on('data', (chunk) => { if (proc === p && !closing) read(chunk) })
      output.on('error', broken)
      output.on('end', () => broken(new Error('browser pipe closed')))
      input.on('error', broken)
      await call('Browser.getVersion')
    })()
    try {
      await starting
      touch() // 也覆盖所有等待方在握手完成前取消的情况
    } catch (err) {
      if (proc) stop(err)
      else if (dir) cleanup() // launch 同步抛错
      throw err
    } finally { starting = null }
  }

  function stop(reason = new Error('browser closed')) {
    clearTimeout(idle)
    const p = proc
    if (!p || closing) return
    // 等它真退出：这段时间来的新任务不能接着用这条快断的管道
    let done
    closing = new Promise((r) => { done = r })
    const kill = setTimeout(() => { try { p.kill('SIGKILL') } catch { /* 已经退了 */ } }, platform === 'win32' ? CLOSE_MS * 5 : CLOSE_MS)
    const closed = () => {
      p.removeListener('exit', closed)
      p.removeListener('close', closed)
      clearTimeout(kill)
      closing = null
      done()
    }
    p.once('exit', closed)
    p.once('close', closed)
    disconnect(reason)
    if (platform === 'win32') {
      try { p.stdio[3].end() } catch { /* 已经断了 */ }
      const fallback = (err) => {
        if (!err || proc !== p) return
        log(err)
        try { p.kill() } catch { /* 已经退了 */ }
      }
      if (p.pid) {
        try { run('taskkill', ['/pid', String(p.pid), '/T', '/F'], fallback) } catch (err) { fallback(err) }
      }
      return
    }
    // 先让它自己关，以便它清掉自己的系统临时文件。等一会儿还没退再杀
    try { p.stdio[3].end(`${JSON.stringify({ id: ++seq, method: 'Browser.close' })}\0`) } catch { /* 已经断了 */ }
  }

  /** 插件停用：关掉浏览器，排队等页面的都失败，之后再也不开 */
  function destroy() {
    dead = true
    for (const entry of queue.splice(0)) entry.reject(new Error('browser closed'))
    stop()
  }

  const touch = () => {
    clearTimeout(idle)
    if (proc && !closing && !open && !dead) idle = setTimeout(() => { if (!open) stop() }, idleMs)
  }

  function acquire(signal) {
    signal?.throwIfAborted()
    if (dead) throw new Error('browser closed')
    if (open < MAX_PAGES) { open++; return }
    return new Promise((resolve, reject) => {
      const cleanup = () => signal?.removeEventListener('abort', cancel)
      const entry = {
        grant: () => { cleanup(); resolve() },
        reject: (err) => { cleanup(); reject(err) },
      }
      const cancel = () => {
        queue.splice(queue.indexOf(entry), 1)
        entry.reject(signal.reason)
      }
      queue.push(entry)
      signal?.addEventListener('abort', cancel, { once: true })
    })
  }

  /**
   * 开一个 w×h 的页面载入 url，fn(page) 里量 / 截图，完了关掉。
   * url 可以是函数：排到空位、真要开页面时才算（带时效口令的地址这样不会排队排过期）。
   * 只放这一页进来：页面自己跳走（改 location、meta refresh、自动点链接）都拦下（中止，原页面留着），记在 page.blocked。
   *   page.eval(表达式)：在页面里算（Promise 会等），返回 JSON 值
   *   page.shot({ clip })：截视口；clip（{ x, y, width, height }，CSS 像素，按整页坐标 = 视口位置 + 滚动距离）只截那一块 → JPEG Buffer
   *   page.call(方法, 参数)：直接发一条 CDP 指令（改视口大小、存 PDF 之类）
   *   page.blocked：拦下的跳转地址；page.exceptions：浏览器报上来的脚本错误（页面里的小脚本没装上时也有）
   */
  async function withPage({ url, w, h, scale = 1, dark = false, signal }, fn) {
    await acquire(signal)
    clearTimeout(idle)
    let owner, loaded
    let targetId = ''
    const offs = []
    const pageLifetime = new AbortController()
    try {
      signal?.throwIfAborted()
      if (dead) throw new Error('browser closed')
      // 等握手，但单个请求取消不影响一起等冷启动的请求。
      await abortable(start(), signal)
      signal?.throwIfAborted()
      if (!proc || closing) throw new Error('browser not running')
      owner = proc
      const pageSignal = AbortSignal.any([pageLifetime.signal, lifetime.signal, ...(signal ? [signal] : [])])
      try {
        // 等到 targetId 才能关掉这个标签页，即使请求在创建过程中取消。
        ;({ targetId } = await call('Target.createTarget', { url: 'about:blank' }))
      } catch (err) {
        if (proc === owner) stop(err) // 创建的结果未知，回收进程避免遗留标签页
        throw err
      }
      const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }, undefined, pageSignal, owner)
      const c = (m, p) => call(m, p, sessionId, pageSignal, owner)
      await c('Page.enable')
      pageSignal.throwIfAborted()
      const target = typeof url === 'function' ? await abortable(url(), pageSignal) : url
      pageSignal.throwIfAborted()
      const blocked = []
      const exceptions = []
      if (PAGE_DIAGNOSTICS) {
        let first = true
        offs.push(on('Fetch.requestPaused', sessionId, (p) => {
          // 只管最外面这一层（主框架的 id 就是 targetId）：页面自己嵌的框架本来就被 CSP 拦着
          if (first || p.frameId !== targetId) { if (p.frameId === targetId) first = false; c('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); return }
          if (blocked.length < 5) blocked.push(String(p.request && p.request.url || '').slice(0, 200))
          // Aborted：跳转作罢，不换成错误页，原页面留着接着量
          c('Fetch.failRequest', { requestId: p.requestId, errorReason: 'Aborted' }).catch(() => {})
        }))
        offs.push(on('Runtime.exceptionThrown', sessionId, (p) => {
          const d = p.exceptionDetails || {}
          const text = (d.exception && d.exception.description ? String(d.exception.description).split('\n')[0] : d.text) || '脚本出错'
          if (exceptions.length < 10) exceptions.push(text.slice(0, 240) + (d.lineNumber >= 0 ? `（第 ${d.lineNumber + 1} 行）` : ''))
        }))
        await c('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] })
        await c('Runtime.enable')
      }
      // 和右侧栏里一样按桌面方式排版（mobile: false）：页面宽就是 w，不看 <meta viewport>
      await c('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false })
      await c('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
      loaded = waitForLoad(sessionId)
      const nav = await c('Page.navigate', { url: target })
      if (nav.errorText) throw new Error(nav.errorText)
      await abortable(loaded.promise, pageSignal)
      pageSignal.throwIfAborted()
      const page = {
        eval: async (expression) => {
          const r = await c('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
          if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'eval failed')
          return r.result ? r.result.value : undefined
        },
        shot: async ({ clip, quality = 82 } = {}) => {
          const r = await c('Page.captureScreenshot', { format: 'jpeg', quality, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) })
          return Buffer.from(r.data, 'base64')
        },
        ...(PAGE_DIAGNOSTICS ? { url: target, call: c, blocked, exceptions } : {}),
      }
      return await abortable(fn(page), pageSignal)
    } finally {
      pageLifetime.abort(new Error('page closed'))
      loaded?.cancel()
      for (const off of offs) off()
      if (targetId && proc === owner && !closing) {
        try {
          const result = await call('Target.closeTarget', { targetId })
          if (result.success === false) throw new Error('could not close target')
        } catch (e) {
          if (proc === owner && !closing) { log(e); stop(e) }
        }
      }
      if (proc === owner && closing) await closing
      const next = queue.shift()
      if (next) next.grant() // 直接把名额交给排队的请求
      else open--
      touch()
    }
  }

  /** 只把浏览器开起来（开着没页面也照样到点关）。Windows 开机后头一回开要十几秒，体检先等它开好再计时 */
  async function ready() {
    await start()
    touch()
  }

  return {
    available: () => !!bin,
    bin: () => bin,
    ready,
    withPage,
    stop,
    destroy,
    running: () => !!proc && !starting && !closing, // 开好了、能用（还在开的、正在关的都不算）
  }
}
