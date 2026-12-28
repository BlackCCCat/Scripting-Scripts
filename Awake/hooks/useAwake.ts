import {deviceBinding, resetDevice} from '../services/remoteDevice'
import {binding} from '../services/cloud'
import { resetRoute } from '../services/ssh'
import { useState, useEffect } from 'scripting'
import { publish } from '../services/pairing'
import { configured } from '../services/credentials'
import { execute } from '../services/power'
import { install } from '../helper/installer'
import type { Action, State } from '../shared/types'
import { REFRESH_INTERVAL } from '../shared/constants'
let lastPair = ''
export function useAwake(changed?: (data: State) => void, initial?: State | null) {
  const [revision] = useState({ id: 0 })
  const [pairInfo, pairStatus] = useState(lastPair)
  const [s, set] = useState<State | null>(initial ?? null),
    [busy, work] = useState(''),
    [err, error] = useState(''),
    [duration, choose] = useState(initial?.minutes ?? 60)
  const [settings, edit] = useState(!Device.isMac && !configured() && !binding() && !deviceBinding()),
    [confirm, ask] = useState(false)
  async function run(a: Action | 'install' = 'status', keep = false, next = duration, silent = false) {
    if (busy) return
    const id = ++revision.id
    if (!silent) work(a)
    error('')
    ask(false)
    try {
      if (a === 'install') {
        await install()
        a = 'status'
      }
      const data = await execute(a, next, keep)
      if (id !== revision.id) return
      choose(data.minutes)
      if (silent) set(data)
      else void withAnimation(() => set(data))
      changed?.(data)
      if (Device.isMac && a === 'status')
        void publish()
          .then(() => pairStatus(lastPair = '已更新手机配对信息'))
          .catch((e) => pairStatus(lastPair = '手机配对：' + String(e)))
    } catch (e) {
      if (id !== revision.id) return
      if (!silent && a !== 'install') set(null)
      error(String(e))
    } finally {
      if (!silent) work('')
    }
  }
  useEffect(() => {
    if (!settings) void run('status', false, duration, !!initial)
    return () => { if (!Device.isMac) { resetDevice(); resetRoute() } }
  }, [])
  useEffect(() => {
    if (!s || busy || settings || confirm) return
    const t = setTimeout(() => {
      void run('status', false, duration, !!initial)
    }, REFRESH_INTERVAL)
    return () => clearTimeout(t)
  }, [s, busy, settings, confirm])
  return {
    s,
    busy,
    err,
    duration,
    settings,
    edit,
    ask,
    confirm,
    run,
    pairInfo,
    active: !!s && s.mode !== 'stop',
    clearError: () => error(''),
    saved: () => {
      edit(false)
      set(null)
      void run()
    },
  }
}
