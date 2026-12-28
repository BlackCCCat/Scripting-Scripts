import { deviceIcon } from './remoteDevice'
import { currentRoute } from './power'
import { iconCommand } from '../helper/appIcons'
import { local } from './power'
import { remote } from './ssh'
import type { SleepSource } from '../shared/types'

type Entry = { time: number; png: string }
type Cache = Record<string, Entry>
const key = 'awake.icons.v1'
export type Icons = Record<number, UIImage>

export async function iconsFor(host: string, sources: SleepSource[], dark: boolean) {
  const cache = Storage.get<Cache>(key) ?? {}
  const prefix = JSON.stringify([host, dark])
  const id = (s: SleepSource) => prefix + JSON.stringify([s.name, s.pid])
  const generic = prefix + ':exec'
  const now = Date.now()
  const missing = sources.filter(s => !cache[id(s)] || now - cache[id(s)].time > 3600000)
  const updated: Cache = {}
  const viaDevice = !Device.isMac && currentRoute() === 'RemoteDevice'
  const batch = viaDevice ? 1 : 6
  for (let i = 0; i < missing.length && (Device.isMac || currentRoute() !== 'iCloud'); i += batch) {
    const group = missing.slice(i, i + batch)
    const cmd = iconCommand(group.map(s => s.pid), dark)
    try {
      const output = await (Device.isMac ? local(cmd) : viaDevice ? deviceIcon(group[0].pid,dark) : remote(cmd))
      const data = JSON.parse(output.split('\n').find(line => line.trim().startsWith('{')) || '{}')
      if (!data.exec?.startsWith('iVBOR')) break
      updated[generic] = { time: now, png: data.exec }
      for (const source of group) {
        const png = data.apps?.[source.pid]
        updated[id(source)] = { time: now, png: png?.startsWith('iVBOR') ? png : '' }
      }
    } catch { break } // 图标不可用时不影响电源控制
  }
  if (Object.keys(updated).length) {
    Object.assign(cache, Storage.get<Cache>(key) ?? {}, updated)
    const keys = Object.keys(cache).sort((a, b) => cache[b].time - cache[a].time)
    for (const k of keys.slice(64)) delete cache[k]
    Storage.set(key, cache)
  }
  const images: Icons = {}
  const fallback = cache[generic]?.png && UIImage.fromBase64String(cache[generic].png)
  for (const source of sources) {
    const png = cache[id(source)]?.png
    const image = (png && UIImage.fromBase64String(png)) || fallback
    if (image) images[source.pid] = image
  }
  return images
}
