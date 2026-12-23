import { Button, Image, MacMenuBar, MacMenuBarStatus, Script, useEffect } from "scripting"
import { panelHeight, preparePopover } from "./macos/Popover"
import { access } from "./macos/System"
import { mixer } from "./services/AudioMixer"
import { mixerRows, MixerView, prepareMixer } from "./views/MixerView"

let presenting = false

async function presentMixer() {
  if (presenting) return
  presenting = true
  try {
    const props = await prepareMixer()
    const rows = mixerRows(props.opening.players)
    const warning = mixer.notice || mixer.issue || !access.shell || !access.objc || props.opening.players.some(p => p.blocked)
    const height = panelHeight(rows, !!warning)
    const panel = access.objc ? preparePopover(height) : undefined
    try {
      await MacMenuBar.present(<MixerView compact {...props} panel={panel} />, {width: 352, height})
    } finally {
      panel?.dispose()
    }
  } finally {
    mixer.hide()
    presenting = false
  }
}

function Status() {
  useEffect(() => () => { void mixer.shutdown() }, [])
  return <Button buttonStyle="plain" accessibilityLabel="AudioVolume"
    action={() => void presentMixer().catch(console.error)}>
    <Image systemName={Script.metadata.icon} />
  </Button>
}

Script.onError(() => void mixer.shutdown())
MacMenuBarStatus.present(<Status />).catch(console.error)
