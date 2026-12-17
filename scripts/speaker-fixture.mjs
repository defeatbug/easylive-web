import { chromium } from 'playwright-core'

// 用真实信令和音视频，只让测试控制发言人顺序，避免模拟麦克风互相抢镜。
export async function createSpeakerProbe(viewport, mobile = false) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  })
  const room = 'speaker-' + Date.now()
  const ctx = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'],
  })
  ctx.setDefaultTimeout(12000)
  const errors = []
  async function join(name) {
    const page = await ctx.newPage()
    page.on('pageerror', err => errors.push(err.message))
    await page.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(url, ...args) {
          super(url, ...args)
          if (new URL(url, location.href).pathname !== '/ws') return
          window.signal = this
          this.addEventListener('message', event => {
            const msg = JSON.parse(event.data)
            if (msg.type === 'joined') window.selfId = msg.participantId
            if (msg.type === 'active_speakers' && event.isTrusted) event.stopImmediatePropagation()
          })
        }
      }
    })
    await page.goto(process.env.PROBE_URL ?? 'https://localhost:5173')
    const inputs = page.locator('form input[type="text"], form input:not([type])')
    await inputs.first().fill(room)
    await inputs.nth(1).fill(name)
    await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
    const submit = page.locator('form button[type=submit]')
    if (mobile) await submit.tap()
    else await submit.click()
    await page.waitForFunction(() => window.selfId && document.querySelector('.meeting-stage video')?.videoWidth > 0)
    return page
  }

  const speak = async (page, who) => page.evaluate(id => {
    const speakers = id ? [{ participantId: id, level: 0.9 }] : []
    signal.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'active_speakers', speakers }) }))
  }, who ? await who.evaluate(() => window.selfId) : null)
  return { browser, errors, join, speak }
}
