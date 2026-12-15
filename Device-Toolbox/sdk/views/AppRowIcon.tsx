import { VStack, useEffect, useMemo, useState } from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { loadIconsWithCache } from "../../kit/cache"
import { AppIcon, toImages } from "../../pages/AppIcon"
import { fetchAppIcons } from "../remote/springboard"

// Collect visible rows into serial batches. Offscreen rows drop out of the
// queue, and an image arriving only redraws its own row.
function createIcons(session: DeviceSession) {
  const ready = new Map<string, UIImage>()
  const pending = new Map<string, Set<(icon: UIImage) => void>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let stopped = false

  function schedule() {
    if (!busy && !stopped && pending.size && timer === undefined) timer = setTimeout(load, 32)
  }

  async function load() {
    timer = undefined
    if (stopped || !pending.size) return
    busy = true
    const ids = [...pending.keys()].slice(0, 16)
    const show = (batch: Map<string, Uint8Array>) => {
      if (stopped) return
      for (const [id, image] of toImages(batch)) {
        if (ready.size >= 96) ready.delete(ready.keys().next().value!)
        ready.set(id, image)
        pending.get(id)?.forEach(receive => receive(image))
      }
    }
    try {
      await loadIconsWithCache(ids,
        (missing, _, deliver) => {
          const visible = missing.filter(id => pending.has(id))
          return visible.length ? fetchAppIcons(session, visible, () => stopped, deliver) : Promise.resolve(new Map())
        },
        { onCached: show, onFetched: show })
    } catch {
      // Keep rows selectable when SpringBoard cannot supply an icon.
    } finally {
      for (const id of ids) pending.delete(id)
      busy = false
      schedule()
    }
  }

  return {
    watch(id: string, callback: (image: UIImage) => void) {
      const image = ready.get(id)
      if (image) callback(image)
      else {
        const listeners = pending.get(id) ?? new Set<(icon: UIImage) => void>()
        listeners.add(callback)
        pending.set(id, listeners)
        schedule()
      }
      return () => {
        const listeners = pending.get(id)
        if (listeners?.delete(callback) && !listeners.size) pending.delete(id)
      }
    },
    stop() {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
      ready.clear()
      pending.clear()
    },
  }
}

export function useAppIcons(session: DeviceSession) {
  const icons = useMemo(() => createIcons(session), [session])
  useEffect(() => () => icons.stop(), [icons])
  return icons
}

export function AppRowIcon({ icons, id, size = 38 }: { icons: ReturnType<typeof createIcons>; id: string; size?: number }) {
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
