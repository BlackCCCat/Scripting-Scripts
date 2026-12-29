export type Sound = {level: number, muted: boolean}
export type Adjustment = Partial<Sound>

export type PrivacyPane = "Accessibility" | "Automation" | "ScreenCapture"

export type Browser = "Safari" | "Google Chrome"

export type Page = Sound & {
  browser: Browser
  win: number
  tab: number
  stamp: number
  title: string
  icon?: string
  playing: boolean
}

export type AudioProcess = {objectID: number, pid: number, hostBundle?: string, bundleIdentifier: string | null, name: string}

export type Source = {
  id: string
  name: string
  browser?: Browser
  ownerBundle?: string
  processes: AudioProcess[]
  inactive?: boolean
}

export type Candidate = {
  pid: number
  bundle: string
  name: string
  kind: "browser" | "state" | "document" | "boolean" | "toggle" | "accessibility"
  browser?: Browser
}

export type BrowserApp = Candidate & {browser: Browser}

export type Player = Candidate & {
  pages?: Page[]
  playing?: boolean
  error?: string
  pane?: PrivacyPane
  blocked?: boolean
  seenOutput?: boolean
  // A successful toggle is only a hint. Never use it as the AX precondition.
  intent?: {playing: boolean, stream?: string, at: number}
}

export type DisplayRow = Source & {pid: number, key: string, player?: Player, duplicate?: boolean}

export type Pending = {page?: string, playing: boolean}

export type Transport = {
  checking: boolean
  players: Player[]
  refresh: () => void
  pending: ReadonlyMap<number, Pending>
  playing: (player: Player) => boolean
  perform: (player: Player, page?: Page) => void
  error: string
  clear: () => void
}
