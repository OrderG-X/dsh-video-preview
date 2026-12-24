// node e2e/video.mjs [--dsh 0.3.0-rc.2] [--cli-dir <预装 dsh 和 pnpm 的临时 npm 项目>]
// Alpha trial: --dsh 0.4.0-alpha.1 --probe-alpha --evidence-dir <outside-repo> [--fixture <320x180 WebM>].
// Only a private, temporary package opts in to this exact prerelease. No change to the shipped range.
// 只有模型响应由回环服务提供；用真实 Web 客户端提交消息，经 play_video 工具、
// 回合尾部的内联卡片、插件 HTTP 路由及 Chrome 解码，检查点击后画面和时间都在走。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { findBrowser, frameReader } from '../lib/browser.js'

const { values: args } = parseArgs({ options: { dsh: { type: 'string', default: 'next' }, 'cli-dir': { type: 'string' }, 'fixture': { type: 'string' }, 'evidence-dir': { type: 'string' }, 'probe-alpha': { type: 'boolean', default: false } } })
assert.match(args.dsh, /^(latest|next|\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?)$/)
const root = path.resolve(import.meta.dirname, '..')
const canary = args['probe-alpha']
if (canary) assert.equal(args.dsh, '0.4.0-alpha.1', '--probe-alpha is scoped to this exact experimental build')
const out = args['evidence-dir'] && path.resolve(args['evidence-dir'])
if (out) fs.mkdirSync(out, { recursive: true })
const win = process.platform === 'win32'
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-video-e2e-')))
const cli = args['cli-dir'] ? path.resolve(args['cli-dir']) : path.join(tmp, 'cli')
const home = path.join(tmp, 'home')
const work = path.join(tmp, 'work')
const clip = path.join(work, 'deepseek-harness', 'default-workspace', 'sample.webm')
const env = { ...process.env, HOME: home, USERPROFILE: home, DSH_HOME: path.join(tmp, 'dsh-home'),
  DEEPSEEK_API_KEY: 'sk-local-fixture', npm_config_registry: 'https://registry.npmjs.org/' }
function run(cmd, argv, cwd) {
  const r = spawnSync(cmd, argv, { cwd, env, encoding: 'utf8', shell: win && cmd === 'npm', timeout: 900000 })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error((r.stdout + r.stderr).slice(-1800))
  return r.stdout.trim()
}

let requested = false
let toolOK = false
const model = http.createServer(async (req, res) => {
  if (!req.url.includes('/messages')) return res.writeHead(404).end()
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw)
  const content = body.messages?.at(-1)?.content
  const result = Array.isArray(content) && content.find(c => c.type === 'tool_result' && c.tool_use_id === 'toolu_video')
  if (result) toolOK = !result.is_error && JSON.stringify(result.content).includes('/dsh-video-preview/media')
  const play = !requested && body.tools?.some(t => t.name === 'play_video') && JSON.stringify(content || '').includes('VIDEO-E2E')
  if (play) requested = true
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const emit = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  emit('message_start', { message: { id: 'msg_' + Date.now(), type: 'message', role: 'assistant', model: 'deepseek-flash', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } })
  emit('content_block_start', { index: 0, content_block: play ? { type: 'tool_use', id: 'toolu_video', name: 'play_video', input: {} } : { type: 'text', text: '' } })
  emit('content_block_delta', { index: 0, delta: play ? { type: 'input_json_delta', partial_json: JSON.stringify({ path: clip }) } : { type: 'text_delta', text: 'Video sample.' } })
  emit('content_block_stop', { index: 0 })
  emit('message_delta', { delta: { stop_reason: play ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } })
  emit('message_stop', {})
  res.end()
})

let web, chrome
async function openTab(url) {
  const bin = findBrowser()
  assert.ok(bin, '需要 Chrome 或 Edge')
  chrome = spawn(bin, ['--headless=new', '--remote-debugging-pipe', '--mute-audio', '--no-first-run',
    '--disable-extensions', '--disable-background-networking', '--no-default-browser-check', '--use-mock-keychain',
    '--window-size=1440,900', '--user-data-dir=' + path.join(tmp, 'chrome'), 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  let seq = 0
  const pending = new Map()
  chrome.stdio[4].on('data', frameReader(m => pending.get(m.id)?.(m)))
  const cdp = (method, params, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(method + ' 超时')) }, 30000)
    pending.set(id, m => {
      clearTimeout(timer)
      pending.delete(id)
      if (m.error) reject(new Error(m.error.message))
      else resolve(m.result)
    })
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0')
  })
  const { targetId } = await cdp('Target.createTarget', { url })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  return (method, params) => cdp(method, params, sessionId)
}

async function verify(url) {
  const send = await openTab(url)
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  const wait = async (label, expression, timeout = 60000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const v = await evaluate(expression)
      if (v) return v
      await sleep(200)
    }
    throw new Error(label + ' 超时，play_video requested=' + requested + ', result=' + toolOK)
  }
  const composer = `document.querySelector('[contenteditable="true"], textarea')`
  await wait('打开对话', `!!${composer}`, 120000)
  const next = `[...document.querySelectorAll('button, [role="button"]')].find(x => /^(继续|continue)$/i.test(x.textContent.trim()))`
  for (let i = 0; i < 8; i++) {
    await sleep(600)
    await evaluate(`${next}?.click()`)
  }
  await evaluate(`${composer}.focus()`)
  await send('Input.insertText', { text: 'VIDEO-E2E play sample.webm' })
  await sleep(300)
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : '' })
  // 工具块里的 /media 兜底播放器也会挂载，不能把它当成回合尾部的 /preview。
  const video = `document.querySelector('.dvp-list .dvp-vcard video[src*="/dsh-video-preview/preview?"]')`
  const pos = await wait('内联预览', `(() => {
    const v = ${video}
    const cover = v?.closest('.dvp-vcard').querySelector('.dvp-cover')
    if (!cover || v.videoWidth !== 320 || v.videoHeight !== 180 || !v.paused) return false
    const src = new URL(v.currentSrc)
    if (src.pathname !== '/dsh-video-preview/preview' || !src.searchParams.get('p')?.endsWith('sample.webm')) return false
    cover.scrollIntoView({ block: 'center' })
    const r = cover.getBoundingClientRect()
    return r.width && r.height && { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...pos, button: 'left', clickCount: 1 })
  const progress = await wait('实播', `(() => {
    const v = ${video}
    const quality = v?.getVideoPlaybackQuality()
    const frames = quality && quality.totalVideoFrames - quality.droppedVideoFrames
    return v && !v.error && !v.paused && !v.muted && v.currentTime > 1.5 && frames > 10 && { seconds: v.currentTime, frames }
  })()`, 15000)
  for (let i = 0; i < 50 && !toolOK; i++) await sleep(200)
  assert.ok(requested && toolOK, '未拿到 play_video 工具的媒体地址')
  console.log('✓ DSH Chat → play_video → 320×180 WebM → 点击播放', progress)
  if (!out && !canary) return
  const screenshot = async name => {
    if (out) fs.writeFileSync(path.join(out, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  }
  await screenshot('inline')
  const click = async (label, selector) => {
    const node = `document.querySelector(${JSON.stringify(selector)})`
    const point = await wait(label, `(() => {
      const el = ${node}
      if (!el || el.disabled) return false
      el.scrollIntoView({block:'nearest'})
      const r=el.getBoundingClientRect()
      return r.width && r.height && {x:r.x+r.width/2,y:r.y+r.height/2}
    })()`)
    await send('Input.dispatchMouseEvent',{type:'mouseMoved', ...point})
    const actual = await wait(label + ' hit target', `(() => {
      const el=${node},r=el?.getBoundingClientRect()
      if (!r) return false
      const x=r.x+r.width/2,y=r.y+r.height/2
      return el.contains(document.elementFromPoint(x,y)) && {x,y}
    })()`,5000)
    for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,...actual,button:'left',clickCount:1})
  }
  await click('打开侧栏', '.dvp-list .dvp-vcard:has(video[src*="/dsh-video-preview/preview?"]) button[data-k="sidebar"]')
  const pane = '.dvp-pane .dvp-player.is-stage'
  await wait('侧栏元数据', `(() => {
    const v = document.querySelector('${pane} video')
    return v?.videoWidth === 320 && v.videoHeight === 180 && !v.error && v.currentSrc.includes('/dsh-video-preview/preview?')
  })()`)
  if (await evaluate(`document.querySelector('${pane} video').paused`)) await click('点击侧栏播放', pane + ' button[data-k="play"]')
  const side = await wait('侧栏实际解码', `(() => {
    const v = document.querySelector('${pane} video'), q = v?.getVideoPlaybackQuality()
    return v && !v.error && !v.paused && v.currentTime > 1.5 && q.totalVideoFrames-q.droppedVideoFrames > 10
      && {seconds:v.currentTime, frames:q.totalVideoFrames-q.droppedVideoFrames,width:v.videoWidth,height:v.videoHeight}
  })()`, 15000)
  console.log('✓ 侧栏实际播放', side)
  await screenshot('sidebar')
  if (out) fs.writeFileSync(path.join(out, 'playback.json'), JSON.stringify({ host: args.dsh, exactAlphaTrial: canary, platform: process.platform, inline: progress, sidebar: side },null,2))
}

function stop(p) {
  if (!p?.pid || p.exitCode !== null) return
  if (win) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'])
  else p.kill()
}
try {
  fs.mkdirSync(home)
  fs.mkdirSync(path.dirname(clip), { recursive: true })
  fs.copyFileSync(args.fixture ? path.resolve(args.fixture) : path.join(root, (out || canary) ? 'e2e/fixtures/silent-motion.webm' : 'test/fixtures/black-left.webm'), clip)
  // Normal installs always use the shipped manifest. A prerelease trial packs a private
  // throwaway copy, changing only this peer for one exact host; never mutate the checkout.
  let packRoot = root
  if (canary) {
    packRoot = path.join(tmp,'alpha-trial')
    fs.mkdirSync(packRoot)
    const copied = JSON.parse(fs.readFileSync(path.join(root,'package.json')))
    for (const name of [...copied.files, 'LICENSE']) if (fs.existsSync(path.join(root,name))) fs.cpSync(path.join(root,name),path.join(packRoot,name),{recursive:true})
    copied.peerDependencies['@deepseek-ai/dsh-tools'] += ' || =0.4.0-alpha.1'
    copied.private = true
    fs.writeFileSync(path.join(packRoot,'package.json'), JSON.stringify(copied,null,2))
  }
  const tgz = run('npm', ['pack', '--silent', '--pack-destination', win ? '"' + tmp + '"' : tmp], packRoot)
  if (!args['cli-dir']) {
    fs.mkdirSync(cli)
    fs.writeFileSync(path.join(cli, 'package.json'), '{"private":true}')
    run('npm', ['i', '@deepseek-ai/dsh@' + args.dsh, 'pnpm@11', '--no-audit', '--no-fund'], cli)
  }
  const cliDir = path.join(cli, 'node_modules/@deepseek-ai/dsh')
  const version = JSON.parse(fs.readFileSync(path.join(cliDir, 'package.json'))).version
  console.log('DSH', version, process.platform)
  if (/^\d/.test(args.dsh)) assert.equal(version, args.dsh)
  // 直接使用所装 DSH 的校验器：它会检查可选 peer，并在 semver 范围中计入预发布版。
  const fromCli = createRequire(path.join(cliDir, 'package.json'))
  const boot = fromCli.resolve('@deepseek-ai/dsh-app-boot')
  const { evaluatePluginCompatibility } = await import(pathToFileURL(boot).href)
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json')))
  for (const v of ['0.1.0-rc.1', '0.2.2-rc.5', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0', '0.3.1', '0.3.99']) {
    assert.equal(evaluatePluginCompatibility(manifest, {}, v), undefined, '应放行 ' + v)
  }
  for (const v of ['0.3.0-alpha.1', '0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0']) {
    assert.equal(evaluatePluginCompatibility(manifest, {}, v)?.exempted, false, '应拦截 ' + v)
  }
  console.log('✓ DSH 版本边界：8 个放行，4 个拒绝')
  const bin = path.join(cliDir, 'lib/bin.js')
  const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH'
  env[key] = path.join(cli, 'node_modules/.bin') + path.delimiter + env[key]
  const installed = run(process.execPath, [bin, 'plugin', '--profile', 'web', 'add', path.join(tmp, tgz)], work)
  if (out) fs.writeFileSync(path.join(out,'install.log'),installed)
  console.log('DSH web profile install returned zero')
  // DSH 首次创建工作区默认调用系统查询 Documents，改 HOME 并不能隔离。
  const patch = path.join(env.DSH_HOME, 'profiles', 'web', 'cordis.patch.yml')
  const existing = fs.existsSync(patch) ? fs.readFileSync(patch, 'utf8').replace(/^\[\]\s*$/m, '') : ''
  fs.writeFileSync(patch, existing + `\n- id: workspace-controller\n  name: "@deepseek-ai/dsh-api-workspace-controller"\n  config:\n    documentsDirectory: ${JSON.stringify(work)}\n`)
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve))
  env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:' + model.address().port
  web = spawn(process.execPath, [bin, 'web', '--no-open', '--port', '0', '--host', '127.0.0.1'], { env, cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
  const url = await new Promise((resolve, reject) => {
    let log = ''
    const timer = setTimeout(() => reject(new Error('DSH 启动超时')), 180000)
    const onData = chunk => {
      if (out) fs.appendFileSync(path.join(out,'boot.log'),String(chunk).replace(/([?&]token=)[^\s&]+/g,'$1[redacted]'))
      log = (log + chunk).slice(-8000)
      const match = /dsh web: (http:\/\/\S+)/.exec(log)
      if (match) { clearTimeout(timer); resolve(match[1]) }
    }
    web.stdout.on('data', onData)
    web.stderr.on('data', onData)
    web.on('exit', () => { clearTimeout(timer); reject(new Error('DSH 已退出')) })
  })
  console.log('DSH web is listening')
  if (out || canary) {
    const identity = await fetch(new URL('/dsh-video-preview/preview',url),{method:'HEAD',redirect:'manual'})
    const signer = identity.headers.get('x-dsh-video-preview')
    console.log('plugin route',identity.status,signer)
    assert.equal(signer,'@orderg-x/dsh-video-preview','plugin route did not activate')
    if (out) fs.writeFileSync(path.join(out,'route.json'),JSON.stringify({status:identity.status,plugin:signer}))
  }
  await verify(url)
} finally {
  stop(chrome)
  stop(web)
  model.close()
  model.closeAllConnections()
  await sleep(800)
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
