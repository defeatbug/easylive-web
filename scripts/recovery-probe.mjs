/**
 * 本地双人回归。测试服务需 AUTH_MODE=off、RECORD_ENABLED=true、RESUME_GRACE=5s。
 * 使用临时录制目录。只模拟设备、网络故障和 AI 纪要，房间、媒体、录制、白板走真实服务。
 */
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const url = process.env.PROBE_URL ?? 'https://localhost:5173'
const room = 'recovery-' + Date.now()
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
})
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] })
ctx.setDefaultTimeout(15000)

async function prepare(name) {
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    window.probe = { joins: [], publications: [] }
    const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (constraints.video && probe.busy) {
        if (constraints.audio === false) probe.cameraRetried = true
        throw new DOMException('Camera busy', 'NotReadableError')
      }
      return getMedia(constraints)
    }
    const addTrack = RTCPeerConnection.prototype.addTrack
    RTCPeerConnection.prototype.addTrack = function (track, ...streams) {
      probe.publisher = this
      probe.publications.push({ kind: track.kind, enabled: track.enabled })
      return addTrack.call(this, track, ...streams)
    }
    const NativeSocket = WebSocket
    window.WebSocket = class extends NativeSocket {
      constructor(address, ...rest) {
        const signaling = new URL(address, location.href).pathname === '/ws'
        // 让握手异步失败，覆盖真实浏览器的 onerror 和 onclose 回调。
        if (signaling && probe.offline) address = new URL('/probe-offline', address).href
        super(address, ...rest)
        if (!signaling) return
        probe.socket = this
        this.addEventListener('message', (event) => {
          const msg = JSON.parse(event.data)
          if (msg.type !== 'joined') return
          probe.joins.push({ id: msg.participantId, resumed: !!msg.resumed, count: msg.room.participants.length })
          if (probe.summary) {
            msg.room.aiSummary = { active: true, markdown: probe.summary }
            Object.defineProperty(event, 'data', { value: JSON.stringify(msg) })
          }
        })
      }
    }
  })
  await page.goto(url)
  const inputs = page.locator('form input[type="text"], form input:not([type])')
  await inputs.first().fill(room)
  await inputs.nth(1).fill(name)
  await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
  return page
}

const join = (page) => page.click('form button[type=submit]')
async function playing(page, count) {
  // 等每个视频实际呈现多个新帧，避免把重连前残留的静止画面当成恢复。
  await page.waitForFunction((n) => {
    probe.frames ??= new WeakMap()
    return [...document.querySelectorAll('video')].filter((v) => {
      if (!v.videoWidth || v.readyState < 2) return false
      const frames = v.getVideoPlaybackQuality().totalVideoFrames
      if (!probe.frames.has(v)) probe.frames.set(v, frames)
      return frames > probe.frames.get(v) + 2
    }).length >= n
  }, count)
  await page.evaluate(() => { probe.frames = undefined })
}
const send = (page, msg) => page.evaluate((m) => probe.socket.send(JSON.stringify(m)), msg)
const interrupt = (page) => page.evaluate(() => { probe.offline = true; probe.socket.close() })
const restore = (page, summary) => page.evaluate((text) => { probe.summary = text; probe.offline = false }, summary)
const joins = (page) => page.evaluate(() => probe.joins)
const retry = '重试打开设备'

try {
  const a = await prepare('甲')
  await a.evaluate(() => { probe.offline = true })
  await join(a)
  const reconnect = a.getByRole('button', { name: '重新连接' })
  await reconnect.waitFor()
  assert.equal(await a.getByText(retry).count(), 0)
  await restore(a)
  await reconnect.click()
  await playing(a, 1)
  assert.equal((await joins(a)).length, 1)
  console.log('PASS initial signaling failure and retry')

  await a.click('button[title^="静音"]')
  await a.click('button[title^="关闭摄像头"]')
  const [original] = await joins(a)
  await a.reload()
  await a.waitForFunction(() => probe.publications.length >= 2)
  assert.deepEqual(await joins(a), [{ ...original, resumed: true }])
  assert.deepEqual(await a.evaluate(() => probe.publications.map((t) => t.enabled)), [false, false])
  await a.click('button[title^="取消静音"]')
  await a.click('button[title^="开启摄像头"]')
  await playing(a, 1)
  console.log('PASS reload kept identity and both devices off before publication')

  const b = await prepare('乙')
  await b.evaluate(() => { probe.busy = true; document.querySelector('video').srcObject.getTracks().forEach((t) => t.stop()) })
  await b.click('button[title="关闭麦克风"]')
  await join(b)
  await b.getByText(/已仅发布音频/).waitFor()
  const camera = b.locator('button[title^="开启摄像头"]')
  await b.getByRole('button', { name: '重试打开摄像头' }).click()
  await b.waitForFunction(() => probe.cameraRetried)
  assert(await camera.isVisible())
  await b.evaluate(() => { probe.busy = false })
  await camera.click()
  await playing(a, 2)
  await playing(b, 2)
  assert.equal(await b.getByRole('alert').count(), 0)
  assert(await b.locator('button[title^="取消静音"]').isVisible())
  assert.equal(await b.evaluate(() => probe.publications.filter((t) => t.kind === 'audio').length), 1)
  console.log('PASS audio-only fallback, failed retry and live camera recovery without duplicating audio')

  await interrupt(b)
  await send(a, { type: 'record', action: 'start' })
  await a.locator('.meeting-recording-indicator').waitFor()
  await send(a, { type: 'whiteboard', op: { kind: 'stroke', stroke: {
    tool: 'pen', color: '#224466', width: 6, points: [[0.2, 0.2], [0.7, 0.7]],
  } } })
  await b.waitForTimeout(600)
  await restore(b, '恢复后的测试纪要')
  await b.locator('.meeting-recording-indicator').waitFor()
  const [first, resumed] = await joins(b)
  assert.deepEqual(resumed, { ...first, resumed: true })
  const more = b.getByTitle('更多', { exact: true })
  const activeSummary = b.locator('.meeting-more-menu button').filter({ hasText: /AI 总结.*进行中/ })
  const board = b.getByRole('button', { name: '打开白板' })
  await more.click()
  await activeSummary.click()
  await b.getByText('恢复后的测试纪要').waitFor()
  await b.getByTitle('关闭面板').click()
  await more.click()
  await board.click()
  await b.locator('canvas').first().waitFor()
  assert.equal(await b.getByText(/在这里画点什么/).count(), 0)
  await b.getByRole('button', { name: '关闭', exact: true }).click()
  console.log('PASS short reconnect restored recording, whiteboard and AI summary')

  // 身份尚未过期，但本地发布连接已损坏，同样要走完整的媒体重建。
  await b.evaluate(() => { probe.publisher.close(); probe.socket.close() })
  await b.waitForFunction(() => probe.joins.length >= 3)
  assert.deepEqual((await joins(b)).at(-1), resumed)
  await playing(b, 2)
  await playing(a, 2)
  assert(await b.locator('.meeting-recording-indicator').isVisible())
  console.log('PASS media rebuild within grace period kept identity and two-way video')

  await interrupt(b)
  await send(a, { type: 'record', action: 'stop' })
  await a.locator('.meeting-recording-indicator').waitFor({ state: 'detached' })
  await send(a, { type: 'whiteboard', op: { kind: 'clear' } })
  await a.waitForFunction(() => document.querySelector('.meeting-participants')?.textContent.includes('1'))
  await restore(b)
  await b.waitForFunction(() => probe.joins.length >= 4)
  const latest = (await joins(b)).at(-1)
  assert(!latest.resumed && latest.id !== first.id && latest.count === 2)
  await playing(b, 2)
  await playing(a, 2)
  assert.equal(await b.locator('.meeting-recording-indicator').count(), 0)
  await more.click()
  assert.equal(await activeSummary.count(), 0)
  await board.click()
  await b.getByText(/在这里画点什么/).waitFor()
  console.log('PASS full reconnect restored two-way video and removed stale recording, whiteboard and AI state')
} finally {
  await browser.close()
}
