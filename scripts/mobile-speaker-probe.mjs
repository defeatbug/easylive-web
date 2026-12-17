/** 本地 AUTH_MODE=off。三页真实媒体，注入确定的发言人消息，避免假麦克风互相抢镜。 */
import assert from 'node:assert/strict'
import { createSpeakerProbe } from './speaker-fixture.mjs'

const portrait = { width: 390, height: 844 }
const { browser, errors, join, speak } = await createSpeakerProbe(portrait, true)

try {
  const page = await join('我方')
  const first = await join('陈颖')
  const second = await join('王辰')
  await page.bringToFront()
  const main = page.locator('.phone-speaker .video-identity')
  const pip = page.locator('.camera-pip')
  const leave = page.getByRole('button', { name: '离开会议' })
  await main.getByText('陈颖').waitFor()
  await page.waitForFunction(() => document.querySelector('.camera-pip video')?.videoWidth > 0)
  assert.equal(await page.locator('.meeting-toolbar button:visible').count(), 6) // 五键和工具拉手
  await speak(page, second)
  await page.waitForTimeout(150)
  await speak(page, null)
  await page.waitForTimeout(700)
  assert.equal(await main.textContent(), '陈颖')
  await speak(page, second)
  await main.getByText('王辰').waitFor()
  await speak(page, null)
  await page.waitForTimeout(750)
  assert.equal(await main.textContent(), '王辰')
  console.log('PASS stable speaker switch, brief sound and silence')

  const rect = await pip.boundingBox()
  await page.mouse.move(rect.x + 15, rect.y + 15)
  await page.mouse.down()
  await page.mouse.move(22, rect.y + 15, { steps: 5 })
  await page.mouse.up()
  assert.ok((await pip.boundingBox()).x < 20)
  await page.setViewportSize({ width: 844, height: 390 })
  await page.waitForFunction(() => {
    const box = document.querySelector('.camera-pip').getBoundingClientRect()
    return box.left >= 0 && box.right <= innerWidth && box.bottom <= document.querySelector('.meeting-toolbar').getBoundingClientRect().top
  })
  await leave.tap({ trial: true })
  await page.setViewportSize(portrait)
  await page.locator('button[title^="关闭摄像头"]').tap()
  await pip.waitFor({ state: 'detached' })
  await page.locator('button[title^="开启摄像头"]').tap()
  await pip.waitFor()
  await page.locator('button[title^="静音"]').tap()
  await page.locator('button[title^="取消静音"]').tap()
  console.log('PASS drag, rotate, camera and microphone')

  const more = page.getByTitle('更多', { exact: true })
  for (const label of ['聊天', '成员']) {
    await more.tap()
    await page.getByRole('button', { name: label, exact: true }).tap()
    await page.getByTitle('关闭面板').tap()
  }
  await page.locator('.phone-network').tap()
  await page.getByText('接收线路', { exact: true }).waitFor()
  await page.getByTitle('关闭面板').tap()
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({ video: true })
  })
  const share = page.getByTitle('共享屏幕（s）')
  await share.tap()
  await page.getByText('屏幕共享', { exact: true }).waitFor()
  assert.equal(await page.locator('.meeting-stage .tm-anim-tile video').evaluate(v => getComputedStyle(v).objectFit), 'contain')
  await share.tap()
  await main.getByText('王辰').waitFor()
  await second.getByRole('button', { name: '离开会议' }).tap()
  await main.getByText('陈颖').waitFor()
  await first.getByRole('button', { name: '离开会议' }).tap()
  await pip.waitFor({ state: 'detached' })
  await leave.tap()
  await page.locator('.prejoin-shell').waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS panels, uncropped screen sharing, departure and leave')
} finally {
  await browser.close()
}
