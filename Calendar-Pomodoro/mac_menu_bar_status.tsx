import { Button, Image, MacMenuBar, MacMenuBarStatus } from "scripting"
import { CalendarTimerView } from "./components/CalendarTimerView"

function openTimer() {
  MacMenuBar.present(<CalendarTimerView />, { width: 420, height: 620 })
    .catch(console.error)
}

export default function Status() {
  return (
    <Button buttonStyle="plain" accessibilityLabel="日历番茄钟" action={openTimer}>
      <Image systemName="timer" />
    </Button>
  )
}

MacMenuBarStatus.present(<Status />).catch(console.error)
