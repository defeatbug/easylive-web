/** AUTH_MODE=off，房间上限至少 11 人。两个浏览器实际收发媒体，其余成员只接信令。 */
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const url = process.env.PROBE_URL ?? 'https://localhost:5173'
const room = 'grid-' + Date.now()
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
})
const desktop = { width: 1280, height: 800 }
const ctx = await browser.newContext({ viewport: desktop, ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] })
ctx.setDefaultTimeout(12000)
async function join(name) {
  const page = await ctx.newPage()
  await page.goto(url)
  const inputs = page.locator('form input[type="text"], form input:not([type])')
  await inputs.first().fill(room)
  await inputs.nth(1).fill(name)
  await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
  await page.click('form button[type=submit]')
  await page.waitForFunction(() => document.querySelector('.meeting-stage video')?.videoWidth > 0)
  return page
}

try {
  const page = await join('本地')
  const stage = page.locator('.meeting-stage')
  const tiles = stage.locator('.tm-anim-tile')
  const next = page.getByRole('button', { name: '下一页', exact: true })
  const prev = page.getByRole('button', { name: '上一页', exact: true })
  async function checkGrid(count) {
    await page.waitForFunction(n => document.querySelectorAll('.meeting-stage .tm-anim-tile').length === n, count)
    await stage.evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      await Promise.all(el.getAnimations({ subtree: true }).filter(a => a.animationName === 'tm-tile-in').map(a => a.finished))
    })
    const bounds = await stage.evaluate(el => {
      const bar = document.querySelector('.meeting-toolbar-inner').getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      const boxes = [...el.querySelectorAll('.tm-anim-tile, nav')].map(item => item.getBoundingClientRect())
      return {
        overflow: el.scrollHeight - el.clientHeight,
        fits: boxes.every(r => r.width > 0 && r.height > 0 && r.top >= rect.top && r.bottom <= bar.top &&
          r.left >= rect.left && r.right <= rect.right),
        overlap: boxes.some((a, i) => boxes.slice(i + 1).some(b =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)),
      }
    })
    assert.deepEqual(bounds, { overflow: 0, fits: true, overlap: false })
    await page.getByTitle('离开会议').click({ trial: true })
    assert.ok(await page.locator('.meeting-toolbar').evaluate(toolbar => {
      const r = toolbar.getBoundingClientRect()
      return [...toolbar.querySelectorAll('button')].every(el => {
        const b = el.getBoundingClientRect()
        return b.width === 0 || (b.left >= r.left && b.right <= r.right && b.bottom <= innerHeight)
      })
    }), '会中按钮应完整可见')
  }
  const more = page.getByTitle('更多', { exact: true })
  await more.click()
  await page.getByRole('button', { name: '宫格视图' }).click()
  await checkGrid(1)
  assert.equal(await next.count(), 0)
  await page.evaluate(async roomId => {
    window.guests = []
    for (let i = 1; i <= 9; i++) {
      const socket = new WebSocket('/ws')
      guests.push(socket)
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('等待成员入会超时')), 5000)
        socket.onopen = () => socket.send(JSON.stringify({ type: 'join', id: crypto.randomUUID(), roomId, displayName: '访客' + i }))
        socket.onmessage = e => {
          const msg = JSON.parse(e.data)
          if (msg.type === 'error') reject(new Error(msg.message))
          if (msg.type === 'joined') { clearTimeout(timer); resolve() }
        }
      })
    }
  }, room)
  await join('远端')
  await page.waitForFunction(() => document.querySelector('audio')?.currentTime > 0)
  await checkGrid(9)
  assert.ok(await prev.isDisabled())
  const labels = await tiles.allTextContents()
  const audio = await page.locator('audio').elementHandle()
  const time = await audio.evaluate(el => el.currentTime)
  await next.click()
  await checkGrid(2)
  assert.ok(await next.isDisabled())
  assert.equal(new Set([...labels, ...await tiles.allTextContents()]).size, 11)
  await page.waitForFunction(() => document.querySelector('.meeting-stage video')?.videoWidth > 0)
  await page.waitForFunction(([el, t]) => el.isConnected && !el.paused && el.currentTime > t + 0.3, [audio, time])
  // 来回翻页后，旧视频应解除绑定，远端音频元素则继续复用。
  const oldVideo = await stage.locator('video').elementHandle()
  for (let i = 0; i < 3; i++) {
    await prev.click()
    await next.click()
  }
  assert.ok(await oldVideo.evaluate(el => !el.isConnected && el.srcObject === null))
  await page.waitForFunction(() => document.querySelector('.meeting-stage video')?.videoWidth > 0)
  assert.ok(await audio.evaluate(el => el.isConnected && !el.paused))
  console.log('PASS desktop paging, remote video and uninterrupted audio')

  await more.click()
  await page.getByRole('button', { name: '发言人视图' }).click()
  const rail = page.locator('.speaker-rail')
  assert.equal(await rail.locator('button').count(), 10)
  assert.ok(await rail.evaluate(el => el.scrollHeight > el.clientHeight))
  await rail.locator('button').last().click()
  await page.getByRole('button', { name: '跟随发言人' }).click()
  await more.click()
  await page.getByRole('button', { name: '宫格视图' }).click()
  await checkGrid(2)
  console.log('PASS scrollable speaker rail, pin and restore grid position')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.phone-speaker .camera-pip video').waitFor()
  await more.click()
  await page.getByRole('button', { name: '宫格视图' }).click()
  await page.getByText('第 4 / 4 页', { exact: true }).waitFor()
  await checkGrid(2)
  await prev.click()
  await checkGrid(3)
  await next.click()
  await more.click()
  assert.equal(await page.locator('.phone-devices select').count(), 2)
  const picker = await page.locator('.meeting-toolbar .tm-menu').boundingBox()
  assert.ok(picker.x >= 0 && picker.x + picker.width <= 390)
  await page.keyboard.press('Escape')
  await more.click()
  await page.getByText('表情与弹幕').click()
  await page.locator('.reaction-dock-panel .reaction-action').click()
  await page.getByTitle('更多', { exact: true }).click()
  await page.getByRole('button', { name: '展开访客栏' }).click()
  await page.locator('.meeting-sidebar-list button[title="远端"]').click()
  await page.locator('.meeting-sidebar-stage video').waitFor()
  await page.getByTitle('更多', { exact: true }).click()
  await page.getByRole('button', { name: '收起访客栏', exact: true }).click()
  await page.getByText('第 4 / 4 页', { exact: true }).waitFor()
  await page.setViewportSize({ width: 320, height: 568 })
  await checkGrid(2)
  await page.setViewportSize({ width: 844, height: 390 })
  await checkGrid(2)
  console.log('PASS mobile paging, controls, sidebar, portrait and landscape')

  await page.setViewportSize({ width: 1024, height: 768 })
  await page.getByTitle('聊天', { exact: true }).click()
  await checkGrid(5)
  assert.ok((await tiles.allTextContents()).includes('远端'))
  await page.getByTitle('关闭面板').click()
  await checkGrid(2)
  await page.setViewportSize(desktop)
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({ video: true })
  })
  const share = page.getByTitle('共享屏幕（s）')
  await share.click()
  await stage.getByText('屏幕共享', { exact: true }).waitFor()
  assert.equal(await next.count(), 0)
  await share.click()
  await checkGrid(2)
  assert.ok(await next.isDisabled())
  console.log('PASS chat resize, screen share priority and return to selected page')

  await page.evaluate(() => guests.pop().send(JSON.stringify({ type: 'leave' })))
  await checkGrid(1)
  assert.deepEqual(await tiles.allTextContents(), ['远端'])
  await page.evaluate(() => guests.pop().send(JSON.stringify({ type: 'leave' })))
  await checkGrid(9)
  assert.equal(await next.count(), 0)
  assert.ok((await tiles.allTextContents()).includes('远端'))
  console.log('PASS departure of anchor and removal of empty last page')
} finally {
  await browser.close()
}
