import { tr } from "../../core/i18n";
import {
  Button,
  HStack,
  Image,
  ProgressView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useState,
} from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import type { AfcEntryItem } from "../remote/afc"
import {
  createRemoteDirectory,
  deleteRemoteEntry,
  downloadRemoteBytes,
  previewRemoteFile,
  renameRemoteEntry,
  uploadToRemote,
  type AfcTarget,
  type RemoteFilePreview,
} from "../remote/afcManage"
import { formatServiceBytes } from "./format"
import {
  ACCENT,
  BentoCard,
  CompactButton,
  DividerLine,
  INK,
  MUTED,
  SegmentedPills,
  StatusPill,
  SunkenSlot,
  hapticError,
  hapticSuccess,
  hapticTap,
  toneColor,
} from "./design"

interface AfcWorkspacePanelProps {
  session: DeviceSession
  target: AfcTarget
  cwd: string
  entries: AfcEntryItem[]
  isLoading: boolean
  onNavigateDir: (dir: string) => void
  onRefresh: () => void
  onError: (message: string | null) => void
}

export function AfcWorkspacePanel({
  session,
  target,
  cwd,
  entries,
  isLoading,
  onNavigateDir,
  onRefresh,
  onError,
}: AfcWorkspacePanelProps) {
  const [busyLabel, setBusyLabel] = useState<string | null>(null)
  const [statusNote, setStatusNote] = useState<string | null>(null)
  const [preview, setPreview] = useState<RemoteFilePreview | null>(null)
  const [previewMode, setPreviewMode] = useState<"text" | "hex">("text")

  const fileCount = entries.filter(item => !item.isDir).length
  const dirCount = entries.length - fileCount

  const handleCreateDir = async () => {
    if (busyLabel) return
    const name = await Dialog.prompt({
      title: tr("新建文件夹"),
      message: tr("当前目录：{0}", cwd),
      placeholder: tr("输入文件夹名称"),
      confirmLabel: tr("创建"),
      cancelLabel: tr("取消"),
    })
    if (!name || !name.trim()) return

    setBusyLabel(tr("正在创建文件夹…"))
    onError(null)
    try {
      const created = await createRemoteDirectory(session, target, cwd, name)
      hapticSuccess()
      setStatusNote(tr("已创建目录：{0}", created))
      onRefresh()
    } catch (error) {
      hapticError()
      onError(describeError(error))
    } finally {
      setBusyLabel(null)
    }
  }

  const handleUploadFile = async () => {
    if (busyLabel) return
    try {
      const picked = await DocumentPicker.pickFiles({ allowsMultipleSelection: false })
      if (!picked || picked.length === 0) return

      setBusyLabel(tr("准备上传文件…"))
      onError(null)
      const outcome = await uploadToRemote(
        session,
        target,
        cwd,
        { pickedPath: picked[0] },
        (sent, total) => {
          const pct = total > 0 ? Math.round((sent / total) * 100) : 100
          setBusyLabel(tr("正在上传… {0}%", pct))
        },
      )
      hapticSuccess()
      setStatusNote(tr("已上传 {0} ({1})", outcome.remotePath, formatServiceBytes(outcome.bytes)))
      onRefresh()
    } catch (error) {
      hapticError()
      onError(describeError(error))
    } finally {
      setBusyLabel(null)
    }
  }

  const handlePreview = async (entry: AfcEntryItem) => {
    if (busyLabel) return
    setBusyLabel(tr("正在读取 {0}…", entry.name))
    onError(null)
    try {
      const result = await previewRemoteFile(session, target, entry.path)
      setPreview(result)
      setPreviewMode(result.utf8Text !== null ? "text" : "hex")
      hapticSuccess()
    } catch (error) {
      hapticError()
      onError(describeError(error))
    } finally {
      setBusyLabel(null)
    }
  }

  const handleExport = async (entry: AfcEntryItem) => {
    if (busyLabel) return
    setBusyLabel(tr("正在下载 {0}…", entry.name))
    onError(null)
    try {
      const bytes = await downloadRemoteBytes(
        session,
        target,
        entry.path,
        64 * 1024 * 1024,
        (recv, total) => {
          const pct = total > 0 ? Math.round((recv / total) * 100) : 0
          setBusyLabel(tr("正在下载 {0}… {1}%", entry.name, pct))
        },
      )
      const data = Data.fromUint8Array(bytes)
      if (!data) throw new Error(tr("无法构建导出数据对象。"))
      await DocumentPicker.exportFiles({
        files: [{ data, name: entry.name }],
      })
      hapticSuccess()
      setStatusNote(tr("已下载并导出 {0} ({1})", entry.name, formatServiceBytes(bytes.length)))
    } catch (error) {
      hapticError()
      onError(describeError(error))
    } finally {
      setBusyLabel(null)
    }
  }

  const handleRename = async (entry: AfcEntryItem) => {
    if (busyLabel) return
    const nextName = await Dialog.prompt({
      title: tr("重命名"),
      message: tr("原路径：{0}", entry.path),
      defaultValue: entry.name,
      selectAll: true,
      confirmLabel: tr("确定"),
      cancelLabel: tr("取消"),
    })
    if (!nextName || !nextName.trim() || nextName.trim() === entry.name) return

    setBusyLabel(tr("正在重命名…"))
    onError(null)
    try {
      const targetPath = await renameRemoteEntry(session, target, entry.path, nextName)
      hapticSuccess()
      setStatusNote(tr("已重命名为：{0}", targetPath))
      onRefresh()
    } catch (error) {
      hapticError()
      onError(describeError(error))
    } finally {
      setBusyLabel(null)
    }
  }

  const handleDelete = async (entry: AfcEntryItem) => {
    if (busyLabel) return
    const ok = await Dialog.confirm({
      title: entry.isDir ? tr("删除目录及其全部内容") : tr("删除文件"),
      message: tr("确定永久删除 {0} 吗？此操作不可撤销。", entry.path),
      confirmLabel: tr("删除"),
      cancelLabel: tr("取消"),
    })
    if (!ok) return

    setBusyLabel(tr("正在删除 {0}…", entry.name))
    onError(null)
    try {
      await deleteRemoteEntry(session, target, entry.path, entry.isDir)
      if (preview?.remotePath === entry.path) setPreview(null)
      hapticSuccess()
      setStatusNote(tr("已删除：{0}", entry.name))
      onRefresh()
    } catch (error) {
      hapticError()
      onError(describeError(error))
    } finally {
      setBusyLabel(null)
    }
  }

  const handleEntryMenu = async (entry: AfcEntryItem) => {
    if (entry.isDir) {
      const choice = await Dialog.actionSheet({
        title: entry.name,
        message: entry.path,
        actions: [
          { label: tr("打开目录") },
          { label: tr("重命名") },
          { label: tr("删除目录（含子内容）"), destructive: true },
        ],
      })
      if (choice === 0) onNavigateDir(entry.path)
      else if (choice === 1) await handleRename(entry)
      else if (choice === 2) await handleDelete(entry)
      return
    }

    const choice = await Dialog.actionSheet({
      title: entry.name,
      message: `${entry.path} · ${formatServiceBytes(entry.size)}`,
      actions: [
        { label: tr("预览文本 / Hex") },
        { label: tr("下载并导出到文件") },
        { label: tr("重命名") },
        { label: tr("删除文件"), destructive: true },
      ],
    })
    if (choice === 0) await handlePreview(entry)
    else if (choice === 1) await handleExport(entry)
    else if (choice === 2) await handleRename(entry)
    else if (choice === 3) await handleDelete(entry)
  }

  return (
    <>
      <BentoCard contentPadding={14} spacing={10}>
        <HStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {cwd === "/" ? (
            <Text font="headline" foregroundStyle={INK}>{tr("根目录")}</Text>
          ) : target.kind === "housearrest" && target.scope === "documents" && cwd === "/Documents" ? (
            <Text font="headline" foregroundStyle={INK}>{tr("文稿目录")}</Text>
          ) : null}
          <Text
            font="subheadline" fontWeight="semibold" monospaced foregroundStyle={INK}
            lineLimit={2} truncationMode="middle" multilineTextAlignment="leading" textSelection
          >
            {cwd}
          </Text>
        </HStack>
        {entries.length > 0 ? (
          <Text font="caption" monospacedDigit foregroundStyle={MUTED}>
            {tr("共 {0} 项 · {1} 个文件夹 · {2} 个文件", entries.length, dirCount, fileCount)}</Text>
        ) : null}
        <HStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <CompactButton
            title={tr("新建文件夹")}
            systemImage="folder.badge.plus"
            tone="blue"
            isDisabled={Boolean(busyLabel)}
            action={() => { void handleCreateDir() }}
          />
          <CompactButton
            title={tr("上传文件")}
            systemImage="square.and.arrow.up"
            tone="blue"
            isDisabled={Boolean(busyLabel)}
            action={() => { void handleUploadFile() }}
          />
        </HStack>

        {busyLabel ? (
          <HStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <ProgressView progressViewStyle="circular" controlSize="small" tint={ACCENT} />
            <Text font="caption" monospacedDigit foregroundStyle={ACCENT} lineLimit={2} truncationMode="middle">
              {busyLabel}
            </Text>
          </HStack>
        ) : null}

        {statusNote ? (
          <Text font="caption" foregroundStyle={toneColor("green")} lineLimit={2} truncationMode="middle" textSelection>
            {statusNote}
          </Text>
        ) : null}

        {!isLoading && entries.length === 0 ? (
          <Text font="footnote" foregroundStyle={MUTED} frame={{ maxWidth: "infinity", minHeight: 48 }}>
            {tr("此目录为空")}</Text>
        ) : null}

        {entries.length > 0 ? (
          <VStack spacing={0} frame={{ maxWidth: "infinity" }}>
            {entries.map(entry => (
              <VStack key={entry.path} spacing={0} frame={{ maxWidth: "infinity" }}>
                <DividerLine />
                <HStack
                  spacing={6}
                  padding={{ vertical: 5 }}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                >
                  <Button
                    action={() => {
                      hapticTap()
                      if (entry.isDir) onNavigateDir(entry.path)
                      else void handleEntryMenu(entry)
                    }}
                    buttonStyle="plain"
                    {...(entry.isDir ? { accessibilityLabel: tr("文件夹，{0}", entry.name) } : {})}
                  >
                    <HStack
                      spacing={10} frame={{ maxWidth: "infinity", minHeight: 44, alignment: "leading" }}
                      contentShape="rect"
                    >
                      <Image
                        systemName={entry.isDir ? "folder.fill" : "doc"}
                        font={19} foregroundStyle={entry.isDir ? ACCENT : MUTED}
                        frame={{ width: 26, height: 28 }}
                      />
                      <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                        <Text
                          font="subheadline" fontWeight="medium" foregroundStyle={INK}
                          lineLimit={2} truncationMode="middle" multilineTextAlignment="leading"
                        >
                          {entry.name}
                        </Text>
                        {!entry.isDir ? (
                          <Text font="caption" monospacedDigit foregroundStyle={MUTED}>
                            {formatServiceBytes(entry.size)}
                          </Text>
                        ) : null}
                      </VStack>
                    </HStack>
                  </Button>

                  <Button
                    action={() => {
                      hapticTap()
                      void handleEntryMenu(entry)
                    }}
                    buttonStyle="plain"
                    accessibilityLabel={tr("{0} 的更多操作", entry.name)}
                    layoutPriority={1}
                  >
                    <ZStack frame={{ width: 44, height: 44 }} contentShape="rect">
                      <Image systemName="ellipsis.circle" font={18} foregroundStyle={ACCENT} />
                    </ZStack>
                  </Button>
                </HStack>
              </VStack>
            ))}
          </VStack>
        ) : null}
      </BentoCard>

      {preview ? (
        <BentoCard contentPadding={14} spacing={10}>
          <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
            <Text font="headline" foregroundStyle={INK}>{tr("文件预览")}</Text>
            <Spacer />
            {preview.truncated ? <StatusPill text={tr("前 64 KiB")} tone="orange" /> : null}
            <CompactButton title={tr("收起")} tone="neutral" action={() => setPreview(null)} />
          </HStack>

          <Text
            font="caption" monospaced foregroundStyle={MUTED} textSelection
            lineLimit={2} truncationMode="middle" frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {preview.remotePath}
          </Text>
          <SegmentedPills<"text" | "hex">
            options={[
              { label: preview.utf8Text !== null ? tr("UTF-8 文本") : tr("二进制文件"), value: "text" },
              { label: tr("十六进制"), value: "hex" },
            ]}
            value={previewMode}
            onChanged={setPreviewMode}
            tone="blue"
          />

          <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
            <Text
              font="caption" monospacedDigit foregroundStyle={MUTED}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              {formatServiceBytes(preview.info.size)} · {tr("{0} 块", preview.info.blocks)} · {preview.info.kind}
            </Text>
            {preview.utf8Text !== null ? (
              <CompactButton
                title={tr("快速查看")}
                systemImage="eye"
                tone="blue"
                action={() => { void QuickLook.previewText(preview.utf8Text ?? "") }}
              />
            ) : null}
          </HStack>
          <SunkenSlot contentPadding={10} spacing={6}>
            <Text font="caption2" monospaced foregroundStyle={INK} textSelection>
              {previewMode === "text"
                ? (preview.utf8Text ?? tr("无法显示为文本，请切换到十六进制。"))
                : preview.hexDump}
            </Text>
          </SunkenSlot>
        </BentoCard>
      ) : null}
    </>
  )
}
