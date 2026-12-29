import { deviceLocks } from "./services/DeviceLocks"
import { Button, Image, MacMenuBar, MacMenuBarStatus, Script, useEffect } from "scripting"
import { browsers } from "./hooks/usePlayback"
import { checkAccess } from "./macos/Native"
import { panelHeight, preparePopover } from "./macos/Popover"
import { access } from "./macos/System"
import { mixer } from "./services/AudioMixer"
import { MixerView, prepareMixer } from "./views/MixerView"

let presenting = false
let mounted = false

function monitor() {
  if (mounted && !presenting && access.ready) {
    deviceLocks.start()
    browsers.start()
    mixer.background()
  }
}

function shutdown() {
  mounted = false
  browsers.stop()
  void mixer.shutdown()
}

async function presentMixer() {
  if (presenting) return
  presenting = true
  browsers.pause()
  try {
    const props = await prepareMixer()
    const rows = props.initialRows
    const warning = mixer.issue || !access.ready
    const height = panelHeight(rows, !!warning)
    const panel = access.ready ? preparePopover(height) : undefined
    try {
      await MacMenuBar.present(<MixerView compact {...props} panel={panel} />, {width: 352, height})
    } finally {
      panel?.dispose()
    }
  } finally {
    mixer.hide()
    presenting = false
    monitor()
  }
}

function Status() {
  useEffect(() => {
    mounted = true
    void checkAccess().then(monitor)
    return shutdown
  }, [])
  return <Button buttonStyle="plain" accessibilityLabel="AudioVolume"
    onHover={inside => browsers.hover(inside)}
    action={() => void presentMixer().catch(console.error)}>
    <Image systemName={Script.metadata.icon} />
  </Button>
}

Script.onError(shutdown)
MacMenuBarStatus.present(<Status />).catch(e => { shutdown(); console.error(e) })
