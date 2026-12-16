# 行为验证（探针）

> 这个项目的核心结论——"媒体真的通了""弹幕对方真的能看到""主持人真的能下载自己会议的录制"——
> 都不是靠读代码确认的，而是靠**在真实浏览器里跑一遍并断言用户看得见的结果**。
> 每个探针都是可重复执行的脚本，失败会以非零退出码返回。

## 为什么每项都要"断言行为"而不是"断言存在"

项目里踩过好几次"看起来通过"的坑：
- 断言了**发送方**看到弹幕，却没人验证**接收方** → 结果是"自己看得见、别人看不到"，功能等于没做；
- 用 `element.focus()` 测聚焦样式，但 `:focus-visible` 的语义**恰好排除**程序化聚焦 → 测的是假东西；
- 白板"撤销归属"用页脚的"最后一位绘制者"判断，而页脚取的是**最后一个操作**（撤销本身也是操作）→ 误判。

所以现在的原则是：**断言必须落在对方/用户真正看到的东西上**（DOM、可见控件、计数），
不依赖内部字段，也不依赖"我发出去就代表成功"。

## 运行方式

```bash
# 1) 后端（生产模式 + 鉴权 + 录制，另开一个终端）
APP_ENV=production AUTH_MODE=required JWT_SECRET=<≥16字符> \
ADMIN_USERNAME=admin ADMIN_PASSWORD='AdminPass123!' \
RECORD_ENABLED=true RECORD_DIR=/tmp/rec \
DATABASE_URL='postgres://easylive:test@127.0.0.1:5433/easylive?sslmode=disable' \
APP_PORT=8080 go run .

# 2) 前端（另开一个终端）
DSH_API_TARGET=http://localhost:8080 pnpm dev --port 5174

# 3) 跑探针（每个都可以单独跑）
PROBE_URL=https://localhost:5174 PROBE_API=http://localhost:8080 node scripts/dock-probe.mjs
```

测试账号：`alice/AlicePass123!`（主持人）、`bob/BobPass12345!`（成员）、`admin/AdminPass123!`（管理员）。
**必须用不同账号**：同一账号在两处登录会被单点登录规则踢掉。

## 多人宫格与移动端

使用 Node 22.18+ 或 24+ 运行 `pnpm test`，无需启动服务。布局单测覆盖 1 至 32 人和不同的舞台尺寸。

浏览器验证需独立的本地测试服务，后端设置 `AUTH_MODE=off` 和 `ROOM_MAX_PARTICIPANTS=16`。
两个 Chrome 页面实际收发音视频，另外 9 名访客通过 WebSocket 入会，只参与信令。
脚本使用模拟摄像头代替系统选屏，在桌面和手机尺寸下检查视频重叠、底栏可见性和翻页前后的音频进度。

```bash
PROBE_URL=https://localhost:5173 node scripts/grid-probe.mjs
# Chrome 触屏模式，使用 CDP 模拟安全区并实际点击离会
PROBE_URL=https://localhost:5173 node scripts/mobile-toolbar-probe.mjs
```

## 设备恢复与断线重连

用独立的本地测试服务运行 `scripts/recovery-probe.mjs`。后端设置 `AUTH_MODE=off`、
`RECORD_ENABLED=true`、`RESUME_GRACE=5s`，将 `RECORD_DIR` 指向临时目录。
脚本使用 Chrome 模拟摄像头和麦克风，实际启停测试会议的录制。AI 纪要通过入会消息注入，
无需模型或 API Key。

```bash
PROBE_URL=https://localhost:5173 node scripts/recovery-probe.mjs
```

## 核心探针

| 探针 | 验证什么 | 条数 |
|---|---|---|
| `ui-probe.mjs` | 会前设备开关、首次发布和权限重试时的轨道状态、双人画面、入会超过 25 秒后刷新恢复同一身份 | 19 |
| `mobile-toolbar-probe.mjs` | 底栏按钮处于屏幕安全区、触摸位置未被遮挡、「更多」开合及横竖屏离会 | 5 种尺寸 |
| `grid-probe.mjs` | 11 人翻页与音视频、手机横竖屏与底栏、聊天侧栏与屏幕共享、末页成员离会 | 4 组 |
| `recovery-probe.mjs` | 首次信令失败重试、会中开关刷新、纯音频补视频、短断线状态同步、宽限期内重建媒体、超时重连双向画面 | 6 组 |
| `dock-probe.mjs` | 左下角表情/互动按钮组；弹幕格式`我：内容`；**接收方**也看到弹幕与互动动效；花朵横向随机；弹幕同时进聊天 | 14 |
| `wb-new-probe.mjs` | 白板：撤销**只删自己的笔画**（连按两次第二次被拒）；缩放 100→125→80→重置；缩放是本地视图（对方仍 100%）；刷新后自动回会；迟到者从入会快照恢复；清空对所有人一致 | 14 |
| `rec-auth-probe.mjs` | 录制授权按**房间归属**：主持人能看能下自己会议的录制；普通成员看不到（403）；管理员全部可见；未登录 401 | 9 |
| `avatar-probe.mjs` | 会议内头像：开摄像头显示画面；关摄像头瓦片回落头像图片；**对方**也看到我的头像 | 5 |
| `layout-probe.mjs` | 底部一行三块（左中右）、同高 48px、不压视频、表情面板向上弹出 | 7 |
| `ui-account-probe.mjs` | 登录/注册/账号弹窗：焦点锁、Tab 不跑出、Escape、焦点归还、改资料、头像上传/移除、退出、窄屏不溢出 | 42 |
| `rec-probe.mjs` | 录制启停、文件落盘、清单 | 17 |
| `screen-audio-probe.mjs` | 屏幕共享系统音频 + 文字优先 | 13 |
| `polish-probe.mjs` | 动效/多窗口 | 8 |
| `metrics-page-probe.mjs` | 报表页（需要数据库里有采样） | 8 |

> 上表列出核心探针。
> 其余覆盖 AI 消息、虚拟背景、协商编码、令牌错误提示、白板笔画不丢、消息洪水防护等，
> 完整清单见 [../README.md](../README.md) 的「浏览器回归探针」一节。

## 后端测试

```bash
go test ./...        # 11 个包，含 signaling 的 e2e（会起真实 Pion 客户端）
```

其中 `signaling/e2e_datachannel_test.go` 断言数据通道的双向中继——**这条测试曾经证明过我的判断是错的**
（我以为反向通道不可用，改了 `SendData`，测试立刻变红）。保留它是为了让下一个人不要再"修"一遍。
