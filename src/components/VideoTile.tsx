import { AudioLines, Pin } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { openDetachedWindow, toggleFullscreen as requestFullscreen, togglePictureInPicture } from '../lib/multiWindow'

interface VideoTileProps {
  stream: MediaStream | null
  label: string
  /** 已设置头像时用它替代首字母（服务端下发，客户端无法自报） */
  avatarUrl?: string
  /** emoji 头像（如 AI 助手的 🤖）：优先级高于首字母、低于 avatarUrl */
  avatarEmoji?: string
  /** 本地画面需要镜像（自拍视角） */
  mirrored?: boolean
  /** 该参与者当前是否静音 */
  muted?: boolean
  /** 屏幕共享瓦片：不镜像、按 contain 显示，避免文字被裁切 */
  screen?: boolean
  badge?: ReactNode
  /** 独立窗口去重用；不传则用 label */
  tileId?: string
  /**
   * 主画面右上角的"布局切换"按钮：把访客卡片摆到左侧竖排（再点还原）。
   * 不传则不显示该按钮。
   */
  onToggleSidebar?: () => void
  /** 访客栏缩略图由外层选择按钮处理交互。 */
  thumbnail?: boolean
  onPin?: () => void
  /** 左侧访客栏是否已展开（用于按钮的选中态） */
  sidebarOpen?: boolean
  /**
   * 尺寸模式：
   *   - tile：左栏缩略图固定 16:9、由宽度决定高度；摄像头 cover、屏幕共享 contain；
   *   - stage：宫格或主舞台填满父容器，画面等比居中（contain），
   *     这样单独看一个人的时候不会在下方留一大片空白。
   */
  fit?: 'tile' | 'stage'
  /** 该参与者正在说话（服务端 active_speakers 判定，非本地猜测） */
  speaking?: boolean
}

/**
 * 单个视频瓦片。
 *
 * 视觉上向 LiveKit Meet 靠：无边框、深色底、左下角小名字条、右上角全屏。
 * 关键实现点：<video> 的 srcObject 只能用 ref 赋值（React 不支持该属性）。
 *
 * 这里**不再有逐轨道的网络质量柱**：快照里只有全局 LinkStats（顶栏/指标面板用），
 * 没有按 track 统计的数据源；保留一个永远拿不到值的 quality prop 只会误导调用方。
 */
export function VideoTile({
  stream,
  label,
  avatarUrl,
  avatarEmoji,
  mirrored,
  muted,
  screen,
  badge,
  tileId,
  onToggleSidebar,
  sidebarOpen,
  thumbnail,
  onPin,
  fit = 'tile',
  speaking = false,
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    el.srcObject = stream
    if (!stream) return
    // 翻页可能在 play() 完成前移除视频，不能留着旧元素等待下一次点击。
    // StrictMode 也可能对同一条流重新执行 effect，按本次挂载判断是否已失效。
    let disposed = false
    const retry = () => { void el.play().catch(() => {}) }
    void el.play().catch((err) => {
      if (disposed) return
      console.warn('[VideoTile] 播放被拒绝，等待用户交互后重试', err)
      document.addEventListener('click', retry, { once: true })
    })
    return () => {
      disposed = true
      document.removeEventListener('click', retry)
      el.srcObject = null
    }
  }, [stream])

  const hasVideo = !!stream && stream.getVideoTracks().length > 0
  // 独立窗口的去重键：优先用稳定的外部 id，退化到标签
  const tileKey = tileId ?? label
  /** 多窗口操作的瞬时提示（例如弹窗被拦截）；1.6s 后自动消失，不打断会议 */
  const [hint, setHint] = useState<string | null>(null)
  const hintTimer = useRef<number | null>(null)
  const showHint = (msg: string) => {
    setHint(msg)
    if (hintTimer.current) window.clearTimeout(hintTimer.current)
    hintTimer.current = window.setTimeout(() => setHint(null), 1600)
  }
  // 卸载时清掉定时器：瓦片随时可能被移除（对方离开、断线、布局切换），
  // 定时器不清就会在卸载后继续 setState。
  useEffect(
    () => () => {
      if (hintTimer.current) window.clearTimeout(hintTimer.current)
    },
    [],
  )

  return (
    <div
      ref={wrapRef}
      className={`group tm-anim-tile relative w-full overflow-hidden rounded-xl border border-white/10 shadow-md transition-shadow ${
        fit === 'stage' ? 'h-full bg-black' : 'aspect-video bg-[var(--surface)]'
      } ${speaking ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-[var(--bg)]' : ''}`}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          onDoubleClick={thumbnail ? undefined : () => void requestFullscreen(wrapRef.current)}
          title={thumbnail ? undefined : '双击全屏'}
          className={`h-full w-full bg-black ${mirrored ? '-scale-x-100' : ''} ${
            // 主舞台和宫格保留完整画面，摄像头缩略图铺满访客栏
            screen || fit === 'stage' ? 'object-contain' : 'object-cover'
          }`}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[var(--surface-2)]">
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-white/10 text-xl font-medium text-neutral-300 sm:h-24 sm:w-24 sm:text-3xl">
            {avatarUrl
              ? <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
              : (avatarEmoji ?? label.slice(0, 1).toUpperCase())}
          </div>
        </div>
      )}

      {/* 左下角名字条 */}
      <div className="video-identity pointer-events-none absolute bottom-2.5 inset-x-2.5 flex items-center gap-1.5 whitespace-nowrap z-10">
        <span className="flex min-w-0 items-center gap-1.5 rounded-md bg-black/65 backdrop-blur-md border border-white/10 px-2 py-0.5 text-xs font-medium text-white/90">
          {muted && (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 5a3 3 0 0 1 6 0v4M9 11a3 3 0 0 0 4.5 2.6M5 11a7 7 0 0 0 10 6.2M12 18v3M4 4l16 16" />
            </svg>
          )}
          <span className="truncate" title={label}>{label}</span>
          {speaking && !muted && <AudioLines className="voice-meter" size={19} strokeWidth={3} aria-label="正在说话" />}
        </span>
        {screen && (
          <span className="rounded-md bg-sky-500/25 backdrop-blur-md border border-sky-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">屏幕共享</span>
        )}
        {badge}
      </div>

      {hint && (
        <div className="video-hint tm-anim-fade pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded-md bg-black/75 px-2.5 py-1 text-[11px] text-white shadow-lg">
          {hint}
        </div>
      )}

      {/* 右上角多窗口控件（悬停出现）：三个能力都来自浏览器原生 API——
          画中画浮动小窗、独立窗口（把这一路画面弹到单独窗口，可拖到副屏）、全屏。 */}
      {hasVideo && stream && !thumbnail && (
        <div className={`video-actions absolute top-2 flex gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100 ${onToggleSidebar ? 'right-10' : 'right-2'}`}>
          {onPin && <TileAction title="固定当前画面" onClick={onPin}><Pin size={14} /></TileAction>}
          <TileAction
            title="画中画（浮动小窗）"
            onClick={() => {
              const el = videoRef.current
              if (!el) return
              void togglePictureInPicture(el).then((r) => {
                if (r === 'unsupported') showHint('当前浏览器不支持画中画（Chrome/Safari 可用）')
              })
            }}
          >
            <PipIcon />
          </TileAction>
          <TileAction
            title="独立窗口显示（可拖到副屏；关掉那个窗口即恢复）"
            onClick={() => {
              const r = openDetachedWindow(stream, label, tileKey)
              if (!r.ok) showHint(r.reason ?? '无法打开独立窗口')
            }}
          >
            <DetachIcon />
          </TileAction>
          <TileAction title="全屏（双击画面同效）" onClick={() => void requestFullscreen(wrapRef.current)}>
            <ExpandIcon />
          </TileAction>
        </div>
      )}

      {/* 右上角：切换"左侧访客栏"布局（悬停才出现，不干扰画面） */}
      {onToggleSidebar && (
        <button
          onClick={onToggleSidebar}
          title={sidebarOpen ? '收起左侧访客（还原布局）' : '访客卡片竖排到左侧'}
          className={`absolute right-2 top-2 rounded bg-black/50 p-1.5 opacity-0 transition hover:bg-black/70 group-hover:opacity-100 ${
            sidebarOpen ? 'text-[var(--brand)] opacity-100' : 'text-white/80'
          }`}
        >
          <SidebarIcon open={!!sidebarOpen} />
        </button>
      )}
    </div>
  )
}

/** 布局图标：左列高亮表示"访客在左侧竖排"，收起态则是一整个大画面 */
function SidebarIcon({ open }: { open: boolean }) {
  const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const }
  return open ? (
    <svg width="14" height="14" viewBox="0 0 24 24" {...stroke}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
      <path d="M5.5 8h1.5M5.5 12h1.5M5.5 16h1.5" />
    </svg>
  ) : (
    <svg width="14" height="14" viewBox="0 0 24 24" {...stroke}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M3 14h18" opacity="0.5" />
      <path d="M15 4v16" opacity="0" />
      <path d="M15 4v16" />
    </svg>
  )
}

/** 瓦片右上角的小控件：统一尺寸与悬停反馈。 */
function TileAction({
  title,
  onClick,
  children,
}: {
  title: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      // 阻止双击穿透到瓦片的"双击全屏"（否则点两下小按钮会顺带切全屏）
      onDoubleClick={(e) => e.stopPropagation()}
      className="rounded bg-black/55 p-1.5 text-white/85 transition hover:bg-black/75 hover:text-white"
    >
      {children}
    </button>
  )
}

const tileStroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

const PipIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" {...tileStroke}>
    <rect x="3" y="4" width="18" height="14" rx="2" />
    <rect x="12" y="11" width="7" height="5" rx="1" fill="currentColor" stroke="none" />
    <path d="M8 21h8" />
  </svg>
)

const DetachIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" {...tileStroke}>
    <rect x="3" y="5" width="12" height="9" rx="1.5" />
    <path d="M10 19h4M12 14v5" />
    <path d="M18 4h3v3M21 4l-4 4" />
  </svg>
)

const ExpandIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" {...tileStroke}>
    <path d="M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5" />
  </svg>
)
