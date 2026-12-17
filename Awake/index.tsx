import { Navigation, Script } from 'scripting'
import MacPanel from './views/mac/MacPanel'
import HomeView from './views/ios/HomeView'
import ChangelogSheet from './components/ChangelogSheet'
Navigation.present({
  element: <ChangelogSheet>{Device.isMac ? <MacPanel /> : <HomeView />}</ChangelogSheet>,
})
  .catch(console.error)
  .finally(() => Script.exit())
