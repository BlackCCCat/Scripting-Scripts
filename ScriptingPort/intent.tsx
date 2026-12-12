import { Intent, Navigation, Script } from "scripting"
import { errorMessage } from "./errors"
import { MapScreen } from "./MapScreen"
import { importPoint } from "./locations"

async function main() {
  const input = Intent.urlsParameter?.find(value => value.trim())
    || Intent.textsParameter?.find(value => value.trim())
  if (!input) {
    Script.exit(Intent.text("请选择一条地图链接或带经纬度的文本。"))
    return
  }

  try {
    const point = await importPoint(input)
    await Navigation.present({ element: <MapScreen shared={point} />, modalPresentationStyle: "fullScreen" })
    Script.exit()
  } catch (error) {
    Script.exit(Intent.text(errorMessage(error)))
  }
}

void main()
