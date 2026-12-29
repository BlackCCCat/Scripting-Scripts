// App 首页 Tab 入口：该文件必须位于脚本根目录，且默认导出函数组件。
// 首页由脚本提供导航栈，子页面沿用系统返回按钮。
import { NamespaceReader, NavigationStack } from "scripting"
import { CalendarTimerView } from "./components/CalendarTimerView"

export default function HomeScreenDefaultUI() {
  return (
    <NamespaceReader>
      {(namespace) => (
        <NavigationStack>
          <CalendarTimerView homeScreenMode zoomNamespace={namespace} />
        </NavigationStack>
      )}
    </NamespaceReader>
  )
}
