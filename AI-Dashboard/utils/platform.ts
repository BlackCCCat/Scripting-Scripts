import { Device } from "scripting"

/** Native desktop host check. iOS and iPadOS keep the existing layouts. */
export const isNativeMac = Boolean((Device as unknown as { isMac?: boolean }).isMac)
