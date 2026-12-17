/** 桌面发言人视图。三人真实收发媒体，只合成发言人事件与共享源，需 AUTH_MODE=off。 */
import assert from 'node:assert/strict'
import { createSpeakerProbe } from './speaker-fixture.mjs'

const { browser, errors, join, speak } = await createSpeakerProbe({ width: 1487, height: 1058 })

async function checkControls(page, width, height) {
  await page.setViewportSize({ width, height })
  const bar = page.locator('.meeting-toolbar')
  const issues = await bar.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const r = el.getBoundingClientRect()
    const controls = [...el.querySelectorAll('.tm-picker-main, .tm-tool, .tm-leave')]
    const issues = controls.filter(button => {
      const b = button.getBoundingClientRect()
      return b.left < r.left || b.right > r.right || b.bottom > innerHeight ||
        !button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
    }).map(b => b.title)
    if (controls.length !== 7) issues.push('会控数量')
    for (const item of document.querySelectorAll('.speaker-rail button, .speaker-stage > .tm-anim-tile .video-identity')) {
      const b = item.getBoundingClientRect()
      if (b.right > r.left && b.left < r.right && b.bottom > r.top) issues.push('会控遮挡')
    }
    return issues
  })
  assert.deepEqual(issues, [], `${width}x${height} 会控检查`)
  await page.getByTitle('离开会议').click({ trial: true })
}

try {
  const page = await join('本地')
  const first = await join('陈颖')
  const second = await join('王辰')
  await page.bringToFront()
  const main = page.locator('.speaker-stage > .tm-anim-tile')
  const rail = page.locator('.speaker-rail')
  const follow = page.getByRole('button', { name: '跟随发言人' })
  await page.waitForFunction(() => [...document.querySelectorAll('video')].filter(v => v.videoWidth).length === 3)
  assert.equal(await rail.locator('button').count(), 2)
  await speak(page, second)
  await main.getByText('王辰').waitFor()
  await page.getByTitle('固定当前画面').click()
  await speak(page, first)
  await page.waitForTimeout(800)
  assert.equal(await main.locator('.video-identity').textContent(), '王辰')
  await follow.click()
  await main.getByText('陈颖').waitFor()
  await rail.getByTitle('固定 王辰 的画面').click()
  await main.getByText('王辰').waitFor()
  console.log('PASS desktop speaker tracking, pin from main or rail and return to speaker')

  for (const [width, height] of [[1487, 1058], [1280, 720], [1024, 768], [810, 540]]) {
    await checkControls(page, width, height)
    await page.getByTitle('聊天', { exact: true }).click()
    await page.locator('.meeting-sidepanel').waitFor()
    await checkControls(page, width, height)
    await page.getByTitle('查看参会成员').click()
    await page.locator('.meeting-sidepanel').getByText('陈颖', { exact: true }).waitFor()
    await page.getByTitle('查看参会成员').click()
  }
  await page.locator('.meeting-invite').click()
  await page.getByRole('heading', { name: '邀请他人入会' }).waitFor()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByTitle('选择设备').first().click()
  await page.locator('.device-picker-tool .tm-menu').waitFor()
  await page.getByTitle('更多', { exact: true }).click()
  assert.equal(await page.locator('.tm-menu').count(), 1)
  await page.getByText('表情与弹幕').click()
  await page.locator('.reaction-dock-emoji').first().click()
  assert.ok(await page.locator('.reaction-dock-input').inputValue())
  await page.keyboard.press('Escape')
  console.log('PASS dock, side panels, invite, devices and reactions at narrow desktop width')

  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({ video: true })
  })
  const share = page.getByTitle('共享屏幕（s）')
  await share.click()
  await page.getByText('屏幕共享', { exact: true }).waitFor()
  assert.equal(await page.locator('.meeting-stage .tm-anim-tile video').evaluate(v => getComputedStyle(v).objectFit), 'contain')
  await share.click()
  await main.getByText('王辰').waitFor()
  await second.getByTitle('离开会议').click()
  await main.getByText('陈颖').waitFor()
  assert.equal(await follow.count(), 0)
  await first.getByTitle('离开会议').click()
  await rail.waitFor({ state: 'detached' })
  await page.getByTitle('离开会议').click()
  await page.locator('.prejoin-shell').waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS share priority, restore pin, pinned guest departure and leave')
} finally {
  await browser.close()
}
