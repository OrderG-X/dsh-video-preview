import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dvp-services-'))
process.env.HOME = process.env.USERPROFILE = dir
after(() => fs.rm(dir, { recursive: true, force: true }))
const { apply, makeHandlers, openSystemFile, PKG } = await import('../lib/index.js')
const base = '/dsh-video-preview/'
const owner = { principal: { kind: 'owner' } }
const sample = path.join(dir, 'sample.mp4')
await fs.writeFile(sample, '0123456789')

async function host(t, { openFile, registerViaApply = false } = {}) {
  const state = { peer: owner, conn: undefined }
  const routes = new Map()
  const disposers = []
  const ctx = {
    webServer: {
      register: (r) => { routes.set(r.path, r); return () => routes.delete(r.path) },
      getOrigin: () => state.origin,
    },
    effect: (f) => disposers.push(f()),
    get: () => state.conn,
    tools: { register() {} },
  }
  if (registerViaApply) apply(ctx)
  else {
    const handlers = makeHandlers(ctx, { openFile })
    for (const name of ['media', 'preview', 'subtitle', 'direct', 'open']) routes.set(base + name, { handler: handlers[name] })
    disposers.push(handlers.close)
  }
  const server = http.createServer((req, res) => {
    const route = routes.get(new URL(req.url, 'http://localhost').pathname)
    if (!route) { res.writeHead(404); return res.end() }
    if (state.remote) Object.defineProperty(req.socket, 'remoteAddress', { value: state.remote, configurable: true })
    route.handler(req, res, state.peer).catch(() => { if (!res.headersSent) res.writeHead(500); res.end() })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  state.origin = 'http://127.0.0.1:' + server.address().port
  const unload = async () => {
    for (const dispose of disposers.splice(0).reverse()) await dispose?.()
  }
  t.after(async () => {
    await unload()
    const closed = new Promise((done) => server.close(done))
    server.closeAllConnections()
    await closed
  })
  return {
    routes, state, unload,
    get: (name, file, opts) => fetch(state.origin + base + name + (file == null ? '' : '?p=' + encodeURIComponent(file)), opts),
  }
}

test('all five host routes forward peer and require authentication except the empty HEAD probe', async (t) => {
  const { routes, state, get } = await host(t, { registerViaApply: true })
  for (const name of ['media', 'direct', 'subtitle', 'open']) assert.equal(routes.get(base + name).auth, 'required')
  const auth = routes.get(base + 'preview').auth
  for (const [method, url, expected] of [
    ['HEAD', '/', 'anonymous'], ['HEAD', '/?p=', 'anonymous'], ['HEAD', '/?p=x', 'required'],
    ['GET', '/', 'required'], ['POST', '/', 'required'],
  ]) assert.equal(auth({ method, url }), expected)

  for (const peer of [null, {}, { principal: { kind: 'guest' } }]) {
    state.peer = peer
    state.conn = { requestRejection() { throw Error('should not run') } }
    for (const name of ['media', 'preview', 'direct', 'subtitle', 'open']) {
      const r = await get(name, sample, name === 'open' ? { method: 'POST' } : {})
      assert.equal(r.status, 403, name)
      assert.equal(r.headers.get('X-DSH-Video-Preview'), PKG)
    }
    const probe = await get('preview', null, { method: 'HEAD' })
    assert.equal(probe.status, 204)
    assert.equal(probe.headers.get('X-DSH-Video-Preview'), PKG)
    assert.equal((await get('preview', sample, { method: 'HEAD' })).status, 403)
  }
  state.peer = owner
  state.remote = '192.0.2.42'
  assert.equal(await (await get('preview', sample)).text(), '0123456789')
  state.peer = undefined
  state.conn = { requestRejection: () => undefined }
  assert.equal((await get('preview', sample)).status, 200)
  state.conn = { requestRejection: () => 401 }
  assert.equal((await get('preview', sample)).status, 401)
  state.conn = undefined
  assert.equal((await get('preview', sample)).status, 403)
})

test('a legacy connection without the validator fails closed even on loopback', async (t) => {
  const { state, get } = await host(t)
  state.peer = undefined
  state.conn = {}
  for (const name of ['media', 'preview', 'direct', 'subtitle', 'open']) assert.equal((await get(name, sample)).status, 403)
  assert.equal((await get('preview', null, { method: 'HEAD' })).status, 204)
  state.conn = undefined
  assert.equal((await get('preview', sample)).status, 200)
})

test('subtitle preference is VTT first, then SRT, in language order; SRT converts only cue timing', async (t) => {
  const { get } = await host(t)
  const movie = path.join(dir, '片段.name.mp4')
  await fs.writeFile(movie, 'video')
  const files = []
  for (const ext of ['.vtt', '.srt']) {
    for (const lang of ['', '.zh', '.zh-CN', '.en']) {
      const sub = movie.slice(0, -4) + lang + ext
      const cue = '1\n00:00:01.000 --> 00:00:02.200\n' + path.basename(sub) + ' 1,234\n'
      const vtt = 'WEBVTT\n\n' + cue
      const srt = '\uFEFF' + cue.replace('01.000', '01,000').replace('02.200', '02,200').replaceAll('\n', '\r\n')
      await fs.writeFile(sub, ext === '.vtt' ? vtt : srt)
      files.push([sub, vtt])
    }
  }
  for (const [sub, expected] of files) {
    const head = await get('subtitle', movie, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(await head.text(), '')
    const r = await get('subtitle', movie)
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('Content-Type'), 'text/vtt; charset=utf-8')
    assert.equal(r.headers.get('X-DSH-Video-Preview'), PKG)
    assert.equal(await r.text(), expected)
    await fs.unlink(sub)
  }
  const missing = await get('subtitle', movie)
  assert.equal(missing.status, 404)
  assert.equal(missing.headers.get('X-DSH-Video-Preview'), PKG)
})

test('subtitle checks the real extension, regular-file status, media existence and 5 MiB ceiling', async (t) => {
  const { get } = await host(t)
  const movie = path.join(dir, 'limits.mp4')
  await fs.writeFile(movie, 'movie')
  const first = path.join(dir, 'limits.vtt')
  const second = path.join(dir, 'limits.zh.vtt')
  const srt = path.join(dir, 'track.srt')
  await fs.writeFile(srt, '1\n00:00:00,100 --> 00:00:01,200\nhello')
  await fs.symlink(srt, second)
  await fs.symlink(sample, first)
  assert.match(await (await get('subtitle', movie)).text(), /^WEBVTT\n\n1\n00:00:00\.100/)
  await fs.unlink(second)
  assert.equal((await get('subtitle', movie)).status, 404)
  await fs.unlink(first)
  await fs.mkdir(first)
  assert.equal((await get('subtitle', movie)).status, 404)
  await fs.rmdir(first)
  await fs.writeFile(first, '')
  await fs.truncate(first, 5 * 1024 * 1024 + 1)
  assert.equal((await get('subtitle', movie)).status, 404)
  await fs.truncate(first, 5 * 1024 * 1024)
  assert.equal((await get('subtitle', movie, { method: 'HEAD' })).status, 200)
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dvp-sub-outside-'))
  t.after(() => fs.rm(outsideDir, { recursive: true, force: true }))
  const outsideSrt = path.join(outsideDir, 'escape.srt')
  await fs.writeFile(outsideSrt, '1\n00:00:00,100 --> 00:00:01,200\nsecret')
  const escapeLink = path.join(dir, 'limits.en.srt')
  await fs.symlink(outsideSrt, escapeLink)
  await fs.unlink(first)
  assert.equal((await get('subtitle', movie)).status, 404, 'out-of-directory symlink subtitle must be rejected')
  await fs.unlink(escapeLink)
  await fs.unlink(movie)
  assert.equal((await get('subtitle', movie)).status, 404)
  assert.equal((await get('direct', movie)).status, 404)
  assert.equal((await get('subtitle', srt)).status, 403)
})

test('concurrent desktop exchanges share one loopback listener and plugin unload closes it', async (t) => {
  const { get, state, unload } = await host(t, { registerViaApply: true })
  const sub = path.join(dir, 'sample.zh.vtt')
  await fs.writeFile(sub, 'WEBVTT\n\n')
  t.after(() => fs.unlink(sub))
  const exchange = () => get('direct', sample).then((r) => r.json())
  const listen = t.mock.method(http.Server.prototype, 'listen')
  assert.equal((await get('preview', sample, { method: 'HEAD' })).status, 200)
  assert.equal((await get('direct', sample + '.missing')).status, 403)
  assert.equal(listen.mock.callCount(), 0)
  const links = await Promise.all(Array.from({ length: 6 }, exchange))
  assert.equal(listen.mock.callCount(), 1)
  assert.deepEqual(listen.mock.calls[0].arguments.slice(0, 2), [0, '127.0.0.1'])
  assert.equal(new Set(links.map(({ src }) => new URL(src).origin)).size, 1)
  const { src, subtitle } = links[0]
  assert.equal(new URL(src).hostname, '127.0.0.1')
  assert.notEqual(new URL(src).origin, state.origin)
  assert.equal(new URL(src).pathname, '/media')
  assert.equal(new URL(subtitle).pathname, '/subtitle')
  for (const origin of ['dsh-app://app', state.origin, 'http://localhost:3000', 'https://[::1]']) {
    for (const url of [src, subtitle]) {
      const r = await fetch(url, { headers: { Origin: origin, Range: 'bytes=2-4' } })
      assert.equal(r.headers.get('Access-Control-Allow-Origin'), origin)
      assert.equal(r.headers.get('Vary'), 'Origin')
      assert.equal(r.status, url === src ? 206 : 200)
      assert.equal(await r.text(), url === src ? '234' : 'WEBVTT\n\n')
    }
  }
  for (const url of [src, subtitle]) {
    const head = await fetch(url, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(await head.text(), '')
    const other = await fetch(url, { headers: { Origin: 'https://example.org' } })
    assert.equal(other.headers.get('Access-Control-Allow-Origin'), null)
    assert.equal((await fetch(url, { method: 'POST' })).status, 405)
    const changed = new URL(url)
    changed.searchParams.set('p', 'different')
    assert.equal((await fetch(changed)).status, 403)
    changed.searchParams.delete('d')
    assert.equal((await fetch(changed)).status, 403)
    const wrongHost = await new Promise((ok, no) => {
      http.get(url, { headers: { host: 'example.org' } }, (r) => { r.resume(); ok(r.statusCode) }).on('error', no)
    })
    assert.equal(wrongHost, 403)
  }
  assert.equal((await fetch(new URL('/other', src))).status, 404)
  const without = path.join(dir, 'without.mp3')
  await fs.writeFile(without, 'audio')
  assert.equal((await (await get('direct', without)).json()).subtitle, '')
  await unload()
  await assert.rejects(fetch(src))
})

test('system player accepts the requested media formats and passes the real path to the injected opener', async (t) => {
  const opened = []
  const { get, state } = await host(t, { openFile: async (f) => opened.push(f) })
  const post = (file) => get('open', null, {
    method: 'POST', headers: { Origin: state.origin, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ path: file }),
  })
  for (const ext of 'avi flv wmv wma ts mpg mpeg rmvb 3gp m2ts vob asf aiff ape alac mkv mov mp4 m4v webm ogv mp3 wav ogg m4a aac flac opus oga weba'.split(' ')) {
    const file = path.join(dir, 'A file (1).' + ext.toUpperCase())
    await fs.writeFile(file, 'x')
    const r = await post(file)
    assert.equal(r.status, 200, ext)
    assert.deepEqual(await r.json(), { ok: true })
    assert.equal(opened.at(-1), await fs.realpath(file))
  }
  const link = path.join(dir, 'shortcut.avi')
  await fs.symlink(sample, link)
  assert.equal((await post(link)).status, 200)
  assert.equal(opened.at(-1), await fs.realpath(sample))
})

test('system open validates the method, origin, JSON body, file type, existence and owner before opening', async (t) => {
  const calls = []
  const { state, get } = await host(t, { openFile: async (f) => { calls.push(f); throw Error('cannot launch') } })
  const post = (body, headers = {}) => get('open', null, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body,
  })
  const body = JSON.stringify({ path: sample })
  assert.equal((await get('open', null)).status, 405)
  for (const origin of ['null', 'http://other.example', state.origin.replace('http:', 'https:')]) {
    assert.equal((await post(body, { origin })).status, 403)
  }
  for (const site of ['cross-site', 'same-site']) assert.equal((await post(body, { 'sec-fetch-site': site })).status, 403)
  for (const mime of ['text/plain', 'application/json-patch+json']) assert.equal((await post(body, { 'Content-Type': mime })).status, 415)
  for (const invalid of ['', '{', 'null', '[]', '{"path":13}']) assert.equal((await post(invalid)).status, 400)
  assert.equal((await post(' '.repeat(70000))).status, 413)
  const secret = path.join(dir, 'notes.txt')
  const link = path.join(dir, 'invalid.mov')
  const folder = path.join(dir, 'folder.mkv')
  await fs.writeFile(secret, 'notes')
  await fs.symlink(secret, link)
  await fs.mkdir(folder)
  for (const p of [secret, link, folder, 'relative.mp3', '\\\\evil\\share\\a.mp4', '//evil/share/a.mp4', '\\/evil/share/a.mp4', '/\\evil\\share\\a.mp4']) {
    const r = await post(JSON.stringify({ path: p }))
    assert.equal(r.status, 403)
    const j = await r.json()
    assert.equal(typeof j.error, 'string')
  }
  const notFound = await post(JSON.stringify({ path: path.join(dir, 'missing.mov') }))
  assert.equal(notFound.status, 404)
  assert.equal((await notFound.json()).error, 'not found')
  state.peer = null
  assert.equal((await post(body)).status, 403)
  assert.deepEqual(calls, [])
  state.peer = owner
  const failed = await post(body)
  assert.equal(failed.status, 500)
  assert.equal((await failed.json()).error, 'could not open media')
  assert.deepEqual(calls, [await fs.realpath(sample)])
})

test('system opener uses a literal argv on each platform and accepts explorer exit code 1 only on Windows', async () => {
  const real = path.join(dir, "film & sound's (final).mkv")
  const winExplorer = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe')
  for (const [platform, command] of [['darwin', '/usr/bin/open'], ['linux', 'xdg-open'], ['win32', winExplorer]]) {
    const run = (code) => (cmd, args, opts, cb) => {
      assert.equal(cmd, command)
      assert.deepEqual(args, [real])
      assert.ok(!opts.shell)
      cb(code ? Object.assign(Error('exit'), { code }) : null)
    }
    await openSystemFile(real, platform, run(0))
    if (platform === 'win32') await openSystemFile(real, platform, run(1))
    else await assert.rejects(openSystemFile(real, platform, run(1)))
    await assert.rejects(openSystemFile(real, platform, run(2)))
  }
})

test('streaming pins the opened descriptor when an editor replaces the path, and closes all descriptors', async (t) => {
  const { get } = await host(t)
  const file = path.join(dir, 'editing.mp4')
  await fs.writeFile(file, 'first cut')
  const real = await fs.realpath(file)
  const open = fs.open.bind(fs)
  const handles = []
  let mode = 'replace'
  t.mock.method(fs, 'open', async (...args) => {
    const fh = await open(...args)
    if (args[0] === real) {
      handles.push(fh)
      if (mode === 'replace') {
        await fs.rename(file, file + '.previous')
        await fs.writeFile(file, 'new revision')
      }
      if (mode === 'stat-error') fh.stat = async () => { throw Error('stat failed') }
      if (mode === 'stream-error') fh.createReadStream = () => { throw Error('stream failed') }
    }
    return fh
  })
  assert.equal(await (await get('preview', file)).text(), 'first cut')
  mode = ''
  assert.equal(await (await get('preview', file)).text(), 'new revision')
  assert.equal((await get('preview', file, { method: 'HEAD' })).status, 200)
  assert.equal((await get('preview', file, { headers: { Range: 'bytes=44-' } })).status, 416)
  mode = 'stat-error'
  assert.equal((await get('preview', file)).status, 403)
  mode = 'stream-error'
  await assert.rejects(get('preview', file).then((r) => r.text()))
  mode = ''
  await fs.truncate(file, 0)
  assert.equal(await (await get('preview', file)).text(), '')
  assert.ok(handles.length >= 7)
  assert.ok(handles.every((h) => h.fd === -1), 'all media FileHandles closed')
})
