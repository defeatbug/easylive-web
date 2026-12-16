// 按舞台内容区而非浏览器宽度排版。打开聊天面板、出现提示条都会改变可用空间。
export function meetingGrid(width: number, height: number, count: number, anchor: number) {
  const gap = width < 640 ? 8 : 12
  const maxCols = width >= 840 ? 3 : width >= 500 ? 2 : 1
  // 先尝试不分页。只有装不下时才为翻页控件预留空间，再按剩余高度计算行数。
  const capacity = (h: number) => maxCols * Math.max(1, Math.min(3, Math.floor((h + gap) / (128 + gap))))
  const pagerHeight = count > capacity(height) ? 44 : 0
  const available = Math.max(0, height - pagerHeight)
  const pageSize = capacity(available)
  const pageCount = Math.max(1, Math.ceil(count / pageSize))
  const page = Math.max(0, Math.min(pageCount - 1, Math.floor(anchor / pageSize)))
  const start = page * pageSize
  const visible = Math.min(pageSize, count - start)

  // 在容得下的列数中选画面最大的排法，末页按实际人数重新排版。
  let columns = 1
  let tileWidth = 0
  for (let cols = 1; cols <= Math.min(maxCols, visible); cols++) {
    const rows = Math.ceil(visible / cols)
    if (rows > pageSize / maxCols) continue
    const w = (width - (cols - 1) * gap) / cols
    const h = (available - (rows - 1) * gap) / rows
    const size = Math.min(w, h * 16 / 9)
    if (size > tileWidth) {
      tileWidth = size
      columns = cols
    }
  }
  tileWidth = visible === 1 ? width : Math.floor(tileWidth)
  const tileHeight = visible === 1 ? available : Math.floor(tileWidth * 9 / 16)
  return { start, page, pageCount, pageSize, columns, tileWidth, tileHeight, gap, pagerHeight }
}
