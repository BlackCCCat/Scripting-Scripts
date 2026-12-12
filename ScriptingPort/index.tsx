import { Navigation, Script } from "scripting"
import { MapScreen } from "./MapScreen"

async function main() {
  try {
    await Navigation.present({ element: <MapScreen />, modalPresentationStyle: "fullScreen" })
  } finally {
    Script.exit()
  }
}

void main()
