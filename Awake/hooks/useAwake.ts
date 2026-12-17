import {binding} from '../services/cloud'
import { resetRoute } from '../services/ssh'
import { useState, useEffect } from 'scripting'
import { publish } from '../services/pairing'
import { configured } from '../services/credentials'
import { execute } from '../services/power'
import { install } from '../helper/installer'
import type { Action, State } from '../shared/types'
import { REFRESH_INTERVAL } from '../shared/constants'
export function useAwake(changed?: () => void) {
  const [pairInfo, pairStatus] = useState('')
  const [s, set] = useState<State | null>(null),
    [busy, work] = useState(''),
    [err, error] = useState(''),
    [duration, choose] = useState(60)
  const [settings, edit] = useState(!Device.isMac && !configured() && !binding()),
    [confirm, ask] = useState(false)
  async function run(a: Action | 'install' = 'status', keep = false, next = duration) {
    if (busy) return
    work(a)
    error('')
    ask(false)
    try {
      if (a === 'install') {
        await install()
        a = 'status'
      }
      const data = await execute(a, next, keep)
      choose(data.minutes)
      void withAnimation(() => set(data))
      changed?.()
      if (Device.isMac && a === 'status')
        void publish()
          .then(() => pairStatus('已更新手机配对信息'))
          .catch((e) => pairStatus('手机配对：' + String(e)))
    } catch (e) {
      if (a !== 'install') set(null)
      error(String(e))
    } finally {
      work('')
    }
  }
  useEffect(() => {
    if (!settings) void run()
    return () => { if (!Device.isMac) resetRoute() }
  }, [])
  useEffect(() => {
    if (!s || busy || settings || confirm) return
    const t = setTimeout(() => {
      void run()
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
