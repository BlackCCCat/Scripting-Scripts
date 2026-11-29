import { Button, ContentUnavailableView, Divider, Group, LazyVGrid, List, Menu, Path, ProgressView, Rectangle, ScrollView, Section, Text, Toolbar, ToolbarItem, ToolbarItemGroup, VStack, ZStack, useEffect, useRef, useState, type VirtualNode } from "scripting"
import { connectSftp, getSftpPassword, rememberSftpHostKey, type SftpConnection, type SftpMount, type SftpTarget } from "../manager/SftpMounts"
import { downloadSftpDirectory, downloadSftpFile, renameSftpItem, safeSftpName, sftpEntryKind, sftpParent, sftpPath, uploadSftpItem } from "../manager/SftpFiles"
import { fmtDate, fmtSize, getFileCategory, getFileIcon, getFileIconColor, getMimeType, type FileInfo } from "../manager/utils"
import { createSftpDragItem, DROP_ACCEPTED_TYPES, loadSftpUpload, receiveSftpPaneDrop, SFTP_UPLOAD_TYPES } from "../manager/dropHandler"
import { ensureDir } from "../manager/importHelpers"
import { showToast } from "../manager/ToastManager"
import { FileGridContent } from "./FileGridContent"
import { makeDragConfig } from "./FileListItem"
import { FileRowContent } from "./FileRowContent"
import { PathTitleMarquee } from "./PathTitleMarquee"

interface Props {
  target: SftpTarget
  mount?: SftpMount
  password?: string
  initialDirectory?: string
  tailscaleConnectionId?: string
  grid?: boolean
  marqueeEnabled?: boolean
  isFocused?: boolean
  isNarrowLayout?: boolean
  leadingItem?: VirtualNode
  onBack?: () => void
  onReturnToLocal?: () => void
  remoteDirectoryMenu?: VirtualNode
  onDirChange?: (directory: string) => void
  chooseTitle?: string
  onChoose?: (path: string, identity: Pick<SftpConnection, "hostKey" | "tailscaleConnectionId">) => void
  transferDestination?: { target: object; uploadTarget: object; onSaved: (path: string) => void }
  paneHandle?: { current: SftpPaneHandle | null }
}

export interface SftpPaneHandle {
  mountId: string
  upload: (path: string, directory: string) => Promise<void>
}

interface TransferStatus {
  name: string
  direction: "upload" | "download"
  written?: number
  total?: number
}

function TransferPopup({ transfer }: { transfer: TransferStatus }) {
  const { name, direction, written, total } = transfer
  const percent = written == null || total == null ? undefined : total === 0 ? 100 : Math.floor(written / total * 100)
  const title = percent === 100
    ? direction === "upload" ? "正在完成…" : "正在保存…"
    : direction === "upload" ? "正在上传" : "正在下载"
  return (
    <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <Rectangle fill="black" opacity={0.16} />
      <VStack padding={12}>
        <VStack alignment="center" spacing={12} frame={{ maxWidth: 280 }} padding={16}
          background="regularMaterial" clipShape={{ type: "rect", cornerRadius: 18 }}>
          <Text font="headline" multilineTextAlignment="center">{title}</Text>
          <Text foregroundStyle="secondaryLabel" multilineTextAlignment="center" lineLimit={2}>{name}</Text>
          {percent == null ? <ProgressView /> : <ProgressView value={percent} total={100} progressViewStyle="linear" />}
          {written == null ? null : (
            <Text font="caption" foregroundStyle="secondaryLabel" monospaced multilineTextAlignment="center">
              {total == null ? `${direction === "upload" ? "已上传" : "已下载"} ${fmtSize(written)}` : `${fmtSize(written)} / ${fmtSize(total)} · ${percent}%`}
            </Text>
          )}
        </VStack>
      </VStack>
    </ZStack>
  )
}

export function SftpDirectoryView({
  target, mount, password, initialDirectory, tailscaleConnectionId, grid, marqueeEnabled, isFocused, isNarrowLayout,
  leadingItem, onBack, onReturnToLocal, remoteDirectoryMenu, onDirChange, chooseTitle, onChoose, transferDestination, paneHandle,
}: Props) {
  const [directory, setDirectory] = useState("")
  const [files, setFiles] = useState<FileInfo[]>([])
  const [status, setStatus] = useState("正在连接 SFTP…")
  const [error, setError] = useState("")
  const [transferStatus, setTransferStatus] = useState<TransferStatus | null>(null)
  const [dropTarget, setDropTarget] = useState("")
  const [network, setNetwork] = useState("")
  const connection = useRef<SftpConnection | null>(null)
  const active = useRef(false)
  const busy = useRef(false)
  const mountRoot = useRef("")
  const fallbackId = useRef(mount?.tailscaleConnectionId ?? tailscaleConnectionId)
  const verifiedHostKey = useRef(target.hostKey)

  const createProgressReporter = (name: string, direction: TransferStatus["direction"]) => {
    let lastUpdate = 0
    return (written: number, total?: number) => {
      const now = Date.now()
      if (!active.current || (written !== total && now - lastUpdate < 100)) return
      lastUpdate = now
      setTransferStatus({ name, direction, written, total })
    }
  }

  const perform = async (message: string, operation: () => Promise<void>, failureTitle?: string) => {
    if (!active.current || busy.current) return
    busy.current = true
    setStatus(message)
    setError("")
    try {
      await operation()
    } catch (cause) {
      if (active.current) {
        const detail = cause instanceof Error ? cause.message : String(cause)
        if (failureTitle) {
          console.log("[FileStore SFTP transfer]", failureTitle, detail.split("：", 1)[0].slice(0, 60))
          showToast(`${failureTitle}：${detail}`)
        }
        else setError(detail)
      }
    } finally {
      busy.current = false
      if (active.current) setStatus("")
    }
  }

  const getClient = async () => {
    if (connection.current?.client.isActive) return connection.current.client
    await connection.current?.close()
    connection.current = null
    if (!active.current) return null
    const opened = await connectSftp({ ...target, hostKey: verifiedHostKey.current }, mount ? async () => {
      setStatus("等待输入密码…")
      const secret = await getSftpPassword(mount)
      if (active.current && secret != null) setStatus("正在连接 SFTP…")
      return secret
    } : password ?? "", fallbackId.current, () => {
      if (active.current) setStatus("正在尝试应用内 Tailscale…")
    }, () => active.current)
    if (!active.current) {
      await opened.close()
      return null
    }
    try {
      if (mount && opened.hostKey && !verifiedHostKey.current) rememberSftpHostKey(mount.id, opened.hostKey)
    } catch (cause) {
      await opened.close()
      throw cause
    }
    verifiedHostKey.current = opened.hostKey
    connection.current = opened
    fallbackId.current = opened.tailscaleConnectionId ?? fallbackId.current
    setNetwork(opened.tailscaleConnectionId ? "应用内 Tailscale" : "iPhone 网络")
    return opened.client
  }

  const load = async (client: SFTPClient, requested: string) => {
    const path = await client.getRealPath(requested)
    if (mount && !mountRoot.current) {
      const root = await client.getRealPath(mount.root)
      if (root !== mount.root) throw new Error("远端挂载路径已变化，请重新选择目录")
      mountRoot.current = root
    }
    const root = mountRoot.current
    if (root && path !== root && !path.startsWith(root.endsWith("/") ? root : root + "/")) {
      throw new Error("目标超出挂载目录")
    }
    const rows = (await client.readDirectory(path)).flatMap<FileInfo>(entry => {
      const name = entry.filename
      const kind = sftpEntryKind(entry)
      if (!kind || !safeSftpName(name)) return []
      const isDirectory = kind === "directory"
      if (onChoose && !isDirectory) return []
      const extension = isDirectory ? "" : Path.extname(name)
      const category = getFileCategory(extension)
      return [{
        name, path: sftpPath(path, name), isDirectory, isLink: false, size: entry.attributes.size ?? 0,
        creationDate: 0, modificationDate: entry.attributes.modificationTime?.getTime() ?? 0,
        extension, category, mimeType: getMimeType(extension),
        icon: getFileIcon(extension, isDirectory, category), iconColor: getFileIconColor(extension, isDirectory, category),
      }]
    }).sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name))
    if (active.current) {
      setFiles(rows)
      setDirectory(path)
      if (path !== directory) onDirChange?.(path)
    }
  }

  const open = (path = directory || initialDirectory || mount?.root || ".", reconnect = false) =>
    perform(reconnect || !connection.current?.client.isActive ? "正在连接 SFTP…" : "正在读取目录…", async () => {
      if (reconnect) {
        await connection.current?.close()
        connection.current = null
        mountRoot.current = ""
      }
      const client = await getClient()
      if (!client) return
      try {
        await load(client, path)
      } catch (cause) {
        if (!mount || directory || path !== initialDirectory || path === mount.root) throw cause
        await load(client, mount.root)
      }
    })

  useEffect(() => {
    active.current = true
    void open()
    return () => {
      active.current = false
      void connection.current?.close()
      connection.current = null
    }
  }, [])

  const uploadItem = async (localPath: string, destination: string) => {
    const client = await getClient()
    if (!client) return
    if (await client.getRealPath(destination) !== destination) throw new Error("远端目录路径已变化，请刷新目录")
    if (!active.current) return
    const name = Path.basename(localPath)
    setTransferStatus({ name, direction: "upload" })
    try {
      await uploadSftpItem(client, destination, localPath, createProgressReporter(name, "upload"))
      if (active.current) {
        try {
          await load(client, directory)
          showToast("已上传")
        } catch {
          showToast("已上传，目录刷新失败")
        }
      }
    } finally {
      if (active.current) setTransferStatus(null)
    }
  }

  const chooseUpload = async () => {
    try {
      const [path] = await DocumentPicker.pickFiles()
      if (path && directory) await upload(path, directory)
    } catch (cause) {
      if (active.current) setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const preview = (file: FileInfo) => perform("正在下载预览…", async () => {
    const client = await getClient()
    if (!client) return
    if (await client.getRealPath(file.path) !== file.path) throw new Error("远端文件路径已变化，请刷新目录")
    const temporary = Path.join(FileManager.temporaryDirectory, `filestore-sftp-${UUID.string()}`)
    await FileManager.createDirectory(temporary)
    try {
      const path = await downloadSftpFile(client, file.path, file.name, temporary)
      if (active.current) await QuickLook.previewURLs([path], true)
    } finally {
      await FileManager.remove(temporary).catch(() => {})
    }
  })

  const transfer = async (file: FileInfo, localDirectory: string) => {
    const destination = transferDestination
    if (!destination) return
    if (busy.current || !active.current) {
      showToast("SFTP 正在处理其他操作")
      return
    }
    await perform("正在下载…", async () => {
      const client = await getClient()
      if (!client) return
      if (!active.current) return
      setTransferStatus({ name: file.name, direction: "download" })
      try {
        if (localDirectory === Path.join(FileManager.documentsDirectory, "File Store")) await ensureDir(localDirectory)
        if (await client.getRealPath(file.path) !== file.path) throw new Error("远端文件路径已变化，请刷新目录")
        const onProgress = createProgressReporter(file.name, "download")
        const path = file.isDirectory
          ? await downloadSftpDirectory(client, file.path, file.name, localDirectory, onProgress)
          : await downloadSftpFile(client, file.path, file.name, localDirectory, onProgress)
        destination.onSaved(path)
        if (active.current) showToast("已复制到本机")
      } finally {
        if (active.current) setTransferStatus(null)
      }
    }, "下载失败")
  }

  const upload = (path: string, destination: string) => {
    if (busy.current || !active.current) {
      showToast("SFTP 正在处理其他操作")
      return Promise.resolve()
    }
    return perform("正在上传…", () => uploadItem(path, destination), "上传失败")
  }
  const uploadDrop = (destination: string) => transferDestination && destination ? {
    types: DROP_ACCEPTED_TYPES,
    dropUpdated: () => "copy" as const,
    dropEntered: () => {
      if (!busy.current) setDropTarget(destination)
    },
    dropExited: () => setDropTarget(previous => previous === destination ? "" : previous),
    performDrop: (info: DropInfo) => {
      if (!active.current || busy.current) {
        setDropTarget("")
        if (active.current) showToast("SFTP 正在处理其他操作")
        return false
      }
      if (receiveSftpPaneDrop(info, transferDestination.uploadTarget, destination)) {
        setDropTarget("")
        return true
      }
      const pending = loadSftpUpload(info.itemProviders(SFTP_UPLOAD_TYPES))
      setDropTarget("")
      if (!pending) return false
      void perform("正在上传…", async () => {
        const path = await pending
        if (!path) throw new Error("无法读取拖入的本机文件")
        try {
          if (active.current) await uploadItem(path, destination)
        } finally {
          await FileManager.remove(path).catch(() => {})
        }
      }, "上传失败")
      return true
    },
  } : undefined
  useEffect(() => {
    if (!paneHandle || !mount || !directory || !transferDestination) return
    const handle: SftpPaneHandle = {
      mountId: mount.id,
      upload,
    }
    paneHandle.current = handle
    return () => { if (paneHandle.current === handle) paneHandle.current = null }
  }, [paneHandle, mount?.id, directory, transferDestination])

  const parent = directory === mountRoot.current ? null : sftpParent(directory)
  const goToPath = async () => {
    const path = await Dialog.prompt({ title: "前往远端目录", placeholder: "/Users/name 或 D:/文件夹", defaultValue: directory })
    if (path?.trim()) await open(path.trim().replace(/\\/g, "/"))
  }

  const copyPath = async (path: string) => {
    await Pasteboard.setString(path)
    showToast("已复制路径")
  }

  const rename = (file: FileInfo) => perform("正在重命名…", async () => {
    const input = await Dialog.prompt({ title: "重命名", defaultValue: file.name, confirmLabel: "保存", cancelLabel: "取消" })
    const name = input?.trim()
    if (!name || name === file.name || !active.current) return
    const client = await getClient()
    if (!client) return
    await renameSftpItem(client, file.path, name)
    await load(client, directory)
    showToast("已重命名")
  })

  const remove = (file: FileInfo) => perform("正在删除…", async () => {
    const message = file.isDirectory ? `确定删除空文件夹「${file.name}」？` : `确定删除远端文件「${file.name}」？`
    if (!await Dialog.confirm({ title: "删除", message, confirmLabel: "删除", cancelLabel: "取消" }) || !active.current) return
    const client = await getClient()
    if (!client) return
    if (await client.getRealPath(file.path) !== file.path) throw new Error("远端文件路径已变化，请刷新目录")
    if (file.isDirectory) {
      if ((await client.readDirectory(file.path)).some(entry => entry.filename !== "." && entry.filename !== "..")) {
        throw new Error("此文件夹不为空")
      }
      await client.removeDirectory(file.path)
    } else {
      await client.remove(file.path)
    }
    await load(client, directory)
    showToast("已删除")
  })

  const showInfo = (file: FileInfo) => Dialog.alert({
    title: file.name,
    message: [
      file.path,
      file.isDirectory ? "文件夹" : fmtSize(file.size),
      file.modificationDate > 0 ? fmtDate(file.modificationDate) : "",
    ].filter(Boolean).join("\n"),
  })

  const item = (file: FileInfo, asGrid: boolean) => (
    <VStack
      key={file.path}
      spacing={0}
      frame={{ maxWidth: "infinity" }}
      contentShape="rect"
      onDrag={transferDestination && !status
        ? makeDragConfig(file.path, file.isDirectory, () => createSftpDragItem(transferDestination.target, path => transfer(file, path)))
        : undefined}
      onDrop={uploadDrop(file.isDirectory ? file.path : directory)}
      contextMenu={onChoose ? undefined : { menuItems: <Group>
        <Button title={file.isDirectory ? "打开" : "预览"} systemImage={file.isDirectory ? "folder" : "eye"} action={() => file.isDirectory ? open(file.path) : preview(file)} disabled={!!status} />
        <Button title="简介" systemImage="info.circle" action={() => showInfo(file)} />
        <Button title="复制路径" systemImage="doc.on.clipboard" action={() => copyPath(file.path)} />
        <Button title="重命名" systemImage="pencil" action={() => rename(file)} disabled={!!status} />
        <Divider />
        <Button title="删除" systemImage="trash" role="destructive" action={() => remove(file)} disabled={!!status} />
      </Group> }}
      trailingSwipeActions={asGrid || onChoose || status ? undefined : {
        allowsFullSwipe: false,
        actions: [
          <Button title="删除" action={() => remove(file)} />,
          <Button title="简介" action={() => showInfo(file)} />,
        ],
      }}
      listRowBackground={!asGrid && dropTarget === file.path ? <Rectangle fill="systemBlue" opacity={0.16} /> : undefined}
    >
      <Button action={() => file.isDirectory ? open(file.path) : preview(file)} buttonStyle="plain" disabled={!!status}>
        {asGrid
          ? <FileGridContent file={file} marqueeEnabled={marqueeEnabled} isFocused={isFocused} isDropTargeted={dropTarget === file.path} />
          : <FileRowContent file={file} />}
      </Button>
    </VStack>
  )
  const progress = status && !transferStatus ? (
    <VStack alignment="center" spacing={8} frame={{ maxWidth: "infinity" }}>
      <ProgressView />
      <Text foregroundStyle="secondaryLabel" multilineTextAlignment="center">{status}</Text>
    </VStack>
  ) : null
  const feedback = directory ? (
    <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect" onDrop={uploadDrop(directory)}>
      <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={2}>{network} · {directory}</Text>
      {error && error !== "已取消连接" ? <Text foregroundStyle="secondaryLabel" multilineTextAlignment="center" frame={{ maxWidth: "infinity" }}>{error}</Text> : null}
    </VStack>
  ) : null
  const connectionFeedback = !directory || error === "已取消连接" ? (
    <ContentUnavailableView
      label={<Text>{error === "已取消连接" ? error : "无法连接 SFTP"}</Text>}
      description={error && error !== "已取消连接" ? <Text multilineTextAlignment="center">{error}</Text> : undefined}
      actions={[<Button title="重新连接" action={() => open(undefined, true)} />]}
    />
  ) : !error && files.length === 0 && !onChoose ? (
    <ContentUnavailableView title="此目录为空" systemImage="folder" description={transferDestination ? "可从另一栏拖入文件" : undefined} allowsHitTesting={false} />
  ) : undefined
  const centerContent = transferStatus ? <TransferPopup transfer={transferStatus} /> : progress ?? connectionFeedback
  const directoryTitle = onChoose ? "选择远端文件夹" : mount?.name ?? target.host
  const titlePath = mount && directory && directory !== mount.root ? `${mount.name}/${Path.basename(directory)}` : directoryTitle
  const container = {
    navigationTitle: directoryTitle,
    navigationBarTitleDisplayMode: "inline" as const,
    contentShape: transferDestination ? "rect" as const : undefined,
    onDrop: uploadDrop(directory),
    overlay: centerContent ? {
      alignment: "center" as const,
      content: centerContent,
    } : undefined,
    refreshable: () => open(),
    toolbar: (
      <Toolbar>
        {leadingItem}
        {onReturnToLocal ? <ToolbarItem placement="principal">
          <Menu label={<PathTitleMarquee path={titlePath} isDualMode={isNarrowLayout} isFocused={isFocused} />}>
            <Button title="切换回本机目录" systemImage="internaldrive" action={onReturnToLocal} disabled={!!status} />
            <Button title="前往远端目录" systemImage="folder" action={goToPath} disabled={!!status} />
            <Button title="复制当前路径" systemImage="doc.on.clipboard" action={() => copyPath(directory)} disabled={!directory} />
            {remoteDirectoryMenu}
          </Menu>
        </ToolbarItem> : null}
        {onBack ? <ToolbarItem placement="topBarLeading">
          <Button title="连接设置" systemImage="chevron.backward" action={onBack} disabled={!!status} />
        </ToolbarItem> : null}
        <ToolbarItemGroup placement="topBarTrailing">
          {parent ? <Button title="上一级" systemImage="arrow.up" action={() => open(parent)} disabled={!!status} /> : null}
          {onChoose
            ? <Button title="前往路径" systemImage="folder" action={goToPath} disabled={!!status} />
            : <Menu title="更多" systemImage="ellipsis.circle" disabled={!!status}>
              <Button title="上传文件" systemImage="arrow.up.to.line" action={chooseUpload} disabled={!directory} />
              <Button title="重新连接" systemImage="arrow.clockwise" action={() => open(directory || mount?.root, true)} />
            </Menu>}
        </ToolbarItemGroup>
      </Toolbar>
    ),
  }
  return grid && !onChoose ? (
    <ScrollView {...container}>
      <VStack alignment="leading" spacing={12} padding={12}>
        {feedback}
        <LazyVGrid columns={[{ size: { type: "adaptive", min: 80, max: 110 } }]} spacing={10}>
          {files.map(file => item(file, true))}
        </LazyVGrid>
      </VStack>
    </ScrollView>
  ) : (
    <List listStyle={onChoose ? "automatic" : "plain"} {...container}>
      <Section>
        {feedback}
        {onChoose ? <Button title={chooseTitle ?? "挂载当前文件夹"} systemImage={chooseTitle ? "checkmark" : "folder.badge.plus"} action={() => onChoose(directory, {
          hostKey: verifiedHostKey.current,
          tailscaleConnectionId: fallbackId.current,
        })} disabled={!directory || !!status || !!error} /> : null}
        {onChoose && directory && !status && !error && files.length === 0 ? <Text foregroundStyle="secondaryLabel">没有子文件夹</Text> : null}
      </Section>
      <Section>{files.map(file => item(file, false))}</Section>
    </List>
  )
}
