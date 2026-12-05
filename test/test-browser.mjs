/**
 * 无头浏览器的进程管理（不开真浏览器，用假进程）：node --test test/test-browser.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, getEventListeners } from 'node:events'
import { PassThrough } from 'node:stream'

const { createBrowser, frameReader } = await import(new URL('../lib/browser.js', import.meta.url))

/** 会走完 withPage 的假浏览器：log 记下收到的指令、强杀信号；log.stuck 时不理 Browser.close（只能强杀） */
function pageLaunch(log, { pid = 4242, killDelay = 1 } = {}) {
  let opened = 0
  const launch = (_bin, _args, opts) => {
    log.env = opts.env
    opened++
    const p = new EventEmitter()
    const input = new PassThrough()
    const output = new PassThrough()
    p.pid = pid
    p.stdio = [null, null, null, input, output]
    log.output = output
    p.kill = (sig) => { log.killed = sig || 'SIGTERM'; setTimeout(() => p.emit('exit', 0), killDelay) }
    let buf = ''
    input.on('data', (c) => {
      buf += c
      let i
      while ((i = buf.indexOf('\0')) >= 0) {
        const msg = JSON.parse(buf.slice(0, i))
        buf = buf.slice(i + 1)
        log.push(msg.method)
        const r = (result) => output.write(JSON.stringify({ id: msg.id, result }) + '\0')
        if (msg.method === 'Browser.getVersion' && log.cold) log.ready = () => r({})
        else if (msg.method === 'Target.closeTarget' && log.holdClose) log.holdClose.push(() => r({ success: true }))
        else if (msg.method === 'Runtime.evaluate' && log.holdEval) { /* wait for cancellation */ }
        else if (msg.method === 'Target.createTarget') r({ targetId: 'T1' })
        else if (msg.method === 'Target.attachToTarget') r({ sessionId: 'S1' })
        else if (msg.method === 'Page.navigate') {
          r({ frameId: 'T1' })
          if (log.onNavigate) log.onNavigate()
          else setTimeout(() => output.write(JSON.stringify({ method: 'Page.loadEventFired', sessionId: 'S1', params: {} }) + '\0'), 2)
        } else if (msg.method === 'Browser.close') { r({}); if (!log.stuck) setTimeout(() => p.emit('exit', 0), 1) }
        else r({})
      }
    })
    return p
  }
  return { launch, opened: () => opened }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

test('关浏览器：先让它自己关（Browser.close），不强杀——强杀会在系统临时目录留下 com.google.Chrome.XXXXXX', async () => {
  const log = []
  const { launch } = pageLaunch(log)
  const b = createBrowser({ bin: '/fake/chrome', launch, platform: 'linux', idleMs: 10 })
  try {
    assert.equal(await b.withPage({ url: 'http://127.0.0.1:9/a.html', w: 100, h: 100 }, async () => 'x'), 'x')
    await wait(60)
    assert.equal(b.running(), false)
    assert.ok(log.includes('Browser.close'), log.join(','))
    assert.equal(log.killed, undefined)
  } finally { b.destroy() }
})

test('关浏览器：不肯自己退的到点强杀；关的途中新来的等它退了再开一个', async () => {
  const log = []
  log.stuck = true
  const { launch, opened } = pageLaunch(log)
  const b = createBrowser({ bin: '/fake/chrome', launch, platform: 'linux', idleMs: 10 })
  try {
    await b.withPage({ url: 'http://127.0.0.1:9/a.html', w: 100, h: 100 }, async () => 'x')
    await wait(60)
    assert.ok(log.includes('Browser.close'), '先请它自己关')
    const during = await b.withPage({ url: 'http://127.0.0.1:9/b.html', w: 100, h: 100 }, async () => 'ran')
    assert.equal(during, 'ran')
    assert.equal(log.killed, 'SIGKILL')
    assert.equal(opened(), 2)
  } finally { log.stuck = false; b.destroy(); await wait(20) }
})

test('关浏览器（Windows）：taskkill 还没杀完时来的新任务，等旧的退了再开一个', async () => {
  const log = []
  const { launch, opened } = pageLaunch(log, { killDelay: 150 })
  const taskkills = []
  const run = (cmd, args, done) => {
    taskkills.push([cmd, ...args])
    done(new Error('simulated'))
  }
  const b = createBrowser({ bin: '/fake/chrome', launch, platform: 'win32', idleMs: 10, run })
  try {
    await b.withPage({ url: 'http://127.0.0.1:9/a.html', w: 100, h: 100 }, async () => 'x')
    await wait(60)
    const during = await b.withPage({ url: 'http://127.0.0.1:9/b.html', w: 100, h: 100 }, async () => 'ran').catch((e) => e.message)
    assert.equal(during, 'ran')
    assert.equal(opened(), 2)
    assert.deepEqual(taskkills[0], ['taskkill', '/pid', '4242', '/T', '/F'])
    assert.equal(log.killed, 'SIGTERM')
  } finally { b.destroy(); await wait(200) }
})

const pageOptions = { url: 'http://127.0.0.1/test', w: 100, h: 100 }
async function until(check) {
  const deadline = Date.now() + 2000
  while (!check()) {
    if (Date.now() > deadline) assert.fail('timed out waiting for browser state')
    await wait(2)
  }
}

test('concurrent cold starts wait for Browser.getVersion; Windows uses the OS account home', async (t) => {
  const { userInfo } = await import('node:os')
  const log = []
  log.cold = true
  const { launch, opened } = pageLaunch(log)
  const b = createBrowser({ bin: '/fake/chrome', launch, platform: 'win32', run: (_bin, _args, cb) => cb(Error('simulated')) })
  t.after(() => b.destroy())
  const first = b.withPage(pageOptions, () => 1)
  await until(() => log.ready)
  const second = b.withPage(pageOptions, () => 2)
  await wait(5)
  assert.equal(b.running(), false)
  assert.deepEqual([...log], ['Browser.getVersion'])
  assert.equal(log.env.USERPROFILE, userInfo().homedir)
  log.ready()
  assert.deepEqual(await Promise.all([first, second]), [1, 2])
  assert.equal(opened(), 1)
})

test('queued page URLs stay lazy until a previous Target.closeTarget is acknowledged', async (t) => {
  const log = []
  const closing = []
  log.holdClose = closing
  const b = createBrowser({ bin: '/fake/chrome', launch: pageLaunch(log).launch, platform: 'linux' })
  t.after(() => b.destroy())
  const started = []
  const run = (i) => b.withPage({ ...pageOptions, url: () => { started.push(i); return pageOptions.url } }, () => i)
  const four = [0, 1, 2, 3].map(run)
  await until(() => closing.length === 3)
  assert.deepEqual(started, [0, 1, 2])
  assert.equal(log.filter((m) => m === 'Target.createTarget').length, 3)
  log.holdClose = null
  for (const confirm of closing) confirm()
  assert.deepEqual(await Promise.all(four), [0, 1, 2, 3])
  assert.deepEqual(started, [0, 1, 2, 3])
})

test('CDP bounds each frame across chunks, discards an oversized frame, and parses subsequent frames', () => {
  const messages = []
  const errors = []
  const read = frameReader((m) => messages.push(m), (err) => errors.push(err.message), 9)
  read(Buffer.from('{"id":'))
  read(Buffer.from('1}\0{"id":22}\0'))
  read(Buffer.from('{"id":3333'))
  read(Buffer.from('}\0{"id":4}\0this is much too large\0{"id":5}\0'))
  assert.deepEqual(messages, [{ id: 1 }, { id: 22 }, { id: 4 }, { id: 5 }])
  assert.deepEqual(errors, ['CDP frame too large', 'CDP frame too large'])
})

test('look_video queue cancellation and total deadline skip the listener; active cancellation closes it', async (t) => {
  const fs = await import('node:fs/promises')
  const os = (await import('node:os')).default
  const path = await import('node:path')
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dvp-look-cancel-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  t.mock.method(os, 'homedir', () => dir)
  const { lookTool, serveOne } = await import('../lib/index.js')
  const file = path.join(dir, 'music.wav')
  await fs.writeFile(file, 'media')
  const log = []
  log.holdEval = true
  const b = createBrowser({ bin: '/fake/chrome', launch: pageLaunch(log).launch, platform: 'linux' })
  t.after(() => b.destroy())
  const urls = []
  const serve = async (p) => {
    const s = await serveOne(p)
    urls.push(s.page)
    return s
  }
  const tool = lookTool({}, () => b, { serve })
  const deadline = lookTool({}, () => b, { serve, timeoutMs: 100 })
  assert.match(tool.description, /成片验收/)
  let holders = 0
  const gate = Promise.withResolvers()
  const held = Promise.all([1, 2, 3].map(() => b.withPage(pageOptions, async () => { holders++; await gate.promise })))
  try {
    await until(() => holders === 3)
    const ctl = new AbortController()
    const queued = tool.execute({ path: file }, { signal: ctl.signal })
    const expired = deadline.execute({ path: file })
    await wait(15)
    ctl.abort(Error('user cancelled'))
    await assert.rejects(queued, /user cancelled/)
    await assert.rejects(expired, /超时/)
    assert.deepEqual(urls, [])
  } finally {
    gate.resolve()
    await held
  }
  const ctl = new AbortController()
  const active = tool.execute({ path: file }, { signal: ctl.signal })
  await until(() => log.includes('Runtime.evaluate'))
  assert.equal(urls.length, 1)
  assert.equal((await fetch(urls[0])).status, 200)
  ctl.abort(Error('stop current job'))
  await assert.rejects(active, /stop current job/)
  await assert.rejects(fetch(urls[0]))
  await assert.rejects(deadline.execute({ path: file }), /超时/)
  assert.equal(urls.length, 2)
  await assert.rejects(fetch(urls[1]))
  assert.equal(await b.withPage(pageOptions, () => 'slot available'), 'slot available')
})

test('取消等待页面载入时关闭目标，移除监听并释放名额', { timeout: 2000 }, async (t) => {
  const navigating = Promise.withResolvers()
  const log = []
  log.onNavigate = navigating.resolve
  const b = createBrowser({ bin: '/fake/chrome', launch: pageLaunch(log).launch, platform: 'linux' })
  t.after(() => b.destroy())

  const ctl = new AbortController()
  const job = b.withPage({ ...pageOptions, signal: ctl.signal }, assert.fail)
  await navigating.promise
  ctl.abort(new Error('load cancelled'))
  await assert.rejects(job, /load cancelled/)
  assert.equal(getEventListeners(ctl.signal, 'abort').length, 0)
  assert.ok(log.includes('Target.closeTarget'))
  log.onNavigate = null
  assert.equal(await b.withPage(pageOptions, () => 'ready'), 'ready')
})

test('CDP 管道断开时拒绝活跃任务，下一次打开新进程', { timeout: 2000 }, async (t) => {
  const log = []
  const { launch, opened } = pageLaunch(log)
  const b = createBrowser({ bin: '/fake/chrome', launch, platform: 'linux' })
  t.after(() => b.destroy())

  const job = b.withPage(pageOptions, () => {
    log.output.emit('error', new Error('broken CDP pipe'))
    return new Promise(() => {})
  })
  await assert.rejects(job, /broken CDP pipe/)
  assert.ok(log.includes('Browser.close'))
  assert.equal(await b.withPage(pageOptions, () => 'recovered'), 'recovered')
  assert.equal(opened(), 2)
})
