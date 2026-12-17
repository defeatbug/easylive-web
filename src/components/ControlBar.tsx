import { LogIn, Minus } from 'lucide-react'
import { useRef, useState } from 'react'
import { DevicePicker } from './DevicePicker'
import { ReactionDock } from './ReactionDock'
import {
  IconAISummary,
  IconCam,
  IconRecord,
  IconChat,
  IconFullscreen,
  IconGrid,
  IconSidebar,
  IconHand,
  IconMembers,
  IconMic,
  IconMore,
  IconQr,
  IconScreenShare,
  IconWhiteboard,
  IconSparkle,
  IconStats,
} from './Icons'
import type { DeviceOption } from '../lib/devices'
import { usePopover } from '../lib/popover'
import type { VirtualBackgroundMode } from '../lib/virtualBackground'

interface ControlBarProps {
  mobile: boolean
  gallery: boolean
  onToggleGallery: () => void
  onPeople: () => void
  peopleOpen: boolean
  participantCount: number
  micEnabled: boolean
  camEnabled: boolean
  screenSharing: boolean
  chatOpen: boolean
  statsOpen: boolean
  view: 'grid' | 'sidebar'
  mics: DeviceOption[]
  cams: DeviceOption[]
  micId?: string
  camId?: string
  onToggleMic: () => void
  onToggleCam: () => void
  onToggleScreen: () => void
  onToggleChat: () => void
  onToggleStats: () => void
  onToggleView: () => void
  onShare: () => void
  onLeave: () => void
  onSelectMic: (deviceId: string) => void
  onSelectCam: (deviceId: string) => void
  /** 自己是否已举手（状态来自服务端） */
  handRaised: boolean
  onToggleHand: () => void
  /** emoji + 可选文字（有文字就是弹幕）+ 可选 kind='action'（互动动效） */
  onReaction: (emoji: string, text?: string, kind?: 'action') => void
  /** 令牌是否允许发布媒体（无鉴权模式下恒为 true） */
  canPublish: boolean
  /** 令牌是否允许发布数据（表情/举手） */
  canPublishData: boolean
  /** 端侧虚拟背景当前模式 */
  virtualBackground: VirtualBackgroundMode
  /** 模型加载/切换中 */
  vbBusy: boolean
  onVirtualBackground: (mode: VirtualBackgroundMode) => void
  /** 当前是否正在录制（全员可见的红点由顶部信息栏负责，这里只管开关） */
  recordingActive: boolean
  /** 是否有录制权限（roomAdmin）。没有权限时按钮不出现——服务端仍会独立校验 */
  canRecord: boolean
  onToggleRecording: () => void
  /** 打开录制列表 */
  onOpenRecordings: () => void
  /** 白板是否已打开 */
  whiteboardOpen: boolean
  onToggleWhiteboard: () => void
  /** AI 总结面板是否打开 */
  aiSummaryOpen: boolean
  /** AI 总结会话是否在运行（服务端状态，全员可见） */
  aiSummaryActive: boolean
  onToggleAISummary: () => void
}

/** 高频操作和离会常驻，更多菜单同时服务于手机和桌面。 */
export function ControlBar({
  mobile,
  gallery,
  onToggleGallery,
  onPeople,
  peopleOpen,
  participantCount,
  micEnabled,
  camEnabled,
  screenSharing,
  chatOpen,
  statsOpen,
  view,
  mics,
  cams,
  micId,
  camId,
  onToggleMic,
  onToggleCam,
  onToggleScreen,
  onToggleChat,
  onToggleStats,
  onToggleView,
  onShare,
  onLeave,
  onSelectMic,
  onSelectCam,
  handRaised,
  onToggleHand,
  onReaction,
  canPublish,
  canPublishData,
  virtualBackground,
  vbBusy,
  onVirtualBackground,
  recordingActive,
  canRecord,
  onToggleRecording,
  onOpenRecordings,
  whiteboardOpen,
  onToggleWhiteboard,
  aiSummaryOpen,
  aiSummaryActive,
  onToggleAISummary,
}: ControlBarProps) {
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)
  usePopover(moreOpen, setMoreOpen, moreRef)
  const galleryButton = (
    <button type="button" className="tm-menu-item" onClick={() => { onToggleGallery(); setMoreOpen(false) }}>
      {gallery ? <IconSidebar size={18} /> : <IconGrid size={18} />}
      {gallery ? '发言人视图' : '宫格视图'}
    </button>
  )

  return (
    <div className="meeting-toolbar absolute inset-x-0 bottom-0 z-30 grid items-center">
      <div className="meeting-toolbar-inner meeting-bar-slot grid items-center">
        <DevicePicker
          variant="tool"
          icon={<IconMic size={20} muted={!micEnabled} />}
          label={micEnabled ? '麦克风' : '已静音'}
          title={micEnabled ? '静音（m）' : '取消静音（m）'}
          active={micEnabled}
          devices={mics}
          currentId={micId}
          onToggle={onToggleMic}
          onSelect={onSelectMic}
          disabled={!micEnabled}
        />
        <DevicePicker
          variant="tool"
          icon={<IconCam size={20} muted={!camEnabled} />}
          label={camEnabled ? '摄像头' : '已关闭'}
          title={camEnabled ? '关闭摄像头（v）' : '开启摄像头（v）'}
          active={camEnabled}
          devices={cams}
          currentId={camId}
          onToggle={onToggleCam}
          onSelect={onSelectCam}
          disabled={!camEnabled}
        />

        <ToolButton
          active={screenSharing}
          onClick={onToggleScreen}
          title={canPublish ? '共享屏幕（s）' : '当前令牌无发布权限'}
          label={!canPublish ? '无权限' : mobile ? (screenSharing ? '停止' : '共享') : screenSharing ? '停止共享' : '共享屏幕'}
          disabled={!canPublish}
        >
          <IconScreenShare size={20} />
        </ToolButton>

        {!mobile && (
          <>
            <ToolButton active={peopleOpen} onClick={onPeople} title={`查看参会成员（${participantCount} 人在线）`} label="成员">
              <IconMembers size={20} />
              <span className="meeting-participants sr-only">{participantCount} 人在线</span>
            </ToolButton>
            <ToolButton active={chatOpen} onClick={onToggleChat} title="聊天" label="聊天">
              <IconChat size={20} />
            </ToolButton>
          </>
        )}
        <div className={mobile ? 'phone-more' : 'relative'} ref={moreRef}>
          {mobile && (
            <button type="button" aria-label="会议工具" className="phone-grip" aria-expanded={moreOpen}
              onClick={() => setMoreOpen(v => !v)}>
              <Minus size={28} strokeWidth={3} />
            </button>
          )}
          <ToolButton
            active={moreOpen}
            expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
            title="更多"
            label="更多"
          >
            <IconMore size={20} />
          </ToolButton>
          {moreOpen && (
            <div className="tm-menu meeting-more-menu absolute bottom-full right-0 z-20 mb-2 w-52">
              <button
                type="button"
                className="tm-menu-item"
                onClick={() => {
                  onShare()
                  setMoreOpen(false)
                }}
              >
                <IconQr size={16} />
                邀请他人入会
              </button>
              {mobile && (
                <div className="phone-shortcuts">
                  <button type="button" className="tm-menu-item" onClick={() => { onToggleChat(); setMoreOpen(false) }}>
                    <IconChat size={18} />聊天
                  </button>
                  <button type="button" className="tm-menu-item" onClick={() => { onPeople(); setMoreOpen(false) }}>
                    <IconMembers size={18} />成员
                  </button>
                  {galleryButton}
                </div>
              )}
              <div className="meeting-menu-actions">
                {!mobile && galleryButton}
                <button type="button" className="tm-menu-item" onClick={() => { onToggleView(); setMoreOpen(false) }}>
                  <IconMembers size={16} />{view === 'grid' ? '展开访客栏' : '收起访客栏'}
                </button>
                <button type="button" className={`tm-menu-item ${aiSummaryOpen ? 'tm-menu-item-active' : ''}`} onClick={() => { onToggleAISummary(); setMoreOpen(false) }}>
                  <IconAISummary size={16} />AI 总结{aiSummaryActive && <span className="tm-pulse ml-auto text-xs text-emerald-400">进行中</span>}
                </button>
                <button type="button" className="tm-menu-item" onClick={() => { onToggleHand(); setMoreOpen(false) }} disabled={!canPublishData}>
                  <IconHand size={16} raised={handRaised} />{handRaised ? '放下手' : '举手'}
                </button>
                <button type="button" className="tm-menu-item" onClick={() => { onToggleWhiteboard(); setMoreOpen(false) }} disabled={!canPublishData}>
                  <IconWhiteboard size={16} />{whiteboardOpen ? '关闭白板' : '打开白板'}
                </button>
                <button type="button" className="tm-menu-item" onClick={() => { onVirtualBackground(virtualBackground === 'off' ? 'blur' : 'off'); setMoreOpen(false) }} disabled={!canPublish || vbBusy}>
                  <IconSparkle size={16} />{vbBusy ? '特效处理中' : virtualBackground === 'off' ? '开启背景虚化' : '关闭背景虚化'}
                </button>
                {canRecord && <button type="button" className="tm-menu-item" onClick={() => { onToggleRecording(); setMoreOpen(false) }}>
                  <IconRecord size={16} />{recordingActive ? '停止录制' : '开始录制'}
                </button>}
                <details className="meeting-reactions">
                  <summary>表情与弹幕</summary>
                  <ReactionDock disabled={!canPublishData} onSend={(emoji, text, kind) => {
                    onReaction(emoji, text, kind)
                    setMoreOpen(false)
                  }} />
                </details>
              </div>
              {mobile && (
                <div className="phone-devices">
                  <DeviceSelect label="麦克风" devices={mics} id={micId} onSelect={onSelectMic} disabled={!micEnabled} />
                  <DeviceSelect label="摄像头" devices={cams} id={camId} onSelect={onSelectCam} disabled={!camEnabled} />
                </div>
              )}
              <button
                type="button"
                className={`tm-menu-item ${statsOpen ? 'tm-menu-item-active' : ''}`}
                onClick={() => {
                  onToggleStats()
                  setMoreOpen(false)
                }}
              >
                <IconStats size={16} />
                连接质量与指标
              </button>
              <button
                type="button"
                className="tm-menu-item"
                onClick={() => {
                  void document.documentElement.requestFullscreen?.().catch(() => {})
                  setMoreOpen(false)
                }}
              >
                <IconFullscreen size={16} />
                全屏
              </button>
              {canRecord && (
                <button
                  type="button"
                  className="tm-menu-item"
                  onClick={() => {
                    onOpenRecordings()
                    setMoreOpen(false)
                  }}
                >
                  <IconRecord size={16} />
                  录制列表
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onLeave}
        title="离开会议"
        aria-label="离开会议"
        className="tm-leave meeting-bar-slot pointer-events-auto flex items-center rounded-xl font-medium"
      >
        <span><LogIn size={mobile ? 24 : 20} strokeWidth={1.8} /></span>
        离开
      </button>
    </div>
  )
}

function ToolButton({
  active,
  expanded,
  onClick,
  title,
  label,
  disabled,
  children,
}: {
  active?: boolean
  expanded?: boolean
  onClick: () => void
  title: string
  label: string
  /** 令牌权限不足时置灰（服务端仍会校验，这里只是不让用户白点） */
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-expanded={expanded}
      disabled={disabled}
      className={`tm-tool ${active ? 'tm-tool-active' : ''}`}
    >
      <span className="shrink-0">{children}</span>
      <span>{label}</span>
    </button>
  )
}

function DeviceSelect({ label, devices, id, onSelect, disabled }: {
  label: string
  devices: DeviceOption[]
  id?: string
  onSelect: (id: string) => void
  disabled: boolean
}) {
  return (
    <label>
      {label}
      <select value={id ?? ''} disabled={disabled || !devices.length} onChange={event => onSelect(event.target.value)}>
        <option value="" disabled>{disabled ? '已关闭' : devices.length ? '默认设备' : '暂无设备'}</option>
        {devices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
      </select>
    </label>
  )
}
