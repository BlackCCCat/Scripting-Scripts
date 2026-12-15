import { useEffect, useState } from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { processBundleId, type ProcessInfo } from "../../kit/processes"
import { processAppIndex } from "../remote/installer"
import { AppRowIcon, useAppIcons } from "./AppRowIcon"

export function useProcessIcons(session: DeviceSession, rows: ProcessInfo[]) {
  const icons = useAppIcons(session)
  const [index, setIndex] = useState<Map<string, string | null> | undefined>(undefined)
  const needsIndex = rows.some(row => row.isApplication && !row.bundleId)
  useEffect(() => {
    if (!needsIndex || index) return
    let active = true
    void processAppIndex(session).then(result => {
      if (active) setIndex(result)
    }).catch(() => {
      // Do not retry on every ranking or search change if the catalog is unavailable.
      if (active) setIndex(new Map())
    })
    return () => { active = false }
  }, [session, needsIndex, index])

  return (row: ProcessInfo) => {
    const id = processBundleId(row, index)
    return id ? <AppRowIcon key={id} icons={icons} id={id} size={32} /> : null
  }
}
