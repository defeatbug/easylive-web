/**
 * 更多菜单中的弹幕/互动 + 跨端送达 的端到端验证。
 *
 * 关键断言在**接收方**（B）的 DOM 上：发送方自己看到不算数，
 * 之前那版就是只断言了发送方，才让"对方收不到"漏了过去。
 */
import { chromium } from 'playwright-core'
const URL = process.env.PROBE_URL ?? 'https://localhost:5175'
const results = []
const check = (n, ok, extra = '') => { results.push([ok, n]); console.log(`  ${ok ? '✅' : '❌'} ${n}${extra ? ' — ' + extra : ''}`) }
const launch = () => chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--ignore-certificate-errors','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required'] })
const bA = await launch(), bB = await launch()
const open = async (b, user, pass, url = URL) => {
  const p = await (await b.newContext({ ignoreHTTPSErrors: true, permissions: ['camera','microphone'], viewport: { width: 1180, height: 800 } })).newPage()
  await p.goto(url, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(3000)
  const login = p.locator('input[autocomplete="username"]')
  if (await login.count()) {
    await login.fill(user)
    await p.locator('input[type="password"]').fill(pass)
    await p.locator('form button[type=submit]').first().click()
    await p.getByText('创建会议', { exact: true }).first().waitFor()
  } else {
    const inputs = p.locator('form input[type="text"], form input:not([type])')
    await inputs.first().fill(room)
    await inputs.nth(1).fill(user)
  }
  return p
}
const room = 'dock-' + Date.now()
const A = await open(bA, 'alice', 'AlicePass123!')
const create = A.locator('button', { hasText: '创建会议' }).first()
if (await create.count()) await create.click()
else await A.locator('form button[type=submit]').click()
await A.locator('.speaker-stage').waitFor()
const code = await A.locator('.meeting-room-name').textContent()
const B = await open(bB, 'bob', 'BobPass12345!', `${URL}?room=${encodeURIComponent(code)}`)
await B.locator('form button[type=submit]').first().click()
await B.locator('.speaker-rail').waitFor()
check('两人在同一会议', await B.locator('.meeting-room-name').textContent() === code)

// ① 在更多菜单打开表情面板
async function reactions() {
  await A.getByTitle('更多', { exact: true }).click()
  await A.getByText('表情与弹幕', { exact: true }).click()
}
async function sendAction() {
  await reactions()
  await A.locator('.reaction-dock-panel .reaction-action').click()
}
await reactions()
check('表情面板可见', await A.locator('.reaction-dock-panel').isVisible())
check('弹幕与互动都能使用', await A.locator('.reaction-action').isEnabled() && await A.locator('.reaction-dock-input').isEnabled())
await A.getByTitle('离开会议').click({ trial: true })
check('打开表情面板后仍可离会', await A.getByTitle('离开会议').isVisible())

// ② 点表情 → 填进输入框（不直接发送）；输入框无 placeholder
check('点表情后输入框没有 placeholder', (await A.locator('.reaction-dock-input').getAttribute('placeholder')) === null)
await A.locator('.reaction-dock-emoji').first().click(); await A.waitForTimeout(300)
const draft = await A.locator('.reaction-dock-input').inputValue()
check('选中表情会填进输入框（而不是直接发出）', draft.length > 0, `输入框=${draft}`)
check('此时还没有任何弹幕/动效产生', (await A.locator('.action-pop').count()) === 0)

// 发一条弹幕
await A.locator('.reaction-dock-input').fill(draft + '大家好')
await A.locator('.reaction-dock-send').click(); await A.waitForTimeout(1200)
const aFlash = await A.locator('.danmaku-item').allInnerTexts()
check('发送方看到弹幕，格式为「我：内容」', aFlash.some((t) => /^我：/.test(t.trim())), aFlash.join(' | ').slice(0, 80))
await B.waitForTimeout(1500)
const bFlash = await B.locator('.danmaku-item').allInnerTexts()
check('【关键】接收方也看到同一条弹幕', bFlash.some((t) => t.includes('大家好')), bFlash.join(' | ').slice(0, 90))
check('接收方看到的是发送者名字而不是"我"', bFlash.every((t) => !t.trim().startsWith('我：')), bFlash.join(' | ').slice(0, 60))

// ③ 互动：随机位置 + 双方可见
await sendAction(); await A.waitForTimeout(700)
const aPos = await A.locator('.action-pop').evaluateAll((els) => els.map((e) => e.style.left))
check('发送方出现互动动效', aPos.length > 0, aPos.join(','))
await B.waitForTimeout(1500)
const bPos = await B.locator('.action-pop').evaluateAll((els) => els.map((e) => e.style.left))
check('【关键】接收方也看到互动动效', bPos.length > 0, bPos.join(','))
// 连发几次，位置应当出现差异（随机）
for (let i = 0; i < 4; i++) { await sendAction(); await A.waitForTimeout(250) }
const many = await A.locator('.action-pop').evaluateAll((els) => els.map((e) => e.style.left))
check('多朵花的横向位置是随机的', new Set(many).size > 1, `${new Set(many).size} 种位置 / ${many.length} 朵`)

// ④ 带文字的弹幕应当**同时出现在聊天里**（聊天是历史，弹幕是瞬时）
await A.locator('button', { hasText: '聊天' }).first().click()
await A.waitForTimeout(1200)
const chatText = await A.evaluate(() => document.body.innerText)
check('弹幕内容同时出现在聊天面板里', chatText.includes('大家好'), chatText.replace(/\s+/g, ' ').slice(-90))
await A.locator('button', { hasText: '聊天' }).first().click() // 关掉聊天面板

await A.screenshot({ path: '/tmp/uishot/31-dock.png' })
await bA.close(); await bB.close()
const pass = results.filter(([ok]) => ok).length
console.log(`\n=== 弹幕/互动/跨端：${pass}/${results.length} 通过 ===`)
process.exit(pass === results.length ? 0 : 1)
