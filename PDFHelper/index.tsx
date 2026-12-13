import { Navigation, Script } from "scripting"
import { PDFHelperView } from "./components/PDFHelperView"
import { disposeThumbnails } from "./utils/preview"

async function run() {
  try {
    await Navigation.present({ element: <PDFHelperView /> })
  } finally {
    await disposeThumbnails()
    Script.exit()
  }
}

run()
