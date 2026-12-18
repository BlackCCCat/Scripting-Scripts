import { VStack, useEffect, useMemo, useState } from "scripting"
import { type IconFetcher, loadIconImages } from "../kit/cache"
import { AppIcon } from "./AppIcon"

type Receiver = (image: UIImage) => void

// 同屏请求合批，滚出屏幕的行退出队列。图片就绪时只更新订阅它的行。
function createQueue(fetch: IconFetcher) {
  const visible = new Map<string, Set<Receiver>>()
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let stopped = false

  function schedule() {
    if (!busy && !stopped && pending.size && timer === undefined) timer = setTimeout(load, 32)
  }

  function show(images: Map<string, UIImage>) {
    for (const [id, image] of images) visible.get(id)?.forEach(receive => receive(image))
  }

  async function load() {
    timer = undefined
    if (stopped || !pending.size) return
    busy = true
    const ids = [...pending].slice(0, 16)
    try {
      await loadIconImages(ids, fetch, show)
    } catch {
      // 图标不可用时保留占位，列表操作不受影响。
    } finally {
      for (const id of ids) pending.delete(id)
      busy = false
      schedule()
    }
  }

  return {
    show,
    watch(id: string, callback: Receiver) {
      const listeners = visible.get(id) ?? new Set<Receiver>()
      listeners.add(callback)
      visible.set(id, listeners)
      pending.add(id)
      schedule()
      return () => {
        listeners.delete(callback)
        if (!listeners.size) {
          visible.delete(id)
          pending.delete(id)
        }
      }
    },
    stop() {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
      visible.clear()
      pending.clear()
    },
  }
}

export type IconQueue = ReturnType<typeof createQueue>

export function useIconQueue(fetch: IconFetcher) {
  const icons = useMemo(() => createQueue(fetch), [fetch])
  useEffect(() => () => icons.stop(), [icons])
  return icons
}

export function AppRowIcon({ icons, id, size = 38 }: { icons: IconQueue; id: string; size?: number }) {
  const [visible, setVisible] = useState(false)
  const [image, setImage] = useState<UIImage | undefined>(undefined)
  useEffect(() => {
    if (!visible) return
    return icons.watch(id, setImage)
  }, [icons, id, visible])
  return (
    <VStack onAppear={() => setVisible(true)} onDisappear={() => { setVisible(false); setImage(undefined) }}>
      <AppIcon icon={image} size={size} />
    </VStack>
  )
}
