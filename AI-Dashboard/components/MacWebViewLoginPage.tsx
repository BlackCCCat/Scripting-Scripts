import { Button, Navigation, ScrollView, WebView, VStack, useEffect } from "scripting"
import { isNativeMac } from "../utils/platform"
import { localize } from "../utils/localization"

function MacWebViewLoginPage(props: { controller: WebViewController; title: string; url: string }) {
  const dismiss = Navigation.useDismiss()
  useEffect(() => {
    // Loading after the view is attached avoids the unavailable WebView host
    // error that can occur when a controller is loaded inside a nested sheet.
    void props.controller.loadURL(props.url)
  }, [props.controller, props.url])

  return (
    <ScrollView
      navigationTitle={props.title}
      toolbar={{ cancellationAction: <Button title={localize("关闭")} action={() => dismiss()} /> }}
    >
      <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <WebView controller={props.controller} frame={{ maxWidth: "infinity", minHeight: 520 }} />
      </VStack>
    </ScrollView>
  )
}

export async function presentLoginWebView(controller: WebViewController, title: string, url: string) {
  if (isNativeMac) {
    await Navigation.present({
      element: <MacWebViewLoginPage controller={controller} title={title} url={url} />,
      newWindow: true,
      width: 980,
      height: 720,
      modalPresentationStyle: "pageSheet",
    })
    return
  }
  await controller.present({ navigationTitle: title, fullscreen: false })
}
