import type { JoinRequest } from '../pages/JoinPage'

const SESSION_KEY = 'easylive.session'
export type SavedMeeting = JoinRequest & { accountId?: number }

export function loadSession(): SavedMeeting | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SavedMeeting>
    if (typeof parsed.roomId !== 'string' || !parsed.roomId || typeof parsed.displayName !== 'string' || !parsed.displayName) return null
    return {
      roomId: parsed.roomId, displayName: parsed.displayName,
      micId: parsed.micId, camId: parsed.camId,
      micOn: parsed.micOn ?? true, camOn: parsed.camOn ?? true,
      asAdmin: parsed.asAdmin ?? false,
      accountId: typeof parsed.accountId === 'number' ? parsed.accountId : undefined,
    }
  } catch {
    return null
  }
}

export function clearMeeting(roomId?: string) {
  try {
    sessionStorage.removeItem(SESSION_KEY)
    if (roomId) sessionStorage.removeItem(`easylive.resume.${roomId}`)
  } catch {
    // 隐私模式下存储可能不可用，当前 React 状态仍会清除
  }
}

export function saveMeeting({ previewStream: _preview, ...meeting }: SavedMeeting) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(meeting))
  } catch {
    // 存储不可用时仍允许入会。
  }
}

// 只更新当前标签页仍在进行的会议。离会后迟到的设备回调不能重建已清除的会话。
export function saveDeviceState(roomId: string, micOn: boolean, camOn: boolean) {
  const saved = loadSession()
  if (saved?.roomId === roomId) saveMeeting({ ...saved, micOn, camOn })
}
