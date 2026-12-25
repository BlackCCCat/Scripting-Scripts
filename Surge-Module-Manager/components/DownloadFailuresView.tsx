import { Button, Group, HStack, List, NavigationStack, ProgressView, Section, Spacer, Text, VStack } from "scripting"
import { downloadFailureKey, type DownloadFailure } from "../utils/download_failures"
import type { ModuleInfo } from "../utils/storage"

async function openDownloadLink(link: string) {
  HapticFeedback.mediumImpact()
  try {
    const url = new URL(link.trim())
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("只支持打开 HTTP 或 HTTPS 下载链接")
    }
    await Safari.present(url.href, false)
  } catch (error) {
    await Dialog.alert({
      title: "无法打开链接",
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

export function DownloadFailuresView(props: {
  failures: DownloadFailure[]
  busy: boolean
  progress: number | null
  status: string
  onClose: () => void
  onRetry: (modules: ModuleInfo[]) => void
  onCopyLink: (module: ModuleInfo) => void
  onCopyDetails: () => void
  onRemove: (module: ModuleInfo) => void
  onDelete: (module: ModuleInfo) => void
}) {
  return (
    <NavigationStack>
      <List
        navigationTitle="下载失败"
        navigationBarTitleDisplayMode="inline"
        listStyle="insetGroup"
        toolbar={{
          topBarLeading: <Button title="关闭" action={props.onClose} />,
          topBarTrailing: (
            <Button title="全部重试" disabled={props.busy || !props.failures.length}
              action={() => props.onRetry(props.failures.map(item => item.module))} />
          ),
        }}
      >
        {props.busy ? (
          <Section>
            <Text>{props.status}</Text>
            {props.progress !== null ? <ProgressView value={props.progress} total={1} /> : null}
          </Section>
        ) : null}
        <Section
          header={<Text>失败模块（{props.failures.length}）</Text>}
          footer={props.failures.length ? <Text>左滑可删除本地模块，未保存的条目只能移出列表。</Text> : undefined}
        >
          {props.failures.length ? props.failures.map(({ module, reason }) => (
            <HStack key={downloadFailureKey(module)} spacing={12}
              contextMenu={{
                menuItems: (
                  <Group>
                    <Button title="打开链接" systemImage="safari" action={() => void openDownloadLink(module.link)} />
                    <Button title="复制下载链接" systemImage="doc.on.doc" action={() => props.onCopyLink(module)} />
                    <Button title="移出失败列表" systemImage="minus.circle"
                      action={() => props.onRemove(module)} disabled={props.busy} />
                  </Group>
                ),
              }}
              trailingSwipeActions={props.busy ? undefined : {
                allowsFullSwipe: false,
                actions: module.filePath ? [
                  <Button title="删除" tint="systemRed" action={() => props.onDelete(module)} />,
                ] : [
                  <Button title="移出" tint="systemGray" action={() => props.onRemove(module)} />,
                ],
              }}>
              <VStack alignment="leading" spacing={4}>
                <Text font="headline">{module.name || "未命名模块"}</Text>
                {!module.name ? <Text font="caption" lineLimit={1}>{module.link}</Text> : null}
                <Text font="caption" foregroundStyle="secondaryLabel">{reason}</Text>
              </VStack>
              <Spacer />
              <Button title="重试" buttonStyle="borderless" disabled={props.busy}
                action={() => props.onRetry([module])} />
            </HStack>
          )) : <Text foregroundStyle="secondaryLabel">没有待处理的失败模块</Text>}
        </Section>
        {props.failures.length ? (
          <Section>
            <Button title="复制全部失败详情" systemImage="doc.on.doc" action={props.onCopyDetails} />
          </Section>
        ) : null}
      </List>
    </NavigationStack>
  )
}
