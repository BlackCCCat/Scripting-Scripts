import { NamespaceReader, NavigationStack } from "scripting"
import { AppRoot } from "./components/AppRoot"

export default function HomeScreenView() {
  if (Device.isMac) return <NavigationStack><AppRoot mode="home" /></NavigationStack>
  return (
    <NamespaceReader>
      {(namespace) => (
        <NavigationStack>
          <AppRoot mode="home" zoomNamespace={namespace} />
        </NavigationStack>
      )}
    </NamespaceReader>
  )
}
