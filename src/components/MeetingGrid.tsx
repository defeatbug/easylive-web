import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { meetingGrid } from '../lib/meetingGrid'
import { IconChevron } from './Icons'
import { VideoTile } from './VideoTile'

export interface Tile {
  /** 已设置头像时用它替代首字母（服务端下发） */
  avatarUrl?: string
  /** emoji 头像（如 AI 助手的 🤖） */
  avatarEmoji?: string
  key: string
  label: string
  stream: MediaStream | null
  isLocal: boolean
  screen: boolean
  muted: boolean
  /** 该瓦片属于哪个参与者（用于每个发布者只保留一张屏幕卡片） */
  owner: string
  /** 举手或重连状态 */
  badge?: string
  /** 正在说话（来自服务端 active_speakers，而不是本地音量猜测） */
  speaking?: boolean
}

export interface GridAnchor {
  key: string
  index: number
}

interface Props {
  tiles: Tile[]
  anchor: GridAnchor
  onAnchor: (anchor: GridAnchor) => void
}

export function MeetingGrid({ tiles, anchor, onAnchor }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = container.current!
    const measure = () => {
      // clientHeight 会四舍五入，末页单张画面可能挤入翻页栏。
      const { width, height } = el.getBoundingClientRect()
      setSize({ width: Math.floor(width), height: Math.floor(height) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // 记住翻页时选中的首位成员。尺寸变化时跟随该成员，离会后就近补位。
  const found = tiles.findIndex(t => t.key === anchor.key)
  const index = found >= 0 ? found : Math.min(anchor.index, tiles.length - 1)
  const key = tiles[index]?.key
  useEffect(() => {
    if (key && (key !== anchor.key || index !== anchor.index)) onAnchor({ key, index })
  }, [key, index, anchor, onAnchor])

  const { start, page, pageCount, pageSize, columns, tileWidth, tileHeight, gap, pagerHeight } =
    meetingGrid(size.width, size.height, tiles.length, index)
  function goTo(next: number) {
    const index = next * pageSize
    if (tiles[index]) onAnchor({ index, key: tiles[index].key })
  }

  return (
    <div ref={container} className="flex h-full min-h-0 flex-col items-center">
      <div
        className="flex min-h-0 flex-1 flex-wrap content-center justify-center"
        style={{ width: columns * tileWidth + (columns - 1) * gap, gap }}
      >
        {tiles.slice(start, start + pageSize).map(t => (
          <div key={t.key} className="shrink-0" style={{ width: tileWidth, height: tileHeight }}>
            <VideoTile
              stream={t.stream}
              label={t.label}
              avatarUrl={t.avatarUrl}
              avatarEmoji={t.avatarEmoji}
              mirrored={t.isLocal}
              muted={t.muted}
              badge={t.badge}
              speaking={t.speaking}
              fit="stage"
            />
          </div>
        ))}
      </div>
      {pageCount > 1 && (
        <nav aria-label="参会者分页" className="flex shrink-0 items-end gap-1" style={{ height: pagerHeight }}>
          <button type="button" aria-label="上一页" className="grid-page-button" disabled={page === 0} onClick={() => goTo(page - 1)}>
            <IconChevron size={18} className="rotate-90" />
          </button>
          <span className="min-w-16 text-center text-xs leading-9 tabular-nums text-[var(--text-dim)]" aria-live="polite" aria-atomic="true">
            第 {page + 1} / {pageCount} 页
          </span>
          <button type="button" aria-label="下一页" className="grid-page-button" disabled={page + 1 === pageCount} onClick={() => goTo(page + 1)}>
            <IconChevron size={18} className="-rotate-90" />
          </button>
        </nav>
      )}
    </div>
  )
}
