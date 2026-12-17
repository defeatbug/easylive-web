import { Signal, UserPlus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ControlBar } from '../components/ControlBar'
import { IconLock } from '../components/Icons'
import type { AccountUser } from '../lib/auth'
import { RecordingsPanel } from '../components/RecordingsPanel'
import { Whiteboard } from '../components/Whiteboard'
import { AudioSink } from '../components/AudioSink'
import { closeAllDetachedWindows } from '../lib/multiWindow'
import { ShareDialog } from '../components/ShareDialog'
import { SidePanel } from '../components/SidePanel'
import { MeetingGrid, type Tile, type GridAnchor } from '../components/MeetingGrid'
import { VideoTile } from '../components/VideoTile'
import { useMeetingLayout } from '../hooks/useMeetingLayout'
import { useRoom } from '../hooks/useRoom'
import { useDevices, type DeviceSelection } from '../lib/devices'
import { SpeakerStage } from '../components/SpeakerStage'
import { evaluateQuality } from '../lib/quality'
import { AI_AGENT_ID } from '../lib/protocol'

interface MeetingRoomProps {
  roomId: string
  displayName: string
  initialDevices: DeviceSelection
  initialMicOn: boolean
  initialCamOn: boolean
  /** 会前页交接过来的预览流（刷新后自动回会时为 null，会重新申请） */
  previewStream?: MediaStream | null
  /** 以主持人身份加入（申请 roomAdmin） */
  asAdmin?: boolean
  onLeave: () => void
  user: AccountUser | null
  onLogout: () => Promise<void>
}

/** 访客栏优先于默认布局，手机和桌面分别记住发言人视图和宫格位置。 */
type ViewMode = 'grid' | 'sidebar'
type PanelTab = 'chat' | 'people' | 'stats' | 'ai'

/**
 * 会议主界面。
 *
 * 布局规则（有意做得很确定，避免"点了按钮又被自动切回去"）：
 *   - 没有人共享屏幕 → 默认跟随发言人，桌面端可以固定画面
 *   - 有人共享屏幕   → 屏幕占据主舞台，摄像头缩成右下角可拖动的小窗
 *   - 左侧栏模式     → 访客卡片竖排在左侧，主舞台在右边（两种情况下都可用）
 */
export function MeetingRoom({
  roomId,
  displayName,
  initialDevices,
  initialMicOn,
  initialCamOn,
  previewStream,
  asAdmin,
  onLeave,
  user,
  // onLogout 仍保留在接口里（App.tsx 会传），但会议页不再用它：
  // 退出登录只在账号弹窗里提供，工具栏的「更多」不再重复一份。
}: MeetingRoomProps) {
  const { client, snapshot, error, canRetryConnect, retryMedia, retryConnect } = useRoom(true, roomId, displayName, {
    devices: initialDevices,
    micOn: initialMicOn,
    camOn: initialCamOn,
    previewStream,
    asAdmin,
  })
  const { mics, cams } = useDevices()

  const [panelOpen, setPanelOpen] = useState(false)
  const [tab, setTab] = useState<PanelTab>('chat')
  /** AI 总结启动中（防重复点击；失败会回落） */
  const [aiStarting, setAiStarting] = useState(false)
  const [view, setView] = useState<ViewMode>('grid')
  const [gridAnchor, setGridAnchor] = useState<GridAnchor>({ key: 'local', index: 0 })
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  /**
   * 页面级可见错误：用户主动操作（屏幕共享 / 切设备 / 录制）失败时的原因。
   * 这些入口都是 `void promise` 调用，不 catch 就只剩控制台里的 unhandled rejection，
   * 界面看起来"点了没反应"——这里统一接到已有的红条上，可手动关闭。
   */
  const [actionError, setActionError] = useState<string | null>(null)
  /** 复制会议号后的短暂反馈（1.5s 后自动消失，不弹窗打断） */
  const [copied, setCopied] = useState(false)
  /** 录制列表面板（仅主持人可打开） */
  const [recordingsOpen, setRecordingsOpen] = useState(false)
  /** 白板叠加层 */
  const [whiteboardOpen, setWhiteboardOpen] = useState(false)

  // 离开会中页时关掉所有"独立窗口"：否则会留下一堆播放着已结束流的空窗口
  useEffect(() => () => closeAllDetachedWindows(), [])
  const [micId, setMicId] = useState<string | undefined>(initialDevices.micId)
  const [camId, setCamId] = useState<string | undefined>(initialDevices.camId)

  /**
   * 执行一个会失败的用户操作，并把失败原因显示到红条上。
   *
   * 为什么需要：这些调用点原来都是 `void client.xxx()`，rejection 只进控制台，
   * 表现为"点共享屏幕没反应""切设备没生效"且没有任何提示。
   * 统一在这里接住，避免每个按钮各写一遍 catch（也避免漏掉键盘快捷键那条路径）。
   */
  const runAction = useCallback((label: string, task: Promise<unknown> | undefined) => {
    if (!task) return
    void task.catch((e: unknown) => {
      setActionError(`${label}：${e instanceof Error ? e.message : String(e)}`)
    })
  }, [])

  // 快捷键：m 静音 / v 摄像头 / s 屏幕共享
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return
      if (!client) return
      if (e.key === 'm') client.setMicEnabled(!snapshot.micEnabled)
      if (e.key === 'v') client.setCamEnabled(!snapshot.camEnabled)
      if (e.key === 's') {
        runAction(
          snapshot.screenStream ? '停止屏幕共享失败' : '开始屏幕共享失败',
          snapshot.screenStream ? client.stopScreenShare() : client.startScreenShare(),
        )
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [client, snapshot.micEnabled, snapshot.camEnabled, snapshot.screenStream, runAction])

  const tiles = useMemo<Tile[]>(() => {
    const out: Tile[] = []
    const selfId = snapshot.self?.id ?? 'self'
    // 服务端按 RFC 6464 音频电平判定的活跃说话人集合
    const speaking = new Set(snapshot.speakers.map((sp) => sp.participantId))

    // 本地卡片始终存在（设备没打开/摄像头关闭时渲染成头像占位）
    out.push({
      key: 'local',
      label: `${displayName}（我）`,
      avatarUrl: user?.avatarUrl,
      stream: snapshot.camEnabled ? snapshot.localStream : null,
      isLocal: true,
      screen: false,
      muted: !snapshot.micEnabled,
      owner: selfId,
      speaking: speaking.has(selfId),
      badge: snapshot.hands.includes(selfId) ? '✋ 举手' : undefined,
    })
    if (snapshot.screenStream) {
      out.push({
        key: 'local-screen',
        label: `${displayName} 的屏幕`,
        stream: snapshot.screenStream,
        isLocal: true,
        screen: true,
        muted: false,
        owner: selfId,
      })
    }

    // 重连时服务端快照来自无序集合。保持同一参会者在重连前后的位置。
    const peers = [...snapshot.participants].sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))
    for (const p of peers) {
      if (p.id === snapshot.self?.id) continue
      const tracks = snapshot.tracks.filter((t) => t.publisherId === p.id)
      const cam = tracks.find((t) => t.kind === 'video' && t.source !== 'screen')
      const audio = tracks.find((t) => t.kind === 'audio')

      // 角标优先级：举手（需要回应）> 重连中（画面会卡住，但状态自己会恢复）
      const raised = snapshot.hands.includes(p.id)
      const reconnecting = raised ? '✋ 举手' : p.state === 'reconnecting' ? '重连中' : undefined

      out.push({
        key: `cam-${p.id}`,
        label: p.name,
        avatarUrl: p.avatarUrl,
        // AI 助手用 🤖 做头像（它没有视频画面，瓦片平时就是头像态）
        avatarEmoji: p.id === AI_AGENT_ID ? '🤖' : undefined,
        // 摄像头被对方关掉时给 null，让瓦片显示头像而不是黑屏
        stream: cam && !cam.muted ? (snapshot.remoteStreams[cam.id] ?? null) : null,
        isLocal: false,
        screen: false,
        muted: !!audio?.muted,
        owner: p.id,
        badge: reconnecting,
        speaking: speaking.has(p.id),
      })

      // 防御：同一个发布者只保留**最后一条**屏幕轨。
      // 正常情况下不该出现多条（服务端轨道下线 + 客户端 unpublish 已经闭环），
      // 但万一有陈旧轨道，也不该让界面上冒出两张屏幕卡片。
      const screens = tracks.filter((t) => t.kind === 'video' && t.source === 'screen')
      const latest = screens[screens.length - 1]
      if (latest) {
        out.push({
          key: `screen-${latest.id}`,
          label: `${p.name} 的屏幕`,
          stream: snapshot.remoteStreams[latest.id] ?? null,
          isLocal: false,
          screen: true,
          muted: false,
          owner: p.id,
          badge: reconnecting,
          speaking: speaking.has(p.id),
        })
      }
    }
    return out
  }, [snapshot, displayName, user?.avatarUrl])

  const screenTiles = tiles.filter((t) => t.screen)
  const hasScreen = screenTiles.length > 0
  const { mobile, speaker, pinned, setPinnedKey, gallery, setGallery } = useMeetingLayout(tiles, snapshot.speakers)
  const spotlight = !gallery && view === 'grid' && !hasScreen ? speaker : undefined

  // 三类瞬时消息分开渲染（都来自同一条 reaction 消息）：
  //   flashes = 带文字的弹幕；actions = 互动动效；plainReactions = 角落里的表情浮层
  const flashes = snapshot.reactions.filter((r) => r.text)
  const actions = snapshot.reactions.filter((r) => !r.text && r.kind === 'action')
  const plainReactions = snapshot.reactions.filter((r) => !r.text && r.kind !== 'action')

  // 访客栏里选过摄像头，切回宫格时仍应展示共享屏幕。
  const selected = tiles.find((t) => t.key === activeKey)
  const activeTile = view === 'sidebar'
    ? selected ?? screenTiles[0] ?? tiles[0]
    : selected?.screen ? selected : screenTiles[0]
  const quality = evaluateQuality(snapshot.connection === 'connected' ? snapshot.stats : null)
  const showStats = () => { setTab('stats'); setPanelOpen(true) }
  const copyRoom = async () => {
    try {
      await navigator.clipboard.writeText(roomId)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setShareOpen(true)
    }
  }

  return (
    <div className={`meeting-room theme-meeting flex h-full flex-col bg-[var(--bg)] ${mobile ? 'meeting-phone' : 'meeting-desktop'}${spotlight ? ' meeting-focus' : ''}`}>
      <header className="meeting-topbar relative z-20 flex shrink-0 items-center gap-3 border-b border-[var(--line)] bg-[var(--surface)] px-5">
        {mobile ? (
          <div className="phone-heading">
            <button type="button" onClick={copyRoom} title="复制会议号" className="truncate">
              {copied ? '会议号已复制' : roomId}
            </button>
            <button type="button" onClick={showStats} className="phone-network" title={`查看网络统计 · ${quality.label}`}>
              <Signal size={17} strokeWidth={3} className={quality.text} />
              <span className={snapshot.connection === 'connected' ? 'sr-only' : ''}>
                <ConnectionPill connection={snapshot.connection} />
              </span>
              {snapshot.connection === 'connected' && location.protocol === 'https:' && (
                <span className="phone-lock" aria-label="信令使用安全连接"><IconLock size={15} /></span>
              )}
            </button>
          </div>
        ) : (
          <>
            <span className="meeting-brand" aria-label="Easylive">e<span>.</span></span>
            <span className="meeting-topbar-divider" />
            <button type="button" className="meeting-room-name" onClick={copyRoom} title="复制会议号">
              {copied ? '会议号已复制' : roomId}
            </button>
            <button type="button" className="meeting-quality" onClick={showStats} title="查看网络统计"
              aria-label={`查看网络统计 · ${quality.label}`}>
              <Signal size={28} strokeWidth={3} className={quality.text} />
              <span className={snapshot.connection === 'connected' ? 'sr-only' : ''}>
                <ConnectionPill connection={snapshot.connection} />
              </span>
            </button>
            {hasScreen && (
              <span className="meeting-screen-indicator rounded bg-[var(--brand-tint)] px-1.5 py-0.5 text-[11px] text-[var(--brand)]">
                正在共享屏幕
              </span>
            )}
          </>
        )}
        {/* 录制红点：**全员可见**。"有人在录我"不该只有主持人知道。
            状态来自服务端广播与入会快照，不是本地猜测。 */}
        {snapshot.recording.active && (
          <span
            className="meeting-recording-indicator flex items-center gap-1.5 rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] text-red-400"
            title={`录制中${snapshot.recording.sessionId ? `（会话 ${snapshot.recording.sessionId}）` : ''}${
              snapshot.recording.startedBy ? ` · 由 ${snapshot.recording.startedBy} 发起` : ''
            }`}
          >
            <span className="tm-pulse h-1.5 w-1.5 rounded-full bg-red-500" />
            录制中
            {typeof snapshot.recording.files === 'number' && snapshot.recording.files > 0 && (
              <span className="text-red-300/80">{snapshot.recording.files} 路</span>
            )}
          </span>
        )}
        {!mobile && (
          <button type="button" onClick={() => setShareOpen(true)} className="meeting-invite ml-auto">
            <UserPlus size={20} />邀请参会
          </button>
        )}
      </header>

      {snapshot.connection === 'reconnecting' && (
        <div className="relative z-20 mx-4 mb-2 flex shrink-0 items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
          <span className="min-w-0 flex-1">
            正在恢复会议连接（第 {snapshot.reconnectAttempt} 次）…
          </span>
        </div>
      )}

      {snapshot.connection === 'connected' && snapshot.stats?.mediaIssue && (
        <div role="alert" className="mx-3 mb-2 flex shrink-0 items-center gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <span className="min-w-0 flex-1">{snapshot.stats.mediaIssue}</span>
          <button type="button" className="shrink-0 p-1 underline" onClick={showStats}>详情</button>
          <button type="button" className="shrink-0 rounded bg-amber-500/20 px-2 py-2" onClick={() => client?.repairMedia()}>恢复音视频</button>
        </div>
      )}

      {snapshot.notice && (
        <div className="relative z-20 mx-4 mb-2 flex shrink-0 items-center gap-3 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-300">
          <span className="min-w-0 flex-1">{snapshot.notice}</span>
          <button
            onClick={() => client?.clearNotice()}
            className="shrink-0 rounded px-2 py-1 transition hover:bg-white/10"
          >
            知道了
          </button>
        </div>
      )}

      {(error || actionError) && (
        <div role="alert" className="relative z-20 mx-4 mb-2 flex shrink-0 items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          <span className="min-w-0 flex-1">{actionError ?? error}</span>
          {actionError && <button type="button" onClick={() => setActionError(null)} className="shrink-0 rounded px-2 py-1 hover:bg-red-500/20">关闭</button>}
          {error && canRetryConnect && (
            <button
              onClick={retryConnect}
              className="shrink-0 rounded border border-red-400/40 px-2 py-1 font-medium transition hover:bg-red-500/20"
            >
              重新连接
            </button>
          )}
          {error && !canRetryConnect && snapshot.connection === 'connected' && !snapshot.localStream?.getVideoTracks().length && (
            <button
              onClick={() => void retryMedia()}
              className="shrink-0 rounded border border-red-400/40 px-2 py-1 font-medium transition hover:bg-red-500/20"
            >
              {snapshot.localStream ? '重试打开摄像头' : '重试打开设备'}
            </button>
          )}
        </div>
      )}

      <div className="meeting-body relative flex min-h-0 flex-1">
        <main className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* 表情浮层：绝对定位、不参与排版、不拦截鼠标。
              位置在**中下**（原来是 left-4 贴左下角）——和弹幕一样居中，
              否则同一个功能会出现"有的在中间、有的在左下角"两种位置。 */}
          {plainReactions.length > 0 && (
            <div className="pointer-events-none absolute inset-x-0 meeting-reaction-overlay z-10 flex flex-col-reverse items-center gap-2">
              {plainReactions.map((r) => (
                <div
                  key={r.id}
                  className="reaction-float flex items-center gap-2 rounded-full bg-black/65 px-3 py-1.5 shadow-lg"
                >
                  <span className="text-xl leading-none">{r.emoji}</span>
                  <span className="text-xs text-neutral-300">
                    {r.fromId === snapshot.self?.id ? '我' : r.fromName}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/*
            弹幕：贴着底栏上方滚一条，左边是"谁发的"（自己发就显示"我"），
            中间是表情，右边是文字。6 秒后由 RoomClient 自动移除。
          */}
          {flashes.length > 0 && (
            <div className="pointer-events-none absolute inset-x-0 meeting-reaction-overlay z-20 flex flex-col items-center gap-1.5 px-6">
              {flashes.map((r) => (
                // 形式按需求定：`用户名：内容`（自己发的是"我：内容"）
                <div
                  key={r.id}
                  className="danmaku-item max-w-[86%] truncate rounded-full bg-black/70 px-3.5 py-1.5 text-xs text-white/90 shadow-lg"
                >
                  <span className="font-medium text-[var(--brand)]">
                    {r.fromId === snapshot.self?.id ? '我' : r.fromName}：
                  </span>
                  {r.text}
                </div>
              ))}
            </div>
          )}

          {/* 互动动效：小红花从底栏上方弹起约 50px 再淡出 */}
          {actions.map((r) => (
            // 横向位置**每条自己随机**（生成时就定好，渲染时再算会左右乱跳），
            // 这样多朵花会从底部不同位置升起，而不是叠在同一个点上
            <div
              key={r.id}
              className="action-pop pointer-events-none absolute meeting-reaction-overlay z-20 text-3xl"
              style={{ left: `${8 + (r.x ?? 0.5) * 84}%` }}
              aria-hidden="true"
            >
              {r.emoji}
            </div>
          ))}

          <div className="meeting-stage min-h-0 flex-1 overflow-y-auto px-4 pb-24">
            {tiles.length === 0 ? (
              <p className="py-24 text-center text-sm text-neutral-500">等待其他人加入…</p>
            ) : spotlight && !mobile ? (
              <SpeakerStage active={spotlight} tiles={tiles} pinned={pinned} onPin={setPinnedKey} />
            ) : spotlight ? (
              <StageWithPip
                key="speaker"
                stage={spotlight}
                camera={spotlight.isLocal ? null : tiles.find(t => t.isLocal && !t.screen) ?? null}
                focus
              />
            ) : view === 'sidebar' && activeTile ? (
              <SidebarLayout
                active={activeTile}
                tiles={tiles}
                onSelect={setActiveKey}
                onToggleSidebar={() => setView('grid')}
              />
            ) : hasScreen && activeTile ? (
              <StageWithPip
                stage={activeTile}
                // 右下角只放"当前共享屏幕那位"的摄像头；其他访客不在这里出现
                // （想看全部就切到左侧访客栏布局）
                camera={
                  tiles.find((t) => t.owner === activeTile.owner && !t.screen) ?? null
                }
                onToggleSidebar={() => setView('sidebar')}
              />
            ) : (
              <MeetingGrid tiles={tiles} anchor={gridAnchor} onAnchor={setGridAnchor} />
            )}
          </div>

          <ControlBar
            mobile={mobile}
            gallery={gallery}
            onToggleGallery={() => {
              setGallery(!gallery)
              setView('grid')
            }}
            peopleOpen={panelOpen && tab === 'people'}
            participantCount={snapshot.participants.length}
            onPeople={() => {
              setPanelOpen(!(panelOpen && tab === 'people'))
              setTab('people')
            }}
            micEnabled={snapshot.micEnabled}
            camEnabled={snapshot.camEnabled}
            screenSharing={!!snapshot.screenStream}
            chatOpen={panelOpen && tab === 'chat'}
            statsOpen={panelOpen && tab === 'stats'}
            view={view}
            mics={mics}
            cams={cams}
            micId={micId}
            camId={camId}
            onToggleMic={() => client?.setMicEnabled(!snapshot.micEnabled)}
            onToggleCam={() => client?.setCamEnabled(!snapshot.camEnabled)}
            onToggleScreen={() =>
              runAction(
                snapshot.screenStream ? '停止屏幕共享失败' : '开始屏幕共享失败',
                snapshot.screenStream ? client?.stopScreenShare() : client?.startScreenShare(),
              )
            }
            onToggleView={() => setView(view === 'grid' ? 'sidebar' : 'grid')}
            onShare={() => setShareOpen(true)}
            onToggleChat={() => {
              setPanelOpen(!(panelOpen && tab === 'chat'))
              setTab('chat')
            }}
            onToggleStats={() => {
              setPanelOpen(!(panelOpen && tab === 'stats'))
              setTab('stats')
            }}
            onSelectMic={(id) => {
              setMicId(id)
              runAction('切换麦克风失败', client?.switchMicrophone(id))
            }}
            onSelectCam={(id) => {
              setCamId(id)
              runAction('切换摄像头失败', client?.switchCamera(id))
            }}
            handRaised={snapshot.hands.includes(snapshot.self?.id ?? '')}
            canPublish={snapshot.grants?.canPublish ?? true}
            canPublishData={snapshot.grants?.canPublishData ?? true}
            whiteboardOpen={whiteboardOpen}
            onToggleWhiteboard={() => setWhiteboardOpen((v) => !v)}
            aiSummaryOpen={panelOpen && tab === 'ai'}
            aiSummaryActive={snapshot.aiSummary.active}
            onToggleAISummary={() => {
              const isOpen = panelOpen && tab === 'ai'
              if (isOpen) {
                setPanelOpen(false)
                return
              }
              setTab('ai')
              setPanelOpen(true)
              // 打开面板时若服务端没在跑，自动启动——"一个按钮即实时纪要"
              if (!snapshot.aiSummary.active && !aiStarting) {
                setAiStarting(true)
                void client
                  ?.setAISummary('start')
                  .catch((e: unknown) => {
                    window.alert(`启动 AI 总结失败：${e instanceof Error ? e.message : String(e)}`)
                  })
                  .finally(() => setAiStarting(false))
              }
            }}
            recordingActive={snapshot.recording.active}
            // 录制受主持人权限保护（服务端 handleRecord 强制校验 roomAdmin，并只允许停本房间的会话）。
            // 这里用 roomAdmin 与协议声明保持一致：曾经服务端放开了校验、前端却用 canPublishData
            // 作为依据，两边对不上——成员会看到按钮、点了才收到 forbidden。
            canRecord={snapshot.grants?.roomAdmin ?? false}
            onToggleRecording={() =>
              runAction(
                snapshot.recording.active ? '停止录制失败' : '开始录制失败',
                client?.setRecording(snapshot.recording.active ? 'stop' : 'start'),
              )
            }
            onOpenRecordings={() => setRecordingsOpen(true)}
            virtualBackground={snapshot.virtualBackground}
            vbBusy={snapshot.virtualBackgroundBusy}
            onVirtualBackground={(m) => void client?.setVirtualBackground(m)}
            onToggleHand={() => client?.toggleHand()}
            // 三个参数都要透传：只传 emoji 的话，弹幕文字与互动 kind 会被丢掉。
            // 表现是"点互动没反应、发弹幕不显示"，而服务端日志一切正常——很难查。
            onReaction={(emoji, text, kind) => client?.sendReaction(emoji, text, kind)}
            onLeave={() => {
              closeAllDetachedWindows()
              client?.leave()
              onLeave()
            }}
          />
        </main>

        {panelOpen && (
          <SidePanel
            tab={tab}
            onTabChange={setTab}
            onClose={() => setPanelOpen(false)}
            chat={snapshot.chat}
            selfId={snapshot.self?.id ?? null}
            participants={snapshot.participants}
            hands={snapshot.hands}
            speakers={snapshot.speakers}
            stats={snapshot.stats}
            isAdmin={snapshot.grants?.roomAdmin ?? false}
            onModerate={(action, targetId) => {
              const who = snapshot.participants.find((p) => p.id === targetId)?.name ?? targetId
              if (action === 'kick' && !window.confirm(`确定把 ${who} 移出房间？`)) return
              void client?.moderate(action, targetId).catch((e: unknown) => {
                window.alert(`操作失败：${e instanceof Error ? e.message : String(e)}`)
              })
            }}
            onSend={(t) => client?.sendChat(t)}
            aiSummary={snapshot.aiSummary}
            aiAgent={snapshot.aiAgent}
            aiStarting={aiStarting}
            onStartAISummary={() => {
              if (aiStarting) return
              setAiStarting(true)
              void client
                ?.setAISummary('start')
                .catch((e: unknown) => {
                  window.alert(`启动 AI 总结失败：${e instanceof Error ? e.message : String(e)}`)
                })
                .finally(() => setAiStarting(false))
            }}
            onStopAISummary={() => {
              if (!window.confirm('确定停止 AI 总结？转写与纪要生成都会停。')) return
              void client?.setAISummary('stop').catch((e: unknown) => {
                window.alert(`停止失败：${e instanceof Error ? e.message : String(e)}`)
              })
            }}
          />
        )}
      </div>

      {shareOpen && <ShareDialog roomId={roomId} onClose={() => setShareOpen(false)} />}

      {/* 远端音频（麦克风 + 屏幕共享的系统声音）：与视频瓦片解耦。
          以前音频轨从未被任何元素播放——界面能看不能听，这是补上的缺口。 */}
      {snapshot.tracks
        .filter((t) => t.kind === 'audio' && t.publisherId !== snapshot.self?.id)
        .map((t) => (
          <AudioSink
            key={`audio-${t.id}`}
            stream={snapshot.remoteStreams[t.id] ?? null}
            label={
              (snapshot.participants.find((p) => p.id === t.publisherId)?.name ?? '参会者') +
              (t.source === 'screen' ? ' 的屏幕声音' : '')
            }
          />
        ))}

      {whiteboardOpen && (
        <Whiteboard
          ops={snapshot.whiteboard}
          selfId={snapshot.self?.id ?? null}
          nameOf={(id) => snapshot.participants.find((p) => p.id === id)?.name ?? id}
          onOp={(op) => client?.sendWhiteboardOp(op)}
          onClose={() => setWhiteboardOpen(false)}
        />
      )}

      {recordingsOpen && (
        <RecordingsPanel
          onLoad={() => client?.listRecordings() ?? Promise.resolve(null)}
          onClose={() => setRecordingsOpen(false)}
        />
      )}
    </div>
  )
}

/**
 * 共享屏幕完整呈现，浮窗显示共享者。手机发言人模式铺满舞台，浮窗显示自己。
 * 小窗可在舞台范围内拖动
 * （双击回到右下角默认位置）。
 */
function StageWithPip({
  stage,
  camera,
  focus = false,
  onToggleSidebar,
}: {
  stage: Tile
  camera: Tile | null
  focus?: boolean
  onToggleSidebar?: () => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const pipRef = useRef<HTMLDivElement>(null)
  /** null = 默认右下角；有值表示用户拖动过 */
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const drag = useRef<{
    pointerX: number
    pointerY: number
    originX: number
    originY: number
    maxX: number
    maxY: number
    moved: boolean
  } | null>(null)

  const onPointerDown = (e: React.PointerEvent) => {
    if (!e.isPrimary) return
    const wrap = wrapRef.current
    const pip = pipRef.current
    if (!wrap || !pip) return
    const wr = wrap.getBoundingClientRect()
    const pr = pip.getBoundingClientRect()
    drag.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: pr.left - wr.left,
      originY: pr.top - wr.top,
      maxX: wr.width - pr.width,
      maxY: wr.height - pr.height,
      moved: false,
    }
    // 捕获指针：拖到窗口外面也能继续收到 move 事件
    pip.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!e.isPrimary || !d) return
    const dx = e.clientX - d.pointerX
    const dy = e.clientY - d.pointerY
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 3) return // 抖动阈值，避免误判为拖动
    d.moved = true
    setPos({
      x: clamp(d.originX + dx, 0, Math.max(0, d.maxX)),
      y: clamp(d.originY + dy, 0, Math.max(0, d.maxY)),
    })
  }

  const endDrag = (e: React.PointerEvent) => {
    if (!e.isPrimary) return
    drag.current = null
    pipRef.current?.releasePointerCapture(e.pointerId)
  }

  // 舞台会因旋转、弹出提示或展开侧栏改变尺寸，拖动过的小窗也要避开底栏。
  useEffect(() => {
    const wrap = wrapRef.current
    const pip = pipRef.current
    if (!wrap || !pip) return
    const observer = new ResizeObserver(() => {
      setPos(p => p && ({
        x: clamp(p.x, 0, Math.max(0, wrap.clientWidth - pip.offsetWidth)),
        y: clamp(p.y, 0, Math.max(0, wrap.clientHeight - pip.offsetHeight)),
      }))
    })
    observer.observe(wrap)
    observer.observe(pip)
    return () => observer.disconnect()
  }, [camera?.stream])

  return (
    <div className={`relative h-full min-h-0 overflow-hidden${focus ? ' phone-speaker' : ''}`}>
      <VideoTile
        stream={stage.stream}
        label={stage.label}
        avatarUrl={stage.avatarUrl}
        avatarEmoji={stage.avatarEmoji}
        screen={stage.screen}
        mirrored={stage.isLocal && !stage.screen}
        muted={stage.muted}
        badge={stage.badge}
        speaking={stage.speaking}
        thumbnail={focus}
        onToggleSidebar={onToggleSidebar}
        fit="stage"
      />

      {camera?.stream && (
        <div ref={wrapRef} className="pip-bounds pointer-events-none absolute inset-0">
          <div
            ref={pipRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={() => setPos(null)}
            style={pos ? { left: pos.x, top: pos.y } : { right: 12, bottom: 12 }}
            title="拖动可移动位置，双击回到右下角"
            className="camera-pip pointer-events-auto absolute w-28 cursor-grab touch-none select-none active:cursor-grabbing sm:w-40"
          >
            <PipVideo stream={camera.stream} label={camera.label} mirrored={focus && camera.isLocal} />
          </div>
        </div>
      )}
    </div>
  )
}

/** 小窗里的画面：不挂任何交互（拖动与双击都由外层容器负责） */
function PipVideo({ stream, label, mirrored }: { stream: MediaStream; label: string; mirrored: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    if (stream) void el.play().catch(() => {})
  }, [stream])

  return (
    <div className="relative overflow-hidden rounded-lg bg-black shadow-lg ring-1 ring-white/15">
      <video ref={ref} autoPlay playsInline muted aria-label={label} className={`aspect-video w-full object-cover${mirrored ? ' -scale-x-100' : ''}`} />
      <span className="absolute bottom-1 left-1 max-w-[90%] truncate rounded bg-black/60 px-1 text-[10px] text-white/90">
        {label}
      </span>
    </div>
  )
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max)
}

/** 左侧访客栏：一列竖排卡片 + 右侧主舞台 */
function SidebarLayout({
  active,
  tiles,
  onSelect,
  onToggleSidebar,
}: {
  active: Tile
  tiles: Tile[]
  onSelect: (key: string) => void
  onToggleSidebar: () => void
}) {
  return (
    <div className="meeting-sidebar-layout flex h-full min-h-0 gap-3">
      {/* p-1 保证选中态 ring 不被 overflow 裁掉 */}
      <aside className="meeting-sidebar-list flex w-40 shrink-0 flex-col gap-2 overflow-y-auto p-1 sm:w-44">
        {tiles.map((t) => (
          <button
            key={t.key}
            onClick={() => onSelect(t.key)}
            className={`shrink-0 overflow-hidden rounded-lg text-left transition ${
              t.key === active.key ? 'ring-2 ring-[var(--brand)]' : 'opacity-60 hover:opacity-100'
            }`}
            title={t.label}
          >
            <VideoTile
              thumbnail
              avatarUrl={t.avatarUrl}
              stream={t.stream}
              label={t.label}
              avatarEmoji={t.avatarEmoji}
              screen={t.screen}
              muted={t.muted}
              badge={t.badge}
              speaking={t.speaking}
            />
          </button>
        ))}
      </aside>

      <div className="meeting-sidebar-stage h-full min-h-0 flex-1">
        <VideoTile
          stream={active.stream}
          avatarUrl={active.avatarUrl}
          label={active.label}
          avatarEmoji={active.avatarEmoji}
          screen={active.screen}
          mirrored={active.isLocal && !active.screen}
          muted={active.muted}
          speaking={active.speaking}
          onToggleSidebar={onToggleSidebar}
          sidebarOpen
          fit="stage"
        />
      </div>
    </div>
  )
}

function ConnectionPill({ connection }: { connection: string }) {
  const style: Record<string, string> = {
    connected: 'bg-emerald-500/15 text-emerald-400',
    connecting: 'bg-amber-500/15 text-amber-400',
    reconnecting: 'bg-amber-500/15 text-amber-400',
    closed: 'bg-white/10 text-neutral-400',
    idle: 'bg-white/10 text-neutral-400',
  }
  const text: Record<string, string> = {
    connected: '已连接',
    connecting: '连接中',
    reconnecting: '重连中',
    closed: '已断开',
    idle: '待连接',
  }
  return (
    <span className={`inline-flex items-center h-7 rounded-lg px-2 text-[11px] font-medium border border-white/5 ${style[connection] ?? style.idle}`}>
      {text[connection] ?? connection}
    </span>
  )
}
