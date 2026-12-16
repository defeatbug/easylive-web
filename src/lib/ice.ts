const FALLBACK_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.qq.com:3478' },
]

export interface IceConfig {
  servers: RTCIceServer[]
  /** 下次建连前检查。已选中的媒体线路无需为了换凭证而中断。 */
  refreshAt: number
  expiresAt: number
  warning?: string
}

interface ICEResponse {
  iceServers?: RTCIceServer[]
  turnEnabled?: boolean
  ttlSeconds?: number
}

export async function fetchICEServers(token: string | null, previous?: IceConfig): Promise<IceConfig> {
  const started = Date.now()
  try {
    const resp = await fetch('/ice', {
      cache: 'no-store',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      signal: AbortSignal.timeout(5000),
    })
    if (!resp.ok) throw new Error('ICE unavailable')
    const data = (await resp.json()) as ICEResponse
    const servers = (data.iceServers ?? []).filter(s => s?.urls?.length)
    if (data.turnEnabled && !servers.some(s => s.username && s.credential)) {
      throw new Error('Missing TURN credentials')
    }
    const ttlMs = data.turnEnabled ? (data.ttlSeconds || 3600) * 1000 : Infinity
    return {
      servers: servers.length ? servers : FALLBACK_ICE,
      refreshAt: started + ttlMs * 0.8,
      expiresAt: started + ttlMs,
    }
  } catch {
    const valid = previous && previous.expiresAt > Date.now()
    return {
      servers: valid ? previous.servers : FALLBACK_ICE,
      refreshAt: Math.min(Date.now() + 5000, valid ? previous.expiresAt : Infinity),
      expiresAt: valid ? previous.expiresAt : 0,
      warning: valid ? '未能更新媒体线路，暂用原配置' : '未能获取媒体线路，暂用默认 STUN，跨网音视频可能受限',
    }
  }
}
