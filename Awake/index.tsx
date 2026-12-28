import { serveDevice } from './services/deviceReceiver'
import { Navigation, Script } from 'scripting'
import MacPanel from './views/mac/MacPanel'
import HomeView from './views/ios/HomeView'
import ChangelogSheet from './components/ChangelogSheet'
const incoming = Script.invocation?.source === 'remoteScript'
if (Device.isMac && typeof ScriptSession !== 'undefined' && typeof ScriptSession.serve === 'function') {
  serveDevice()
}
if (!incoming) Navigation.present({
  element: <ChangelogSheet>{Device.isMac ? <MacPanel /> : <HomeView />}</ChangelogSheet>,
})
  .catch(console.error)
  .finally(() => Script.exit())
