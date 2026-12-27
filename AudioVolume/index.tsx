import { Navigation, Script, Text } from "scripting"

async function main() {
  if (!Device.isMac) {
    await Navigation.present(<Text>请在 macOS 上使用 Scripting for Mac 运行 AudioVolume。</Text>)
    return
  }

  // Keep AppKit and Core Audio out of the iPhone and iPad startup path.
  const { mixer } = require("./services/AudioMixer") as typeof import("./services/AudioMixer")
  Script.onError(() => void mixer.shutdown())
  try {
    const { MixerView, prepareMixer } = require("./views/MixerView") as typeof import("./views/MixerView")
    const props = await prepareMixer()
    await Navigation.present({element: <MixerView {...props} />, width: 470, height: 490})
  } finally {
    await mixer.shutdown()
  }
}
main().catch(console.error).finally(() => Script.exit())
