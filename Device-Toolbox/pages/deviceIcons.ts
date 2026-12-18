import { type IconFetcher, iconCacheGeneration, loadIconImages } from "../kit/cache"
import { deviceHub } from "../kit/hub"
import { readIcons } from "../kit/services"
import { withKeepAlive } from "../utils/keepalive"

export const fetchDeviceIcons: IconFetcher = async (ids, progress, batch) => {
  // 图片请求不能在用户手动断开后重新拉起 Loopback。
  const session = deviceHub.current
  return session ? readIcons(session, ids, progress, batch) : new Map()
}

// 主屏整理、导出及手动刷新需要全量图标。短批次限制临时 PNG 占用，也让其他服务有机会使用连接。
export async function loadAllIcons(
  ids: string[], show: (images: Map<string, UIImage>) => void,
  report: (done: number) => void, cancelled: () => boolean, refresh = false,
) {
  if (!ids.length || cancelled()) return
  const generation = iconCacheGeneration()
  const stopped = () => cancelled() || generation !== iconCacheGeneration()
  await withKeepAlive(refresh ? "apps-icons" : "home-icons", async () => {
    let images = new Map<string, UIImage>()
    let last = 0
    const flush = (done: number) => {
      if (stopped()) return
      if (images.size) {
        show(images)
        images = new Map()
      }
      if (done < ids.length) report(done)
      last = Date.now()
    }
    try {
      for (let i = 0; i < ids.length && !stopped(); i += 32) {
        const part = ids.slice(i, i + 32)
        let loaded = 0
        await loadIconImages(part, fetchDeviceIcons, batch => {
          for (const [id, image] of batch) images.set(id, image)
          loaded += batch.size
          if (Date.now() - last >= 300) flush(i + loaded)
        }, refresh)
        if (Date.now() - last >= 300) flush(i + part.length)
      }
    } finally {
      flush(ids.length)
    }
  })
}
