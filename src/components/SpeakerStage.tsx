import { PinOff } from 'lucide-react'
import type { Tile } from './MeetingGrid'
import { VideoTile } from './VideoTile'

interface SpeakerStageProps {
  active: Tile
  tiles: Tile[]
  pinned: boolean
  onPin: (key?: string) => void
}

export function SpeakerStage({ active, tiles, pinned, onPin }: SpeakerStageProps) {
  const others = tiles.filter(tile => tile.key !== active.key)
  return (
    <div className="speaker-stage">
      <SpeakerVideo tile={active} onPin={pinned ? undefined : () => onPin(active.key)} />
      {pinned && (
        <button type="button" className="speaker-follow" onClick={() => onPin()}>
          <PinOff size={16} />跟随发言人
        </button>
      )}
      {others.length > 0 && (
        <aside className="speaker-rail" aria-label="其他参会者">
          {others.map(tile => (
            <button
              type="button"
              key={tile.key}
              title={`固定 ${tile.label} 的画面`}
              aria-label={`固定 ${tile.label} 的画面`}
              className={tile.speaking ? 'is-speaking' : tile.stream && !tile.badge && !tile.muted ? 'quiet-video' : undefined}
              onClick={() => onPin(tile.key)}
            >
              <SpeakerVideo tile={tile} thumbnail />
            </button>
          ))}
        </aside>
      )}
    </div>
  )
}

function SpeakerVideo({ tile, thumbnail, onPin }: { tile: Tile; thumbnail?: boolean; onPin?: () => void }) {
  return (
    <VideoTile
      fit="stage"
      thumbnail={thumbnail}
      onPin={onPin}
      tileId={tile.key}
      stream={tile.stream}
      label={tile.label}
      avatarUrl={tile.avatarUrl}
      avatarEmoji={tile.avatarEmoji}
      mirrored={tile.isLocal}
      muted={tile.muted}
      badge={tile.badge}
      speaking={tile.speaking}
    />
  )
}
