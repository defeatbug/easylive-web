/**
 * 本地双人媒体测试，使用演示环境和真实的 /token、/ice、/ws。
 * PROBE_ROUTE=udp（默认）|tcp|relay-udp|relay-tcp。relay 模式需对应的本地 TURN。
 * 先持续验证音视频，再单独注入一条连接的故障，保留原信令连接直至客户端自愈。
 */
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const url = process.env.PROBE_URL ?? 'https://localhost:5173'
const route = process.env.PROBE_ROUTE ?? 'udp'
const room = 'media-' + Date.now()
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
})
const context = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] })
context.setDefaultTimeout(20000)

async function enter(name) {
  const page = await context.newPage()
  page.on('pageerror', e => console.error(e.message))
  await page.addInitScript(mode => {
    const probe = window.probe = { pcs: [], joins: [], ice: 0, tokens: 0 }
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        super(mode.startsWith('relay') ? { ...config, iceTransportPolicy: 'relay' } : config)
        probe.pcs.push(this)
      }
    }
    // 只交换 ICE-TCP 候选，同时过滤 SDP 和 trickle，避免 UDP 仍能通过对端反射连通。
    const tcpOnly = msg => {
      if (/ udp /i.test(msg.candidate?.candidate)) return null
      if (msg.sdp) msg.sdp = msg.sdp.split('\r\n').filter(line => !/^a=candidate:.* udp /i.test(line)).join('\r\n')
      return JSON.stringify(msg)
    }
    window.WebSocket = class extends WebSocket {
      send(data) {
        if (mode !== 'tcp' || this !== probe.socket) return super.send(data)
        const filtered = tcpOnly(JSON.parse(data))
        if (filtered) super.send(filtered)
      }

      constructor(address, ...args) {
        super(address, ...args)
        if (new URL(address, location.href).pathname !== '/ws') return
        probe.socket = this
        this.addEventListener('message', event => {
          const msg = JSON.parse(event.data)
          if (mode === 'tcp') {
            const data = tcpOnly(msg)
            if (!data) return event.stopImmediatePropagation()
            Object.defineProperty(event, 'data', { value: data })
          }
          if (msg.type === 'joined') probe.joins.push({ id: msg.participantId, resumed: msg.resumed, count: msg.room.participants.length })
        })
      }
    }
    const request = window.fetch
    window.fetch = async (...args) => {
      const res = await request(...args)
      if (args[0] === '/ice' && res.ok) probe.ice++
      if (args[0] === '/token' && res.ok) probe.tokens++
      return res
    }
    probe.stats = async () => Promise.all(probe.pcs.slice(-2).map(async pc => {
      const stats = await pc.getStats()
      const list = [...stats.values()]
      const pair = stats.get(list.find(s => s.type === 'transport' && s.selectedCandidatePairId)?.selectedCandidatePairId)
      const local = stats.get(pair?.localCandidateId)
      const remote = stats.get(pair?.remoteCandidateId)
      const video = list.filter(s => s.type === 'inbound-rtp' && s.kind === 'video').sort((a, b) => b.lastPacketReceivedTimestamp - a.lastPacketReceivedTimestamp)[0]
      const audio = list.find(s => s.type === 'inbound-rtp' && s.kind === 'audio')
      return {
        state: pc.connectionState, protocol: local?.protocol, relay: local?.relayProtocol, local: local?.candidateType, remote: remote?.candidateType,
        width: video?.frameWidth, height: video?.frameHeight, frames: video?.framesDecoded, audio: audio?.bytesReceived,
        dropped: video?.framesDropped, freezes: video?.freezeCount, lost: video?.packetsLost,
      }
    }))
  }, route)
  await page.goto(url)
  const inputs = page.locator('form input[type="text"], form input:not([type])')
  await inputs.first().fill(room)
  await inputs.nth(1).fill(name)
  await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
  await page.click('form button[type=submit]')
  await page.waitForFunction(() => probe.joins.length > 0)
  return page
}

async function live(page) {
  let stats
  for (let i = 0; i < 100; i++) {
    stats = await page.evaluate(() => probe.stats())
    const [up, down] = stats
    if (up?.state === 'connected' && down?.state === 'connected' && down.frames > 5 && down.audio > 0) break
    await page.waitForTimeout(200)
  }
  assert(stats[1]?.frames > 5 && stats[1]?.audio > 0, JSON.stringify(stats))
  for (const leg of stats) {
    if (route.startsWith('relay')) {
      assert.equal(leg.local, 'relay')
      assert.equal(leg.relay, route.slice(6))
    } else {
      assert.equal(leg.protocol, route)
      assert(![leg.local, leg.remote].includes('relay'))
    }
  }
  return stats
}

try {
  const a = await enter('测试甲')
  const b = await enter('测试乙')
  const pages = [a, b]
  const first = await Promise.all(pages.map(live))
  const start = performance.now()
  await a.waitForTimeout(5000)
  const seconds = (performance.now() - start) / 1000
  const current = await Promise.all(pages.map(live))
  current.forEach(([up, down], i) => {
    const prev = first[i][1]
    assert(down.audio > prev.audio && down.frames > prev.frames)
    console.log('PASS', route, i, JSON.stringify({ up, down, fps: +((down.frames - prev.frames) / seconds).toFixed(1) }))
  })
  await a.getByTitle('查看网络统计').click()
  const label = route.startsWith('relay') ? 'TURN 中继' : '直连'
  await a.getByText(label + ' · ' + route.split('-').at(-1).toUpperCase(), { exact: true }).nth(1).waitFor()
  for (const [index, target] of ['pub', 'sub'].entries()) {
    const started = performance.now()
    await a.evaluate(i => {
      if (probe.socket.readyState !== WebSocket.OPEN) throw new Error('signaling unavailable')
      const pc = probe.pcs.at(i - 2)
      Object.defineProperty(pc, 'connectionState', { value: 'failed', configurable: true })
      pc.dispatchEvent(new Event('connectionstatechange'))
    }, index)
    await a.waitForFunction(n => probe.joins.length === n && probe.pcs.length === n * 2, index + 2)
    await Promise.all(pages.map(live))
    for (const page of pages) {
      await page.waitForFunction(() => {
        const videos = [...document.querySelectorAll('video')].filter(v => v.videoWidth && !v.paused)
        probe.baseline ??= new WeakMap()
        return videos.length === 2 && videos.every(v => {
          const frames = v.getVideoPlaybackQuality().totalVideoFrames
          if (!probe.baseline.has(v)) probe.baseline.set(v, frames)
          return frames > probe.baseline.get(v) + 3
        })
      })
      await page.evaluate(() => { probe.baseline = undefined })
    }
    const state = await a.evaluate(() => ({ joins: probe.joins, ice: probe.ice, tokens: probe.tokens }))
    const last = state.joins.at(-1)
    assert(last.resumed && last.id === state.joins[0].id && last.count === 2)
    if (route.startsWith('relay')) assert(state.ice > 0)
    if (process.env.PROBE_RENEW === '1') assert(state.ice >= 2 && state.tokens >= 2)
    console.log('PASS', route, target, 'recovered', Math.round(performance.now() - started), 'ms', 'ICE requests', state.ice, 'tokens', state.tokens)
  }

  // 第三次连续失败不能无限重建，用户可从提示条手动恢复。
  await a.evaluate(() => {
    const pc = probe.pcs.at(-1)
    Object.defineProperty(pc, 'connectionState', { value: 'failed', configurable: true })
    pc.dispatchEvent(new Event('connectionstatechange'))
  })
  await a.getByRole('button', { name: '恢复音视频' }).click()
  await a.waitForFunction(() => probe.joins.length === 4 && probe.pcs.length === 8)
  await Promise.all(pages.map(live))
  console.log('PASS', route, 'automatic repair limit and manual recovery')
} finally {
  await browser.close()
}
