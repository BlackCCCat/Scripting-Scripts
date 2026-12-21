import { Button, Image, MacMenuBar, MacMenuBarStatus } from "scripting"
import { localize } from "./utils/localization"
import { MacMenuBarPanel, menuBarPanelHeight, readMenuBarData } from "./components/MacMenuBarPanel"

let panelPresenting = false

function StatusItem() {
  const openPanel = async () => {
    if (panelPresenting) return
    panelPresenting = true
    try {
      // Use the same fresh snapshot for sizing and the first render.
      const data = readMenuBarData()
      await MacMenuBar.present(<MacMenuBarPanel initialData={data} />, {
        width: 430,
        height: menuBarPanelHeight(data.accounts.length),
      })
    } finally {
      panelPresenting = false
    }
  }

  return (
    <Button
      buttonStyle="plain"
      accessibilityLabel={localize("AI 额度看板")}
      action={() => void openPanel().catch(console.error)}
    >
      <Image systemName="chart.bar.doc.horizontal.fill" />
    </Button>
  )
}

MacMenuBarStatus.present(<StatusItem />).catch(console.error)
