import { Navigation, Script } from "scripting"
import { mixer } from "./services/AudioMixer"
import { MixerView, prepareMixer } from "./views/MixerView"

Script.onError(() => void mixer.shutdown())

async function main() {
  try {
    const props = await prepareMixer()
    await Navigation.present({element: <MixerView {...props} />, width: 470, height: 490})
  } finally {
    await mixer.shutdown()
  }
}
main().catch(console.error).finally(() => Script.exit())
