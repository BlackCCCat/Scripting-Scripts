import { Navigation, Script } from "scripting"
import { AppRoot } from "./components/AppRoot"
import { readAppFullscreen } from "./utils/window_state"

const CAIS_APP_RESUME_HANDLER = "__CAIS_APP_RESUME_HANDLER__"

async function run() {
  if (Device.isMac) {
    try {
      await Navigation.present({ element: <AppRoot />, width: 880, height: 660 })
    } finally {
      Script.exit()
    }
    return
  }
  const fullscreen = readAppFullscreen(false)
  const removeResume = Script.onResume?.((details) => {
    const handler = (globalThis as any)[CAIS_APP_RESUME_HANDLER]
    if (typeof handler === "function") {
      handler(details)
    }
  })
  try {
    await Navigation.present({
      element: <AppRoot />,
      ...(fullscreen ? { modalPresentationStyle: "overFullScreen" as const } : {}),
    })
  } finally {
    removeResume?.()
    Script.exit()
  }
}

void run()
