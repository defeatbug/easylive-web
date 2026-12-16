import assert from 'node:assert/strict'
import { test } from 'node:test'
import { routeLabel, routeType, selectedRoute, VideoMonitor } from '../src/lib/mediaStats.ts'
import { evaluateQuality } from '../src/lib/quality.ts'
import { fetchICEServers } from '../src/lib/ice.ts'

const report = (...rows) => new Map(rows.map(row => [row.id, row]))
const pair = {
  id: 'selected', type: 'candidate-pair', localCandidateId: 'local', remoteCandidateId: 'remote',
  state: 'succeeded', currentRoundTripTime: 0.027,
}
const local = { id: 'local', type: 'local-candidate', candidateType: 'host', protocol: 'udp' }
const unused = { id: 'unused', type: 'local-candidate', candidateType: 'relay', relayProtocol: 'tcp' }

test('优先按 transport 选择实际线路，忽略未选中的中继和过期提名', () => {
  const route = selectedRoute(report(
    { id: 'data', type: 'transport', selectedCandidatePairId: 'selected' }, pair, local, unused,
    { ...pair, id: 'old', nominated: true, localCandidateId: unused.id, currentRoundTripTime: 1 },
  ), 'connected')
  assert.equal(routeLabel(route), '直连 · UDP')
  assert.equal(route.rttMs, 27)
  assert.equal(routeType(route), 'host')
})

test('没有 transport 时只接受提名且成功的候选对，识别两端的中继', () => {
  const nominated = { ...pair, nominated: true }
  const remote = { id: 'remote', type: 'remote-candidate', candidateType: 'relay' }
  assert.equal(routeType(selectedRoute(report(pair, local), 'connected')), '')
  assert.equal(routeType(selectedRoute(report({ ...nominated, state: 'failed' }, local), 'connected')), '')
  assert.equal(routeType(selectedRoute(report(nominated, local, remote), 'connected')), 'relay')
  const viaTurn = selectedRoute(report(nominated, { ...local, candidateType: 'relay', relayProtocol: 'tcp' }), 'connected')
  assert.equal(routeLabel(viaTurn), 'TURN 中继 · TCP')
})

test('无测量值或线路中断时不显示优秀，单人等待订阅可正常评分', () => {
  const up = selectedRoute(report({ ...pair, nominated: true }, local), 'connected')
  const idle = selectedRoute(report(), 'new')
  const stats = { uplink: up, downlink: idle, rttMs: 27, lossRate: 0, jitterMs: 0 }
  assert.equal(evaluateQuality(stats).level, 'excellent')
  assert.equal(evaluateQuality({ ...stats, uplink: idle }).level, 'unknown')
  assert.equal(evaluateQuality({ ...stats, downlink: { ...up, state: 'disconnected' } }).level, 'unknown')
  assert.equal(evaluateQuality({ ...stats, mediaIssue: '连接失败' }).level, 'poor')
})

test('区分持续未收包和有包未解码，正常解码、后台和摄像头关闭都重置告警', () => {
  const monitor = new VideoMonitor()
  assert.equal(monitor.observe(true, 10, 100, 0), undefined)
  assert.equal(monitor.observe(true, 10, 100, 7999), undefined)
  assert.match(monitor.observe(true, 10, 100, 8000), /没有收到/)
  assert.match(monitor.observe(true, 10, 200, 9000), /未解码/)
  assert.equal(monitor.observe(true, 12, 300, 10000), undefined)
  assert.equal(monitor.observe(false, 12, 300, 20000), undefined)
  assert.equal(monitor.observe(true, 12, 300, 30000), undefined)
  assert.equal(monitor.observe(true, undefined, 300, 40000), undefined)
})

test('通过请求头携带入会令牌，按有效期提前更新，失败时只复用未过期配置', async t => {
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const servers = [{ urls: ['turn:example.com'], username: 'test', credential: 'temporary' }]
  const request = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/ice')
    assert.equal(init.headers.Authorization, 'Bearer jwt')
    assert.equal(init.cache, 'no-store')
    return Response.json({ turnEnabled: true, ttlSeconds: 10, iceServers: servers })
  })
  const initial = await fetchICEServers('jwt')
  assert.deepEqual(initial.servers, servers)
  assert.equal(initial.refreshAt, 9000)
  request.mock.mockImplementation(async () => new Response('', { status: 401 }))
  now = 9500
  const cached = await fetchICEServers('jwt', initial)
  assert.deepEqual(cached.servers, servers)
  assert(cached.refreshAt <= initial.expiresAt)
  now = 11000
  const fallback = await fetchICEServers('jwt', cached)
  assert(fallback.warning)
  assert(fallback.servers.every(s => !s.credential))
})
