import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { RoomClient, type RoomSnapshot } from '../lib/RoomClient'
import { fetchICEServers } from '../lib/ice'
import { saveDeviceState } from '../lib/meetingSession'
import { fetchToken } from '../lib/token'
import { buildConstraints, type DeviceSelection } from '../lib/devices'

const EMPTY: RoomSnapshot = {
  connection: 'idle',
  roomId: '',
  self: null,
  participants: [],
  tracks: [],
  remoteStreams: {},
  chat: [],
  speakers: [],
  hands: [],
  reactions: [],
  dataChannelReady: false,
  grants: null,
  notice: null,
  localStream: null,
  screenStream: null,
  micEnabled: true,
  camEnabled: true,
  virtualBackground: 'off',
  virtualBackgroundBusy: false,
  recording: { active: false },
  aiSummary: { active: false },
  aiAgent: { active: false, state: 'idle' },
  whiteboard: [],
  stats: null,
  error: null,
  reconnectAttempt: 0,
}

export interface JoinOptions {
  devices: DeviceSelection
  micOn: boolean
  camOn: boolean
  /** 会前页已经拿到的预览流：直接交接复用，不要停掉再重新申请（会撞设备释放竞态） */
  previewStream?: MediaStream | null
  /** 令牌身份；缺省用昵称（无鉴权模式下两者等价） */
  identity?: string
  /** 是否申请主持人权限。仅用于本地演示：生产环境应由登录系统决定，不能由前端申请 */
  asAdmin?: boolean
}

/**
 * 把 RoomClient 接到 React：客户端实例由 effect 创建/销毁，UI 只消费不可变快照。
 *
 * 注意：React 18+ StrictMode 在开发模式下会 effect 双调用（挂载→卸载→挂载），
 * 所以这里会看到一次"入会→离开→再入会"。生产构建只执行一次；这是有意的取舍——
 * WebRTC 生命周期放在 ref 里反而会掩盖资源泄漏。
 */
export function useRoom(active: boolean, roomId: string, displayName: string, join: JoinOptions) {
  const [client, setClient] = useState<RoomClient | null>(null)
  const [joinAttempt, setJoinAttempt] = useState(0)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const { devices, micOn, camOn, previewStream, identity, asAdmin } = join

  useEffect(() => {
    if (!active || !roomId || !displayName) return

    let cancelled = false
    let started = false
    let client: RoomClient | null = null

    // 关键：延后一拍再真正启动。
    //
    // React StrictMode 在开发模式下会「挂载 → 卸载 → 重新挂载」。如果不延后，
    // 第一个 RoomClient 会真的连上信令并接管会前页交接过来的预览流，紧接着被 leave() 销毁——
    // 那条流的轨道被 stop 掉，第二个 client 只能回退去重新申请设备，
    // 于是撞上"设备释放是异步的"竞态（表现就是自己的卡片不显示）。
    // 延后一拍后，首次挂载的启动会被 cleanup 直接取消，等于什么都没发生。
    const timer = window.setTimeout(() => {
      if (cancelled) return

      started = true
      void (async () => {
        // 首次入会失败需要从令牌申请开始重试，只有 joined 成功后才允许重试设备。
        setJoinError(null)
        setLocalError(null)
        try {
          const who = identity || displayName
          const request = { roomId, identity: who, name: displayName, roomAdmin: asAdmin }
          const tokenRes = await fetchToken(request)
          if (cancelled) return
          if (tokenRes.status === 'error') throw new Error(tokenRes.message)
          const token = tokenRes.status === 'ok' ? tokenRes.token : null
          const ice = await fetchICEServers(token)
          if (cancelled) return

          client = new RoomClient({
            roomId, displayName, micOn, camOn, token, ice,
            tokenExpiresAt: tokenRes.status === 'ok' ? tokenRes.expiresAt : undefined,
            renewToken: async () => {
              const renewed = await fetchToken(request)
              if (renewed.status === 'error') throw new Error(renewed.message)
              if (tokenRes.status !== 'ok' || renewed.status !== 'ok' || renewed.identity !== tokenRes.identity) {
                throw new Error('登录身份已变更，请重新入会')
              }
              return renewed
            },
            onDeviceChange: saveDeviceState,
          })
          await client.connect()
        } catch (e) {
          if (cancelled) return
          client?.leave()
          client = null
          previewStream?.getTracks().forEach((track) => track.stop())
          setJoinError(e instanceof Error ? e.message : String(e))
          return
        }
        if (cancelled) return
        setClient(client)
        try {
          await client.publishLocalMedia(buildConstraints(devices, { audio: true, video: true }), previewStream)
        } catch (e) {
          if (cancelled) return
          setLocalError(e instanceof Error ? e.message : String(e))
          // 即使设备不可用，也要为举手和表情协商数据通道。
          await client.ensureDataPlane()
        }
      })()
    }, 0)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      client?.leave()
      // 在令牌请求或连接阶段离开时，预览流还未交给 RoomClient。
      if (started && !client?.getSnapshot().localStream) previewStream?.getTracks().forEach((track) => track.stop())
      setClient(null)
    }
    // devices 是对象，用字段级依赖避免每次渲染都重连
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joinAttempt, active, roomId, displayName, devices.micId, devices.camId, micOn, camOn, previewStream, identity, asAdmin])

  /**
   * 重试打开设备。
   *
   * 为什么要有这层包装而不是让界面直接调 client：这个 hook 自己也会用 localError
   * 记住失败原因，而 client 的重试成功时并不知道要清它——结果就是"重试成功了，
   * 红字'Permission denied'还挂在那里"。新的一次尝试开始，旧错误就应当立即作废。
   */
  const retryMedia = useCallback(async () => {
    const c = client
    if (!c) return
    setLocalError(null)
    try {
      await c.retryLocalMedia()
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e))
    }
  }, [client])

  /** 重连信令（同样先清掉上一次的错误，避免成功后面板仍显示红字） */
  const retryConnect = useCallback(() => {
    setLocalError(null)
    if (client) client.retryConnect()
    else setJoinAttempt((attempt) => attempt + 1)
  }, [client])

  const subscribe = useCallback((cb: () => void) => (client ? client.subscribe(cb) : () => {}), [client])
  const getSnapshot = useCallback(() => (client ? client.getSnapshot() : EMPTY), [client])
  const current = useSyncExternalStore(subscribe, getSnapshot)
  const snapshot = client ? current : { ...EMPTY, micEnabled: micOn, camEnabled: camOn }

  const canRetryConnect = !!joinError || snapshot.connection === 'closed'
  return { client, snapshot, error: joinError ?? snapshot.error ?? localError, canRetryConnect, retryMedia, retryConnect }
}
