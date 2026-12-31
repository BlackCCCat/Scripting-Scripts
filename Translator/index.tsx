import { Navigation, Script } from "scripting"

async function run() {
  if (Device.isMac && Script.env === "index") {
    try {
      const { runMacTranslator } = require("./macos/shortcuts") as typeof import("./macos/shortcuts")
      await runMacTranslator()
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
