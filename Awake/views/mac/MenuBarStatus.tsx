import {listenCloud} from '../../services/cloud'
import {local} from '../../services/power'
import {command} from '../../helper/commands'
import { MacMenuBar, Image, Button, useState, useEffect } from 'scripting'
import MacPanel from './MacPanel'
import ChangelogSheet from '../../components/ChangelogSheet'
import { execute } from '../../services/power'
import { MENU_REFRESH_INTERVAL } from '../../shared/constants'
import type { State } from '../../shared/types'

export default function MenuBarStatus() {
  const [icon, set] = useState('moon.stars')
  const [snapshot, remember] = useState<State | null>(null)
  function update(s: State) {
      remember(s)
      set(
        s.lid
          ? 'laptopcomputer'
          : s.mode === 'stop'
            ? 'moon.stars'
            : s.mode === 'screen'
              ? 'sun.max.fill'
              : 'cup.and.saucer.fill',
      )
  }
  async function refresh() {
    try {
      update(await execute())
    } catch {
      remember(null)
      set('exclamationmark.circle')
    }
  }
  useEffect(() => {
    void refresh()
    const t = setInterval(refresh, MENU_REFRESH_INTERVAL)
    const stop = listenCloud((action,n,keep)=>local(command(action,n,keep)),refresh)
    return () => {stop();clearInterval(t)}
  }, [])
  return (
    <Button
      accessibilityLabel="Awake 唤醒控制"
      buttonStyle="plain"
      action={async () => {
        // 冷启动先读一次，避免弹窗先显示空状态再整体展开。
        const initial = snapshot ?? await execute().catch(() => null)
        if (initial && !snapshot) update(initial)
        MacMenuBar.present(
          <ChangelogSheet>
            <MacPanel compact initial={initial} changed={update} />
          </ChangelogSheet>,
          { width: 372, height: 540 },
        )
          .catch(console.error)

      }}
    >
      <Image systemName={icon} />
    </Button>
  )
}
