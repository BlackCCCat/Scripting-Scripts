import { useEffect, useMemo } from "scripting"
import type { DeviceSession } from "rsd-sdk"
import type { IconFetcher } from "../../kit/cache"
import { useIconQueue } from "../../pages/AppRowIcon"
import { fetchAppIcons } from "../remote/springboard"

export { AppRowIcon } from "../../pages/AppRowIcon"

export function useAppIcons(session: DeviceSession) {
  const source = useMemo(() => {
    let stopped = false
    const fetch: IconFetcher = (ids, _, deliver) => fetchAppIcons(session, ids, () => stopped, deliver)
    return { fetch, stop: () => { stopped = true } }
  }, [session])
  useEffect(() => source.stop, [source])
  return useIconQueue(source.fetch)
}
