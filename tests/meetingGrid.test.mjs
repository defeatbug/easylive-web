import assert from 'node:assert/strict'
import { test } from 'node:test'
import { meetingGrid } from '../src/lib/meetingGrid.ts'

test('单人铺满舞台，九人以内桌面无分页', () => {
  const single = meetingGrid(1248, 630, 1, 0)
  assert.deepEqual([single.tileWidth, single.tileHeight, single.pagerHeight], [1248, 630, 0])
  const grid = meetingGrid(1248, 630, 9, 0)
  assert.deepEqual([grid.columns, grid.pageCount, grid.pagerHeight], [3, 1, 0])
})

test('按可用空间调整每页人数，切换横竖屏后仍能看到选中的成员', () => {
  for (const [width, height, capacity] of [[1248, 630, 9], [672, 598, 6], [370, 691, 3], [812, 220, 2]]) {
    const grid = meetingGrid(width, height, 11, 9)
    assert.equal(grid.pageSize, capacity)
    assert.ok(grid.start <= 9 && grid.start + grid.pageSize > 9)
  }
})

test('末页按实际人数排版，离会或空列表不产生负页码和空白末页', () => {
  const last = meetingGrid(1248, 630, 10, 9)
  assert.equal(last.start, 9)
  assert.equal(last.tileWidth, 1248)
  assert.equal(last.tileHeight + last.pagerHeight, 630)
  for (const count of [9, 1, 0]) {
    const grid = meetingGrid(1248, 630, count, 9)
    assert.deepEqual([grid.start, grid.page, grid.pagerHeight], [0, 0, 0])
  }
})

test('跨过宽高断点时每人恰好出现一次，所有行列、间距和翻页栏都放得下', () => {
  for (const width of [300, 499, 500, 639, 640, 839, 840, 1248]) {
    for (const height of [150, 263, 264, 308, 400, 408, 451, 452, 680]) {
      for (let count = 1; count <= 32; count++) {
        const seen = []
        for (let anchor = 0; anchor < count;) {
          const g = meetingGrid(width, height, count, anchor)
          assert.ok(g.pageSize > 0 && g.pageSize <= 9)
          assert.ok(g.tileWidth > 0 && g.tileHeight > 0)
          const visible = Math.min(count - g.start, g.pageSize)
          const rows = Math.ceil(visible / g.columns)
          assert.ok(g.columns * g.tileWidth + (g.columns - 1) * g.gap <= width)
          assert.ok(rows * g.tileHeight + (rows - 1) * g.gap + g.pagerHeight <= height)
          for (let i = 0; i < visible; i++) seen.push(g.start + i)
          anchor += g.pageSize
        }
        assert.deepEqual(seen, Array.from({ length: count }, (_, i) => i))
      }
    }
  }
})
