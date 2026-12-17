import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Tile } from '../components/MeetingGrid'
import type { SpeakerInfo } from '../lib/protocol'

// 包含手机横屏。桌面打开聊天导致舞台变窄时，不应触发手机布局。
const phone = window.matchMedia('(max-width: 800px), (max-width: 960px) and (max-height: 500px)')
function observePhone(notify: () => void) {
  phone.addEventListener('change', notify)
  return () => phone.removeEventListener('change', notify)
}

export function useMeetingLayout(tiles: Tile[], speakers: SpeakerInfo[]) {
  const mobile = useSyncExternalStore(observePhone, () => phone.matches)
  const [phoneGallery, setPhoneGallery] = useState(false)
  const [desktopGallery, setDesktopGallery] = useState(false)
  const [pinnedKey, setPinnedKey] = useState<string>()
  const pinned = tiles.find(t => t.key === pinnedKey)
  useEffect(() => {
    if (!pinned) setPinnedKey(undefined)
  }, [pinned])
  const [lastSpeaker, setLastSpeaker] = useState<string>()
  const guests = tiles.filter(t => !t.screen && !t.isLocal && !t.avatarEmoji)
  const speaking = speakers.find(s => guests.some(t => t.owner === s.participantId))?.participantId

  // 短促的声音不抢镜。安静时保持上一个发言人，离会时优先补上有视频的成员。
  useEffect(() => {
    if (!speaking || speaking === lastSpeaker) return
    const timer = window.setTimeout(() => setLastSpeaker(speaking), 650)
    return () => window.clearTimeout(timer)
  }, [speaking, lastSpeaker])

  const speaker = guests.find(t => t.owner === lastSpeaker)
    ?? guests.find(t => t.stream)
    ?? guests[0]
    ?? tiles.find(t => t.isLocal && !t.screen)
  return {
    mobile,
    speaker: mobile ? speaker : pinned ?? speaker,
    pinned: !!pinned,
    setPinnedKey,
    gallery: mobile ? phoneGallery : desktopGallery,
    setGallery: mobile ? setPhoneGallery : setDesktopGallery,
  }
}
