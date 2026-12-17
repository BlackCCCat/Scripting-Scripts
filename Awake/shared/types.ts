export type Action = 'duration' | 'status' | 'idle' | 'screen' | 'stop' | 'on' | 'off'
export type State = {
  minutes: number
  legacy: boolean
  timer: string
  mode: string
  host: string
  lid: boolean
  service: string
  ready: boolean
  disabled: string
  ac: boolean
  battery: string
  remaining: number | null
  sources: SleepSource[]
}
export type SleepSource = {
  pid: number
  name: string
  sampledAt: number
  requests: string[]
}
