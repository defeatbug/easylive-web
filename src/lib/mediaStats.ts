export interface MediaRoute {
  state: RTCPeerConnectionState
  local: string
  remote: string
  protocol: string
  rttMs?: number
}

/** BUNDLE 下每条连接只有一条实际传输路径。候选列表本身不说明哪条正在收发。 */
export function selectedRoute(reports: RTCStatsReport, state: RTCPeerConnectionState): MediaRoute {
  let selectedId: string | undefined
  let nominatedId: string | undefined
  reports.forEach(s => {
    if (s.type === 'transport' && s.selectedCandidatePairId) selectedId = s.selectedCandidatePairId
    if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') nominatedId = s.id
  })
  const pair = reports.get(selectedId ?? nominatedId ?? '')
  const local = reports.get(pair?.localCandidateId)
  const remote = reports.get(pair?.remoteCandidateId)
  return {
    state,
    local: local?.candidateType ?? '',
    remote: remote?.candidateType ?? '',
    protocol: (local?.relayProtocol || local?.protocol || remote?.protocol || '').toUpperCase(),
    rttMs: typeof pair?.currentRoundTripTime === 'number' ? pair.currentRoundTripTime * 1000 : undefined,
  }
}

export function routeType(route: MediaRoute): string {
  if (route.state !== 'connected') return ''
  if (route.local === 'relay' || route.remote === 'relay') return 'relay'
  return route.local || route.remote
}

const states = {
  new: '等待媒体', connecting: '连接中', disconnected: '已断开',
  failed: '连接失败', closed: '已关闭', connected: '已连接',
}

export function routeLabel(route: MediaRoute): string {
  const type = routeType(route)
  if (!type) return states[route.state]
  const label = type === 'relay' ? 'TURN 中继' : '直连'
  return [label, route.protocol].filter(Boolean).join(' · ')
}

/** 只在前台、对端有未静音摄像头时采样。静止的屏幕共享不应触发黑屏告警。 */
export class VideoMonitor {
  private last?: { frames: number; bytes: number; at: number }

  observe(active: boolean, frames: number | undefined, bytes: number, now: number): string | undefined {
    if (!active) {
      this.last = undefined
      return
    }
    const last = this.last
    if (!last || frames === undefined || frames !== last.frames || bytes < last.bytes) {
      this.last = { frames: frames ?? 0, bytes, at: now }
      return
    }
    if (now - last.at < 8000) return
    return bytes > last.bytes ? '收到视频数据，但画面未解码' : '已连接，但没有收到新的视频数据'
  }
}
