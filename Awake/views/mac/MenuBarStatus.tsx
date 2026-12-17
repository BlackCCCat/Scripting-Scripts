import {listenCloud} from '../../services/cloud'
import {local} from '../../services/power'
import {command} from '../../helper/commands'
import { MacMenuBar, Image, Button, useState, useEffect } from 'scripting'
import MacPanel from './MacPanel'
import ChangelogSheet from '../../components/ChangelogSheet'
import { execute } from '../../services/power'
import { MENU_REFRESH_INTERVAL } from '../../shared/constants'
export default function MenuBarStatus() {
  const [icon, set] = useState('moon.stars')
  async function refresh() {
    try {
      const s = await execute()
      set(
        s.lid
          ? 'laptopcomputer'
          : s.mode === 'stop'
            ? 'moon.stars'
            : s.mode === 'screen'
              ? 'sun.max.fill'
              : 'cup.and.saucer.fill',
      )
    } catch {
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
      action={() => {
        MacMenuBar.present(
          <ChangelogSheet>
            <MacPanel compact changed={refresh} />
          </ChangelogSheet>,
          { width: 372, height: 540 },
        )
          .catch(console.error)
          .finally(refresh)
      }}
    >
      <Image systemName={icon} />
    </Button>
  )
}
