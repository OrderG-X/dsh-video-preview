/**
 * dsh-video-preview —— 让 DSH 的对话流里能直接播视频/音频。
 *
 * DSH 的渲染块只有 text / image / file / table，没有 video，工具块又默认折叠。
 * 这个插件用四层组合把播放器送到用户眼前（全部走官方插件 API，零 @deepseek-ai/* 依赖）：
 *
 *   服务端  play_video 工具：校验文件 → 返回带签名的 URL →
 *           照官方 present 工具的机制 append deliverables/presented 事件
 *   路由    /dsh-video-preview/media   登录态和文件签名鉴权，支持 HTTP Range
 *           /dsh-video-preview/preview 宿主登录态鉴权（DSH 自己的 connection 服务验 cookie），供侧边栏/turnTail 用
 *           /dsh-video-preview/direct  桌面版专用：登录后换一个直连本机的短期地址（见 direct 处理函数）
 *   自动    这一轮新生成的媒体（录屏、转码、TTS…），模型不调工具也自动呈现（见 auto-present.js）
 *   客户端  turnTail 槽 → 播放器渲染在最终输出正下方（Claude/Codex 同款位置）
 *           documentPreviews 渲染器 → 侧边栏预览面板变播放器
 *           toolview 槽 → 展开工具块后的小播放器（兜底）
 *
 * 签名密钥持久化在 ~/.dsh/cache，同一台机器上 URL 跨重启、跨宿主（web/桌面）都有效。
 *
 * 主服务使用宿主提供的 owner 身份或旧版 connection 登录态；无连接服务时只接受回环同站请求。
 * 桌面版通过登录态换取短期签名，向独立的回环端口请求媒体和同名字幕。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import http from 'node:http'
import { pipeline } from 'node:stream/promises'
import { execFile } from 'node:child_process'
import { autoPresent, sessionCwd, fromBashPath } from './auto-present.js'
import { abortable, createBrowser } from './browser.js'
import { audioTrackState, probeFile } from './probe.js'
import { inspect, formatLook, parseTime, MAX_AT, MAX_FRAMES, MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS } from './look.js'

export const name = '@orderg-x/dsh-video-preview'
export const inject = ['tools', 'webServer', 'sessionProjections']

/** 包名：0.4.0 起叫 @orderg-x/dsh-video-preview（npm 上 dsh-video-preview 是别人的包）。之前从 GitHub 链接装的旧版叫 dsh-video-preview */
export const PKG = '@orderg-x/dsh-video-preview'
export const OLD_PKG = 'dsh-video-preview'

/**
 * 旧版（dsh-video-preview）是不是也装着、启用着。两份一起跑会抢同一批路由、同一个 play_video 工具，
 * 自动呈现也会出两遍，所以新版这时整个让开；客户端看路由回应头里的包名，也跟着让开。
 * 两个包都由 bundle patch 插在同一层，看自己条目所在分组的配置列表（entry.parent.data）就知道。
 */
export function oldCopyLoaded(ctx) {
  try {
    const siblings = ctx && ctx.fiber && ctx.fiber.entry && ctx.fiber.entry.parent && ctx.fiber.entry.parent.data
    if (!Array.isArray(siblings)) return false
    return siblings.some((o) => o && o.name === OLD_PKG && !o.disabled)
  } catch {
    return false
  }
}

const MEDIA_ROUTE = '/dsh-video-preview/media'
const PREVIEW_ROUTE = '/dsh-video-preview/preview'
const DIRECT_ROUTE = '/dsh-video-preview/direct'
const SUBTITLE_ROUTE = '/dsh-video-preview/subtitle'
const OPEN_ROUTE = '/dsh-video-preview/open'
/** 直连地址的有效期（秒）：只活在打开着的页面里，不写进会话历史 */
const DIRECT_TTL = 7 * 24 * 3600

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i

/**
 * 签名密钥：持久化在 ~/.dsh/cache 下（0600），同一台机器上跨重启、跨宿主（web / 桌面）一致。
 * 为什么不用每次启动的随机 token：URL 会写进会话历史，宿主一重启（或在桌面端打开 web 端
 * 创建的会话）token 就对不上，媒体请求全部 403。
 */
function loadSecret() {
  const file = path.join(os.homedir(), '.dsh', 'cache', 'dsh-video-preview.secret')
  try {
    const s = fs.readFileSync(file, 'utf8').trim()
    if (s) return s
  } catch { /* 首次使用，落到下面生成 */ }
  const s = crypto.randomBytes(32).toString('hex')
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, s, { mode: 0o600 })
  } catch { /* 写不进盘就退化为进程内密钥：本进程内 URL 仍有效 */ }
  return s
}
const SECRET = loadSecret()

/** token = HMAC(secret, 文件绝对路径)。同一台机器上同一文件的 URL 永远相同。 */
function tokenFor(file) {
  return crypto.createHmac('sha256', SECRET).update(file).digest('hex').slice(0, 32)
}

function tokenOk(file, t) {
  return sameToken(tokenFor(file), t)
}

function sameToken(want, got) {
  const a = Buffer.from(want)
  const b = Buffer.from(String(got || ''))
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/** 直连 token：和到期时间绑在一起，跟会话历史里的 t 不是一回事 */
function directTokenFor(file, exp) {
  return crypto.createHmac('sha256', SECRET).update(`direct\n${exp}\n${file}`).digest('hex').slice(0, 32)
}

function directOk(file, d, e) {
  const exp = Number(e)
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isInteger(exp) || exp < now || exp > now + DIRECT_TTL + 60) return false
  return sameToken(directTokenFor(file, exp), d)
}

// DSH 的播放器是 Chromium 内核，这些能直接播（mkv / 3gp 要看里面的编码，播不了前端会说清楚）
const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm', '.ogv', '.mkv', '.3gp'])
const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus', '.weba'])
// 这些 Chromium 根本不认：与其给用户一个黑框，不如直接告诉模型先转码
const UNPLAYABLE_EXT = new Set(['.avi', '.flv', '.wmv', '.asf', '.wma', '.ts', '.mts', '.m2ts',
  '.mpg', '.mpeg', '.vob', '.rm', '.rmvb', '.amr', '.ape'])
const UNPLAYABLE_AUDIO = new Set(['.wma', '.amr', '.ape'])

const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.ogv': 'video/ogg', '.mkv': 'video/x-matroska', '.3gp': 'video/3gpp',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.opus': 'audio/ogg',
  '.weba': 'audio/webm',
}

function kindOf(file) {
  const ext = path.extname(file).toLowerCase()
  if (VIDEO_EXT.has(ext)) return 'video'
  if (AUDIO_EXT.has(ext)) return 'audio'
  return null
}

/** shell 单引号：文件名里的 $(...)、反引号、双引号都原样当字面，单引号写成 '\'' */
/** 各系统装 ffmpeg 的一句话 */
const FFMPEG_INSTALL = { darwin: 'brew install ffmpeg', win32: 'winget install ffmpeg', linux: 'sudo apt install ffmpeg（或用系统自带的包管理器）' }

function shq(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'"
}

/** 转码建议：模型能照着跑，用户也看得懂（播不了的格式都不是 .mp4 / .m4a，输出名不会和输入撞） */
function convertHint(file) {
  const ext = path.extname(file).toLowerCase()
  const audio = UNPLAYABLE_AUDIO.has(ext)
  const out = file.slice(0, file.length - ext.length) + (audio ? '.m4a' : '.mp4')
  const cmd = audio
    ? `ffmpeg -i ${shq(file)} -c:a aac ${shq(out)}`
    : `ffmpeg -i ${shq(file)} -c:v libx264 -c:a aac -movflags +faststart ${shq(out)}`
  return { out, cmd }
}

/** 工具参数里的路径 → 绝对路径：~ 换成家目录，相对路径按会话的工作目录算；没有工作目录就返回空串 */
function resolvePath(raw, cwd) {
  const p = fromBashPath(String(raw || '')).replace(/^~(?=[\\/]|$)/, os.homedir())
  if (path.isAbsolute(p)) return path.resolve(p)
  return cwd ? path.resolve(cwd, p) : ''
}

function urlFor(file) {
  const p = encodeURIComponent(file)
  return `${MEDIA_ROUTE}?t=${tokenFor(file)}&p=${p}`
}

// ── 把门 ────────────────────────────────────────────────────────────────────

/** DSH 自己对外的 host（绑在非本机地址时用得上）；还没开始监听就拿不到 */
function ownHost(ctx) {
  try { return new URL(ctx.webServer.getOrigin()).host } catch { return '' }
}

/** Host 必须是本机名或 DSH 自己的地址（防 DNS 重绑定） */
function hostOk(req, own) {
  const host = String(req.headers.host || '')
  return LOOPBACK_HOST.test(host) || !!(own && host === own)
}

/** Host / Sec-Fetch-Site / Origin 三道，照 DSH 自家路由的规矩 */
function fenceOk(req, own) {
  const host = String(req.headers.host || '')
  if (!hostOk(req, own)) return false
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try { return new URL(origin).host === host } catch { return false }
}

/** DSH 的 connection 服务：验登录 cookie 用的就是它。拿不到（比如老版本）返回 null */
function connectionOf(ctx) {
  try {
    return ctx.get('connection')
  } catch {
    return null
  }
}

// 每个回应都带这个头：前端出错时靠它分清「插件的路由在回话」还是「路由根本没挂上」；
// 值是包名，客户端靠它认出应答的是新版还是旧版（旧版的值是 '1'）
const MARK = { 'X-DSH-Video-Preview': PKG }

function reply(res, code, text) {
  res.writeHead(code, { ...MARK, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(text)
}

function json(res, body, code = 200, extra = {}) {
  res.writeHead(code, { ...MARK, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra })
  res.end(JSON.stringify(body))
}

const READ_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)
const SUB_EXTS = new Set(['.vtt', '.srt'])
const SUB_LANGS = ['', '.zh', '.zh-CN', '.en']
const MAX_SUBTITLE = 5 << 20
const MAX_CONCURRENT_SUBS = 8
let activeSubtitles = 0
const isUncPath = (p) => /^[\\/]{2}/.test(p)
const extension = (p) => path.extname(p).toLowerCase()
const systemMedia = (p) => kindOf(p) || UNPLAYABLE_EXT.has(extension(p)) || ['.aiff', '.alac'].includes(extension(p))

/** Validate both names, then inspect and read the same descriptor. O_NONBLOCK keeps FIFOs from hanging open. */
async function openRegular(file, allowed) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || isUncPath(file) || !allowed(file)) return null
  const real = await fs.promises.realpath(file)
  if (isUncPath(real) || !allowed(real)) return null
  const fh = await fs.promises.open(real, READ_FLAGS)
  try {
    const stat = await fh.stat()
    if (stat.isFile()) return { real, stat, fh }
  } catch (err) {
    await fh.close()
    throw err
  }
  await fh.close()
  return null
}

async function mediaFile(file, res, allowed = kindOf, asJson = false) {
  const send = asJson ? (code, msg) => json(res, { error: msg }, code) : (code, msg) => reply(res, code, msg)
  try {
    const f = await openRegular(file, allowed)
    if (f) return f
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') {
      send(404, 'not found')
      return null
    }
  }
  send(403, 'forbidden')
  return null
}

async function findSubtitle(real) {
  const dir = path.dirname(real)
  const base = real.slice(0, -path.extname(real).length)
  for (const ext of SUB_EXTS) {
    for (const lang of SUB_LANGS) {
      const f = await openRegular(base + lang + ext, (p) => SUB_EXTS.has(extension(p))).catch(() => null)
      if (!f) continue
      if (path.dirname(f.real) === dir && f.stat.size <= MAX_SUBTITLE) return f
      await f.fh.close()
    }
  }
  return null
}

async function subtitleFor(file, res) {
  const f = await mediaFile(file, res)
  if (!f) return
  await f.fh.close()
  return findSubtitle(f.real)
}

async function serveSubtitle(req, res, file) {
  if (activeSubtitles >= MAX_CONCURRENT_SUBS) return reply(res, 503, 'too many subtitle requests')
  activeSubtitles++
  try {
    const sub = await subtitleFor(file, res)
    if (!sub) {
      if (sub === null) reply(res, 404, 'not found')
      return
    }
    try {
      let text
      if (req.method !== 'HEAD') {
        // Read at most the validated size even if another process appends to the file.
        const chunks = []
        if (sub.stat.size) {
          for await (const chunk of sub.fh.createReadStream({ end: sub.stat.size - 1 })) chunks.push(chunk)
        }
        text = Buffer.concat(chunks).toString('utf8')
        if (extension(sub.real) === '.srt') {
          text = 'WEBVTT\n\n' + text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
            .replace(/^(\s*\d+:\d{2}:\d{2}),(\d{3}[ \t]+-->[ \t]+\d+:\d{2}:\d{2}),(\d{3})/gm, '$1.$2.$3')
        }
      }
      res.writeHead(200, { ...MARK, 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(text)
    } finally {
      await sub.fh.close()
    }
  } finally {
    activeSubtitles--
  }
}

async function serveMedia(req, res, file) {
  const f = await mediaFile(file, res)
  if (f) await stream(req, res, f)
}

function getOrHead(req, res) {
  if (req.method === 'GET' || req.method === 'HEAD') return true
  reply(res, 405, 'method not allowed')
  return false
}

async function listenLocal(handler) {
  const server = http.createServer((req, res) => {
    handler(req, res).catch(() => {
      if (!res.headersSent) reply(res, 500, 'error')
      else res.destroy()
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => {
      server.close(done)
      server.closeAllConnections()
    }),
  }
}

function directCors(req, res) {
  res.setHeader('Vary', 'Origin')
  const origin = req.headers.origin
  if (/^dsh-app:\/\/[a-z0-9.-]+$/i.test(origin) || /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
  }
}

async function directRequest(req, res) {
  if (!LOOPBACK.has(req.socket.remoteAddress) || !hostOk(req)) return reply(res, 403, 'forbidden')
  if (!getOrHead(req, res)) return
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1')
  if (pathname !== '/media' && pathname !== '/subtitle') return reply(res, 404, 'not found')
  const file = searchParams.get('p') || ''
  if (!directOk(file, searchParams.get('d'), searchParams.get('e'))) return reply(res, 403, 'forbidden')
  // crossorigin="anonymous" also puts the media element itself into CORS mode.
  directCors(req, res)
  if (pathname === '/subtitle') return serveSubtitle(req, res, file)
  return serveMedia(req, res, file)
}

export function openSystemFile(real, platform = process.platform, run = execFile) {
  if (typeof real !== 'string' || !real || isUncPath(real)) return Promise.reject(new Error('invalid path'))
  const cmd = platform === 'win32'
    ? path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe')
    : platform === 'darwin'
      ? '/usr/bin/open'
      : 'xdg-open'
  return new Promise((resolve, reject) => {
    run(cmd, [real], { windowsHide: true }, (err) => {
      if (err && !(platform === 'win32' && err.code === 1)) reject(err)
      else resolve()
    })
  })
}

function sameOriginPost(req, ctx) {
  if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return false
  const origin = req.headers.origin
  if (!origin) return true // native requests may omit Origin
  if (origin === 'dsh-app://app') return LOOPBACK.has(req.socket.remoteAddress)
  if (origin === `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`) return true
  try { return origin === new URL(ctx.webServer.getOrigin()).origin && new URL(origin).host === req.headers.host } catch { return false }
}

async function readOpenPath(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 65536) {
      req.resume()
      throw new RangeError('body too large')
    }
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (typeof body?.path !== 'string' || !body.path) throw new Error('expected path')
  return body.path
}

export function makeHandlers(ctx, { openFile = openSystemFile } = {}) {
  let listener
  let disposed = false

  function signedIn(req, res, peer, asJson = false) {
    let rejection
    if (peer !== undefined) {
      if (peer?.principal?.kind !== 'owner') rejection = 403
    } else {
      const conn = connectionOf(ctx)
      if (typeof conn?.requestRejection === 'function') rejection = conn.requestRejection(req)
      else if (conn || !LOOPBACK.has(req.socket.remoteAddress) || !fenceOk(req, ownHost(ctx))) rejection = 403
    }
    if (!rejection) return true
    const msg = rejection === 401 ? 'unauthorized' : 'forbidden'
    if (asJson) json(res, { error: msg }, rejection)
    else reply(res, rejection, msg)
    return false
  }

  const params = (req) => new URL(req.url, 'http://127.0.0.1').searchParams

  async function media(req, res, peer) {
    if (peer === undefined && !fenceOk(req, ownHost(ctx))) return reply(res, 403, 'forbidden')
    if (!signedIn(req, res, peer) || !getOrHead(req, res)) return
    const q = params(req)
    const file = q.get('p') || ''
    if (!tokenOk(file, q.get('t'))) return reply(res, 403, 'forbidden')
    return serveMedia(req, res, file)
  }

  async function preview(req, res, peer) {
    const file = params(req).get('p')
    if (req.method === 'HEAD' && !file) return reply(res, 204, '')
    if (signedIn(req, res, peer) && getOrHead(req, res)) return serveMedia(req, res, file)
  }

  async function subtitle(req, res, peer) {
    if (signedIn(req, res, peer) && getOrHead(req, res)) return serveSubtitle(req, res, params(req).get('p'))
  }

  async function direct(req, res, peer) {
    if (!signedIn(req, res, peer) || !getOrHead(req, res)) return
    const file = params(req).get('p')
    const sub = await subtitleFor(file, res)
    if (sub === undefined) return
    if (sub) await sub.fh.close()
    if (disposed) return reply(res, 503, 'unavailable')
    listener ??= listenLocal(directRequest).catch((err) => { listener = undefined; throw err })
    const { origin } = await listener
    const exp = Math.floor(Date.now() / 1000) + DIRECT_TTL
    const query = `?d=${directTokenFor(file, exp)}&e=${exp}&p=${encodeURIComponent(file)}`
    json(res, { src: origin + '/media' + query, subtitle: sub ? origin + '/subtitle' + query : '' })
  }

  async function open(req, res, peer) {
    if (!signedIn(req, res, peer, true)) return
    if (req.method !== 'POST') return json(res, { error: 'method not allowed' }, 405)
    if (!sameOriginPost(req, ctx)) return json(res, { error: 'forbidden' }, 403)
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return json(res, { error: 'expected JSON' }, 415)
    let file
    try { file = await readOpenPath(req) } catch (err) {
      if (err instanceof RangeError) {
        json(res, { error: 'body too large' }, 413, { Connection: 'close' })
        res.once('finish', () => req.destroy())
        return
      }
      return json(res, { error: 'invalid body' }, 400)
    }
    const f = await mediaFile(file, res, systemMedia, true)
    if (!f) return
    try {
      const [fstat, lst] = await Promise.all([
        f.fh.stat({ bigint: true }),
        fs.promises.lstat(f.real, { bigint: true }),
      ])
      if (!lst.isFile() || lst.dev !== fstat.dev || lst.ino !== fstat.ino) {
        return json(res, { error: 'forbidden' }, 403)
      }
      await openFile(f.real)
      json(res, { ok: true })
    } catch {
      json(res, { error: 'could not open media' }, 500)
    } finally {
      await f.fh.close()
    }
  }

  async function close() {
    disposed = true
    const server = await listener
    if (server) await server.close()
  }

  return { media, preview, direct, subtitle, open, close }
}

/** 只认单段 Range；格式不对或多段就当没带（回整个文件），起点越界才 416 */
function parseRange(header, total) {
  if (!header || total === 0) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim())
  if (!m || (m[1] === '' && m[2] === '')) return null
  if (m[1] === '') {
    const n = Number(m[2])
    if (n === 0) return 'unsatisfiable'
    return { start: Math.max(0, total - n), end: total - 1 }
  }
  const start = Number(m[1])
  const end = m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1)
  if (start >= total) return 'unsatisfiable'
  if (end < start) return null
  return { start, end }
}

/** 流式回文件，支持 Range（能拖进度条）。读盘出错只断这一个请求，不能把 DSH 带崩 */
async function stream(req, res, { real, stat, fh }) {
  const total = stat.size
  const head = {
    ...MARK,
    // 整个文件多大：前端卡片上显示用（Content-Length 遇到 Range 只是一段，还可能被宿主中间件拿掉）
    'X-DSH-Video-Size': String(total),
    'Content-Type': MIME[path.extname(real).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  }
  try {
    const range = parseRange(req.headers.range, total)
    if (range === 'unsatisfiable') {
      res.writeHead(416, { ...head, 'Content-Range': `bytes */${total}` })
      return res.end()
    }
    if (range) {
      res.writeHead(206, { ...head, 'Content-Length': range.end - range.start + 1, 'Content-Range': `bytes ${range.start}-${range.end}/${total}` })
    } else {
      res.writeHead(200, { ...head, 'Content-Length': total })
    }
    if (req.method === 'HEAD' || total === 0) return res.end()
    await pipeline(fh.createReadStream(range || { end: total - 1 }), res)
  } catch (e) {
    if (!res.headersSent) throw e
    res.destroy()
  } finally {
    await fh.close()
  }
}

// ── 工具外壳（不 import 任何 @deepseek-ai/*，形状按 dsh-tools 的产出手搓）──────

function specToJsonSchema(spec) {
  const properties = {}
  const required = []
  for (const [key, node] of Object.entries(spec)) {
    const { required: isRequired, ...rest } = node
    properties[key] = rest
    if (isRequired) required.push(key)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) }
}

function defineTool(options) {
  return {
    name: options.name,
    description: options.description,
    parameters: specToJsonSchema(options.parameters),
    output: { schema: options.output.schema, render: options.output.render },
    ...(options.presentCall ? { presentCall: options.presentCall } : {}),
    execute: options.execute,
  }
}

function fmtSize(n) {
  if (n > 1 << 30) return (n / (1 << 30)).toFixed(2) + ' GB'
  if (n > 1 << 20) return (n / (1 << 20)).toFixed(1) + ' MB'
  return Math.round(n / 1024) + ' KB'
}

export function apply(ctx) {
  if (oldCopyLoaded(ctx)) {
    try { ctx.logger.warn(`${OLD_PKG}（旧版）还装着：${PKG} 先不启动，移除旧版并重启 DSH 后接管`) } catch { /* 没 logger 就算了 */ }
    return
  }
  const handlers = makeHandlers(ctx)
  ctx.effect(() => handlers.close, 'dsh-video-preview: desktop media server')
  const previewAuth = (req) => req.method === 'HEAD' && !new URL(req.url, 'http://x').searchParams.get('p') ? 'anonymous' : 'required'
  for (const [route, handle, auth] of [
    [MEDIA_ROUTE, handlers.media, 'required'],
    [PREVIEW_ROUTE, handlers.preview, previewAuth],
    [DIRECT_ROUTE, handlers.direct, 'required'],
    [SUBTITLE_ROUTE, handlers.subtitle, 'required'],
    [OPEN_ROUTE, handlers.open, 'required'],
  ]) {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact', path: route, auth, handler: (req, res, peer) => handle(req, res, peer),
    }), `dsh-video-preview: ${route}`)
  }

  const tool = defineTool({
    name: 'play_video',
    description:
      '在对话里直接播放一个本地视频或音频文件，播放器出现在回复正下方，能拖进度条。' +
      '用户想看 / 听某个已有的本地媒体文件时用它。' +
      '你这一轮里自己生成、录制、下载、转码出来的视频音频不用调它：回复里写出文件的完整路径，回合结束时播放器会自动出现。' +
      '能播：mp4 m4v mov webm ogv mkv、mp3 wav ogg m4a aac flac opus。' +
      'avi / flv / wmv / wma / ts / mpg 这类播不了，要先用 ffmpeg 转成 mp4（音频转 m4a）再播。' +
      '大文件不会读进内存，走 HTTP Range 流式传输。',
    parameters: {
      path: { type: 'string', required: true, description: '本地文件的绝对路径，例如 /Users/me/Movies/a.mp4' },
      title: { type: 'string', description: '可选：播放器上方显示的标题，默认用文件名' },
      autoplay: { type: 'boolean', description: '可选：是否自动播放（默认 false，浏览器通常也会拦）' },
      loop: { type: 'boolean', description: '可选：是否循环播放（默认 false）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
          url: { type: 'string' },
          kind: { type: 'string' },
          name: { type: 'string' },
          size: { type: 'string' },
        },
        required: ['text', 'url'],
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    // 客户端 toolview 从这里读 url / kind / name
    // 这里拿不到会话：相对路径不知道按哪个目录算，不签名（地址以工具输出为准，不能按 DSH 进程目录猜）
    presentCall: (args) => {
      const raw = String(args.path || '')
      const file = resolvePath(raw, '')
      let info = { url: '', kind: 'video', name: path.basename(file || raw), size: '', path: file || raw }
      if (file) {
        try {
          const st = fs.statSync(file)
          info = {
            ...info,
            url: urlFor(file),
            kind: kindOf(file) || 'video',
            size: fmtSize(st.size),
          }
        } catch { /* 文件不存在时前端会显示错误 */ }
      }
      return {
        card: 'video-preview',
        kind: 'other',
        title: args.title || info.name,
        rawInput: args,
        ...info,
        autoplay: !!args.autoplay,
        loop: !!args.loop,
      }
    },
    async execute(args, exec) {
      const raw = String(args.path || '')
      if (!raw) throw new Error('path 不能为空')
      const agent = (exec && exec.agent) || undefined
      const session = agent && agent.session
      // 相对路径按会话的工作目录算（和官方 present 一样），不按 DSH 进程的目录
      const file = resolvePath(raw, session ? sessionCwd(ctx, session) : '')
      if (!file) throw new Error(`拿不到会话的工作目录，请给绝对路径：${raw}`)
      let st
      try {
        st = await fs.promises.stat(file)
      } catch {
        throw new Error(`找不到文件：${file}`)
      }
      if (!st.isFile()) throw new Error(`不是文件：${file}`)
      const ext = path.extname(file).toLowerCase()
      if (UNPLAYABLE_EXT.has(ext)) {
        const { out, cmd } = convertHint(file)
        throw new Error(
          `DSH 的播放器（Chromium 内核）放不了 ${ext} 格式。先转成 ${path.extname(out)} 再播：\n${cmd}\n` +
          `没装 ffmpeg 的话：${FFMPEG_INSTALL[process.platform] || FFMPEG_INSTALL.linux}。转好后用 play_video 播 ${out}`)
      }
      const kind = kindOf(file)
      if (!kind) {
        throw new Error(`不支持的格式：${ext || '（没有扩展名）'}。能播的：${[...VIDEO_EXT, ...AUDIO_EXT].join(' ')}`)
      }
      const url = urlFor(file)
      const label = args.title || path.basename(file)

      // 照官方 present 工具的机制：把视频作为 deliverable 呈现 →
      // turnTail 渲染内联播放器 + 原生文件芯片（在侧边栏预览）
      // title / autoplay / loop 跟着文件走，回复下方的播放器从这里读
      try {
        if (session && ctx.sessionProjections && typeof session.append === 'function') {
          const boundary = ctx.sessionProjections.stateOf(session, 'turnBoundary')
          if (boundary && Number.isInteger(boundary.lastTurn)) {
            session.append('deliverables/presented', {
              turn: boundary.lastTurn,
              callId: (exec && exec.callId) || 'play_video',
              files: [{
                path: file,
                description: `▶️ ${label}`,
                ...(args.title ? { title: String(args.title) } : {}),
                ...(args.autoplay ? { autoplay: true } : {}),
                ...(args.loop ? { loop: true } : {}),
              }],
            })
          }
        }
      } catch { /* 呈现失败不影响播放本体 */ }

      return {
        text: `▶️ ${label}（${kind === 'video' ? '视频' : '音频'}，${fmtSize(st.size)}）\n${url}`,
        url,
        kind,
        name: path.basename(file),
        size: fmtSize(st.size),
      }
    },
  })

  ctx.tools.register(tool)

  // look_video 用的无头浏览器：用到时才开，闲置自己关，插件停用时关掉
  let browser = null
  ctx.effect(() => {
    const b = createBrowser({ log: (e) => { try { ctx.logger.warn(`dsh-video-preview: 无头浏览器：${e && e.message ? e.message : e}`) } catch { /* 没 logger 就算了 */ } } })
    browser = b
    return () => { b.destroy(); if (browser === b) browser = null }
  }, 'dsh-video-preview: headless browser')
  ctx.tools.register(lookTool(ctx, () => browser))

  if (typeof ctx.on === 'function') {
    autoPresent(ctx, {
      kindOf,
      log: (e) => {
        try { ctx.logger.warn(`dsh-video-preview: 自动呈现出错：${e && e.message ? e.message : e}`) } catch { /* 没 logger 就算了 */ }
      },
    })
  }
}

// ── look_video：让模型自己看视频 ────────────────────────────────────────────

/**
 * 给无头浏览器开的临时服务：只在 127.0.0.1 上、只给这一个文件、路径里带随机口令，看完就关。
 * 和 DSH 自己的服务分开：不用登录态，页面和视频同源（能整个读出来解声音、画到画布上取帧）。
 */
export async function serveOne(real) {
  const key = crypto.randomBytes(16).toString('hex')
  const server = await listenLocal(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname
    if (!LOOPBACK.has(req.socket.remoteAddress) || !hostOk(req)) return reply(res, 403, 'forbidden')
    if (!getOrHead(req, res)) return
    if (p === `/${key}/`) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end('<!doctype html><meta charset="utf-8"><title>look</title><body style="margin:0">')
    }
    if (p !== `/${key}/media`) return reply(res, 404, 'not found')
    await serveMedia(req, res, real)
  })
  return { page: `${server.origin}/${key}/`, src: `${server.origin}/${key}/media`, close: server.close }
}

/** look_video 的图：存进 DSH 的附件库，附件引用放进工具结果；附件库用不了就存成文件（一天前的顺手删掉） */
const LOOK_DIR = path.join(os.tmpdir(), 'dsh-video-look')

function pruneLookDir(maxAge = 24 * 3600 * 1000) {
  let names = []
  try { names = fs.readdirSync(LOOK_DIR) } catch { return }
  const old = Date.now() - maxAge
  for (const n of names) {
    const f = path.join(LOOK_DIR, n)
    try { if (fs.statSync(f).mtimeMs < old) fs.rmSync(f, { force: true }) } catch { /* 下次再说 */ }
  }
}

async function keepImages(ctx, jpgs, base, log, signal) {
  const attachments = ctx && typeof ctx.get === 'function' ? ctx.get('attachments') : null
  const name = (i) => `${base.replace(/[^\w.-]+/g, '-').slice(0, 60)}-${i + 1}.jpg`
  if (attachments) {
    try {
      const refs = await attachments.saveImages(jpgs.map((b, i) => ({ data: b, mediaType: 'image/jpeg', name: name(i) })))
      return { images: [...refs] }
    } catch (e) { log(e) }
  }
  signal.throwIfAborted()
  pruneLookDir()
  fs.mkdirSync(LOOK_DIR, { recursive: true })
  const files = jpgs.map((b, i) => {
    const f = path.join(LOOK_DIR, `${Date.now().toString(36)}-${name(i)}`)
    fs.writeFileSync(f, b)
    return f
  })
  return { files }
}

/** 工具结果显示成：文字 + 一张张图 */
function withImages(value) {
  const blocks = [{ type: 'text', text: value.text }]
  for (const ref of Array.isArray(value.images) ? value.images : []) blocks.push({ type: 'image', attachment: ref })
  return blocks
}

/** 只读文件头就够的格式（probe.js 认得的） */
const ISO_EXT = new Set(['.mp4', '.m4v', '.mov', '.m4a', '.3gp'])

function withLookDeadline(inspectFile, timeoutMs) {
  return async (args, exec) => {
    const deadline = new AbortController()
    const signal = exec?.signal ? AbortSignal.any([exec.signal, deadline.signal]) : deadline.signal
    signal.throwIfAborted()
    const timer = setTimeout(() => deadline.abort(new Error('成片验收超时')), timeoutMs)
    try { return await abortable(inspectFile(args, exec, signal), signal) } finally { clearTimeout(timer) }
  }
}

export function lookTool(ctx, getBrowser, { serve = serveOne, timeoutMs = 120000 } = {}) {
  const log = (e) => { try { ctx.logger.warn(`dsh-video-preview: look_video：${e && e.message ? e.message : e}`) } catch { /* 没 logger 就算了 */ } }
  return defineTool({
    name: 'look_video',
    description:
      '本地视频或音频的成片验收。交付前抽帧查黑帧、卡帧，测静音、爆音和左右声道，检查编码及手机兼容性。' +
      `默认按时间均匀取样并返回拼图。at 查看指定时刻的大图（最多 ${MAX_AT} 个），from / to 限定片段，frames 设置抽帧数（最多 ${MAX_FRAMES}）。`,
    parameters: {
      path: { type: 'string', required: true, description: '本地文件的绝对路径，例如 /Users/me/Movies/demo.mp4' },
      at: { type: 'array', items: { type: 'string' }, description: `可选：看这几刻的大图，写成 "0:12"、"1:05.5" 或秒数 "83"（最多 ${MAX_AT} 个）` },
      from: { type: 'string', description: '可选：只看从这里开始的一段，如 "0:30"' },
      to: { type: 'string', description: '可选：只看到这里为止，如 "1:00"' },
      frames: { type: 'number', description: `可选：拼图里取几帧（默认按长短 4–12 帧，最多 ${MAX_FRAMES}）` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' }, images: { type: 'array', items: { type: 'object' } } },
        required: ['text'],
      },
      render: (_args, value) => withImages(value),
    },
    execute: withLookDeadline(async (args, exec, signal) => {
      const a = args || {}
      const raw = String(a.path || '')
      if (!raw) throw new Error('path 不能为空')
      const session = exec && exec.agent && exec.agent.session
      const file = resolvePath(raw, session ? sessionCwd(ctx, session) : '')
      if (!file) throw new Error(`拿不到会话的工作目录，请给绝对路径：${raw}`)
      let real, st
      try {
        real = await fs.promises.realpath(file)
        st = await fs.promises.stat(real)
      } catch {
        throw new Error(`找不到文件：${file}`)
      }
      if (!st.isFile()) throw new Error(`不是文件：${file}`)
      const ext = path.extname(real).toLowerCase()
      if (UNPLAYABLE_EXT.has(ext)) {
        const { out, cmd } = convertHint(real)
        return { text: `${ext} 格式浏览器打不开，看不了。先转成 ${path.extname(out)}：\n${cmd}\n转好后再用 look_video 看 ${out}` }
      }
      const kind = kindOf(real)
      if (!kind) return { text: `不是视频 / 音频文件（${ext || '没有扩展名'}）。能看的：${[...VIDEO_EXT, ...AUDIO_EXT].join(' ')}` }

      const at = (Array.isArray(a.at) ? a.at : a.at ? [a.at] : []).slice(0, MAX_AT).map(parseTime)
      if (at.some((t) => Number.isNaN(t))) return { text: `认不出时间：${JSON.stringify(a.at)}。写成 "0:12"、"1:05.5" 或秒数 "83"。` }
      const from = a.from != null && a.from !== '' ? parseTime(a.from) : 0
      const to = a.to != null && a.to !== '' ? parseTime(a.to) : Infinity
      if (Number.isNaN(from) || Number.isNaN(to)) return { text: `认不出 from / to：${a.from ?? ''} / ${a.to ?? ''}。写成 "0:30" 这样。` }
      if (to <= from) return { text: `to（${a.to}）要比 from（${a.from}）晚。` }

      signal.throwIfAborted()
      const probe = ISO_EXT.has(ext) ? await probeFile(real, signal).catch(() => null) : null
      signal.throwIfAborted()
      const base = { name: path.basename(real), size: fmtSize(st.size), probe, kind, ext }
      const b = getBrowser()
      if (!b || !b.available()) {
        return { text: `${formatLook({ ...base, res: null })}\n\n这台电脑上没找到 Chrome / Edge，看不了画面、量不了声音（上面只是文件头里的信息）。` }
      }
      const noTrack = audioTrackState(probe) === 'absent'
      const long = probe && probe.duration > MAX_AUDIO_SECONDS
      const audioSkipped = st.size > MAX_AUDIO_BYTES ? `文件太大（${fmtSize(st.size)}），没量声音。` : long ? `超过 ${MAX_AUDIO_SECONDS / 60} 分钟，没量声音。` : ''
      let srv
      let closed = false
      const closeServer = () => {
        closed = true
        const active = srv
        srv = undefined
        return active?.close()
      }
      // withPage only resolves this URL after acquiring a browser slot.
      const page = async () => {
        signal.throwIfAborted()
        const created = await serve(real)
        if (closed || signal.aborted) {
          await created.close()
          signal.throwIfAborted()
          throw new Error('video server closed')
        }
        srv = created
        return srv.page
      }
      signal.addEventListener('abort', closeServer, { once: true })
      let res
      try {
        res = await inspect(b, {
          page, src: () => srv.src, kind, at: at.length ? at : null, from, to, frames: a.frames,
          wantAudio: !noTrack && !audioSkipped, duration: probe?.duration, signal,
        })
      } catch (e) {
        signal.throwIfAborted()
        log(e)
        return { text: `${formatLook({ ...base, res: null })}\n\n无头浏览器没看成（${e && e.message ? e.message : e}），上面只是文件头里的信息。` }
      } finally {
        signal.removeEventListener('abort', closeServer)
        await closeServer()
      }
      signal.throwIfAborted()
      const jpgs = res.jpgs.map((x) => Buffer.from(x, 'base64'))
      const kept = jpgs.length ? await keepImages(ctx, jpgs, path.basename(real, ext), log, signal) : {}
      const text = formatLook({ ...base, res, audioSkipped, images: kept.images ? kept.images.length : 0, files: kept.files || [] })
      return kept.images ? { text, images: kept.images } : { text }
    }, timeoutMs),
  })
}
