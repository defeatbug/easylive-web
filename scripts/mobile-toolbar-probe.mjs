/** 本地 AUTH_MODE=off。使用 Chrome 触屏模式，模拟竖屏手势条与横屏两侧的屏幕缺口。 */
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const url = process.env.PROBE_URL ?? 'https://localhost:5173'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
})
const portrait = { width: 390, height: 844, top: 47, bottom: 34 }
const landscape = { width: 844, height: 390, left: 47, right: 47, bottom: 21 }

try {
  const ctx = await browser.newContext({
    isMobile: true, hasTouch: true, deviceScaleFactor: 2, ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 }, permissions: ['camera', 'microphone'],
  })
  ctx.setDefaultTimeout(10000)
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await page.goto(url)
  async function join() {
    const inputs = page.locator('form input[type="text"], form input:not([type])')
    await inputs.first().fill('mobile-' + Date.now())
    await inputs.nth(1).fill('手机参会者')
    await page.locator('form button[type=submit]').tap()
    await page.getByText('已连接', { exact: true }).waitFor()
  }

  async function check({ width, height, left = 0, right = 0, top = 0, bottom = 0 }) {
    await page.setViewportSize({ width, height })
    const insets = { left, right, top, bottom }
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
    // 在触摸之前检查，避免浏览器自动滚动把原本在屏幕外的按钮带进视口。
    const issues = await page.locator('.meeting-toolbar').evaluate(async (bar, safe) => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const errors = []
      for (const button of bar.querySelectorAll('button')) {
        const r = button.getBoundingClientRect()
        if (!r.width || !r.height) continue
        const center = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        if (r.left < safe.left || r.right > visualViewport.width - safe.right ||
            r.top < safe.top || r.bottom > visualViewport.height - safe.bottom || !button.contains(center)) {
          errors.push(button.title)
        }
      }
      return errors
    }, insets)
    assert.deepEqual(issues, [], `${width}×${height} 有控件超出安全区或被遮挡`)
    const leave = page.getByRole('button', { name: '离开会议', exact: true })
    const rect = await leave.boundingBox()
    assert.ok(rect && rect.width >= 44 && rect.height >= 44)
    const more = page.getByTitle('更多', { exact: true })
    await more.tap()
    await page.getByRole('button', { name: '邀请他人入会' }).waitFor()
    await more.tap()
    await page.locator('.meeting-more-menu').waitFor({ state: 'hidden' })
    console.log(`PASS ${width}×${height} toolbar and More menu`)
  }

  async function leave() {
    await page.getByRole('button', { name: '离开会议', exact: true }).tap()
    await page.locator('.prejoin-shell').waitFor()
    assert.equal(await page.locator('.meeting-toolbar').count(), 0)
    console.log('PASS tap Leave and return to prejoin')
  }

  await join()
  await check({ width: 320, height: 568 })
  await check({ width: 375, height: 667 })
  await check(portrait)
  await check(landscape)
  await check({ width: 852, height: 393, left: 59, right: 59, bottom: 21 })
  await leave()
  await join()
  await check(portrait)
  await leave()
} finally {
  await browser.close()
}
