import { MacMenuBar, Script } from "scripting"
import { CalendarTimerView } from "./components/CalendarTimerView"

async function run() {
  await MacMenuBar.present(<CalendarTimerView />, { width: 420, height: 620 })
  Script.exit()
}

run().catch((error) => {
  console.error("无法打开日历番茄钟菜单栏：", error)
  Script.exit()
})
