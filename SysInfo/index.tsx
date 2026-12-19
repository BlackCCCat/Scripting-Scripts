import { Navigation, Script, Text } from "scripting"
import { Monitor } from "./monitor"
import { Dashboard } from "./ui/Dashboard"

async function main() {
  let monitor: Monitor | undefined
  try {
    if (!Device.isMac) {
      await Navigation.present(<Text>SysInfo 需要在原生 Scripting for Mac 中运行。</Text>)
      return
    }
    monitor = new Monitor()
    await Navigation.present({ element: <Dashboard monitor={monitor} />, width: 1000, height: 740 })
  } finally {
    // Closing a Mac window can resolve present before the component unmounts.
    monitor?.stop()
    Script.exit()
  }
}

void main()
