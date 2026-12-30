import { Navigation, Script } from "scripting"

async function run() {
  if (Device.isMac && Script.env === "index") {
    try {
      if (Script.queryParameters?.action === "translate" && (!Script.invocation || Script.invocation.source === "other")) {
        const startedAt = Date.now()
        const [grants, available] = await Promise.all([
          Script.requestAccess(["cRuntime", "objcRuntime"]),
          Navigation.getPanelAvailableSize(),
        ])
        const { presentSelectionTranslation } = require("./macos/SelectionPanel") as typeof import("./macos/SelectionPanel")
        await presentSelectionTranslation(startedAt, grants, available)
      } else {
        const { MacSettingsView } = require("./macos/MacSettingsView") as typeof import("./macos/MacSettingsView")
        await Navigation.present({ element: <MacSettingsView />, width: 620, height: 640 })
      }
    } finally {
      Script.exit()
    }
    return
  }

  const { TranslatorRootView } = require("./components/TranslatorRootView") as typeof import("./components/TranslatorRootView")
  const { PhotoTranslationView } = require("./components/PhotoTranslationView") as typeof import("./components/PhotoTranslationView")
  await Navigation.present({
    element: Script.env === "camera_control"
      ? <PhotoTranslationView initialBatch={Script.cameraControlParameter} startInCamera={!Script.cameraControlParameter} />
      : <TranslatorRootView />,
    modalPresentationStyle: "overFullScreen",
  })

  Script.exit()
}

void run()
