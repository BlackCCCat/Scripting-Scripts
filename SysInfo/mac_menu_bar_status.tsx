import { Button, Image, MacMenuBar, MacMenuBarStatus } from "scripting"
import { Monitor } from "./monitor"
import { MenuDashboard } from "./ui/MenuDashboard"

let presenting = false

async function showDashboard() {
  if (presenting) return
  const monitor = new Monitor()
  presenting = true
  try {
    await MacMenuBar.present(<MenuDashboard monitor={monitor} />, { width: 440, height: 700 })
  } finally {
    // The status item stays mounted after its popover is dismissed.
    monitor.stop()
    presenting = false
  }
}

function Status() {
  return (
    <Button
      buttonStyle="plain"
      accessibilityLabel="SysInfo"
      action={() => void showDashboard().catch(console.error)}
    >
      <Image systemName="gauge.with.dots.needle.67percent" />
    </Button>
  )
}

MacMenuBarStatus.present(<Status />).catch(console.error)
