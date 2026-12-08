import { Button, ContentUnavailableView, Divider, Group, LazyVGrid, List, Menu, NavigationDestination, NavigationStack, Path, ProgressView, Rectangle, ScrollView, Section, Text, Toolbar, ToolbarItem, VStack, ZStack, useEffect, useMemo, useObservable, useRef, useState, type VirtualNode } from "scripting"
import { connectSftp, getSftpPassword, rememberSftpHostKey, type SftpConnection, type SftpMount, type SftpTarget } from "../manager/SftpMounts"
import { downloadSftpDirectory, downloadSftpFile, renameSftpItem, safeSftpName, sftpEntryKind, sftpParent, sftpPath, uploadSftpItem } from "../manager/SftpFiles"
import { fmtDate, fmtSize, getFileCategory, getFileIcon, getFileIconColor, getMimeType, type FileInfo } from "../manager/utils"
import { createSftpDragItem, DROP_ACCEPTED_TYPES, loadSftpUpload, receiveSftpPaneDrop, SFTP_UPLOAD_TYPES } from "../manager/dropHandler"
import { ensureDir } from "../manager/importHelpers"
import { showToast } from "../manager/ToastManager"
import { restoreDirectoryPaths } from "../manager/DualBrowserLocation"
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

interface SftpSession {
  connection: SftpConnection | null
  connecting: Promise<SftpConnection> | null
  closed: boolean
  mountRoot: string
  fallbackId?: string
  hostKey?: string
}

export const sftpDirectoryRoutePrefix = "sftp-directory:"

export function useSftpSession(hostKey?: string, fallbackId?: string, revision?: string): SftpSession {
  // 保存首次确认的指纹只会更新挂载记录，连接配置的 revision 才决定何时换会话。
  const session = useMemo<SftpSession>(() => ({
    connection: null, connecting: null, closed: false, mountRoot: "",
    fallbackId, hostKey,
  }), [revision])

  useEffect(() => () => {
    session.closed = true
    void session.connection?.close()
    session.connection = null
  }, [session])
  return session
}

export function SftpDirectoryView({ initialDirectory, ...props }: Props) {
  const { mount, target, tailscaleConnectionId } = props
  const [startingDirectory] = useState(initialDirectory)
  const navPath = useObservable(() => mount
    ? restoreDirectoryPaths(mount.root, startingDirectory).map(path => sftpDirectoryRoutePrefix + path)
    : [])
  const session = useSftpSession(target.hostKey, mount?.tailscaleConnectionId ?? tailscaleConnectionId)
  return (
    <NavigationStack path={navPath}>
      <SftpFolderPage {...props} session={session} navPath={navPath} basePath={[]}
        requested={mount?.root ?? startingDirectory ?? "."}
        destination={<NavigationDestination>
          {route => <SftpFolderPage {...props} key={route} session={session} navPath={navPath} basePath={[]}
            route={route} requested={route.slice(sftpDirectoryRoutePrefix.length)}
            restoredDirectory={startingDirectory} />}
        </NavigationDestination>}
      />
    </NavigationStack>
  )
}

export function SftpFolderPage({
  target, mount, password, grid, marqueeEnabled, isFocused, isNarrowLayout,
  leadingItem, onBack, onReturnToLocal, remoteDirectoryMenu, onDirChange, chooseTitle, onChoose, transferDestination, paneHandle,
  session, navPath, basePath, route, requested, restoredDirectory, destination,
}: Props & {
  session: SftpSession
  navPath: Observable<string[]>
  basePath: string[]
  route?: string
  requested: string
  restoredDirectory?: string
  destination?: VirtualNode
}) {
  const [directory, setDirectory] = useState("")
  const [files, setFiles] = useState<FileInfo[]>([])
  const [status, setStatus] = useState("正在连接 SFTP…")
  const [error, setError] = useState("")
  const [transferStatus, setTransferStatus] = useState<TransferStatus | null>(null)
  const [dropTarget, setDropTarget] = useState("")
  const [network, setNetwork] = useState("")
  const active = useRef(false)
  const busy = useRef(false)
  const isCurrent = () => route
    ? navPath.value.at(-1) === route
    : navPath.value.length === basePath.length && navPath.value.at(-1) === basePath.at(-1)
  const current = isCurrent()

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

  const connect = async () => {
    await session.connection?.close()
    session.connection = null
    const opened = await connectSftp({ ...target, hostKey: session.hostKey }, mount ? async () => {
      if (active.current) setStatus("等待输入密码…")
      const secret = await getSftpPassword(mount)
      if (active.current && secret != null) setStatus("正在连接 SFTP…")
      return secret
    } : password ?? "", session.fallbackId, () => {
      if (active.current) setStatus("正在尝试应用内 Tailscale…")
    }, () => !session.closed)
    if (session.closed) {
      await opened.close()
      throw new Error("已取消连接")
    }
    try {
      if (mount && opened.hostKey && !session.hostKey) rememberSftpHostKey(mount.id, opened.hostKey)
    } catch (cause) {
      await opened.close()
      throw cause
    }
    session.hostKey = opened.hostKey
    session.connection = opened
    session.fallbackId = opened.tailscaleConnectionId ?? session.fallbackId
    return opened
  }

  const getClient = async (reconnect = false) => {
    if (session.closed) return null
    if (!session.connecting && (reconnect || !session.connection?.client.isActive)) {
      session.mountRoot = ""
      session.connecting = connect().finally(() => { session.connecting = null })
    }
    const opened = session.connecting ? await session.connecting : session.connection
    if (!active.current || !opened) return null
    setNetwork(opened.tailscaleConnectionId ? "应用内 Tailscale" : "iPhone 网络")
    return opened.client
  }

  const load = async (client: SFTPClient, requested: string) => {
    const path = await client.getRealPath(requested)
    if (mount && !session.mountRoot) {
      const root = await client.getRealPath(mount.root)
      if (root !== mount.root) throw new Error("远端挂载路径已变化，请重新选择目录")
      session.mountRoot = root
    }
    const root = session.mountRoot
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
    }
  }

  const open = (path = directory || requested, reconnect = false) =>
    perform(reconnect || !session.connection?.client.isActive ? "正在连接 SFTP…" : "正在读取目录…", async () => {
      const client = await getClient(reconnect)
      if (!client) return
      try {
        await load(client, path)
      } catch (cause) {
        if (!mount || !route || directory || path !== restoredDirectory || !isCurrent()) throw cause
        navPath.setValue(basePath)
      }
    })

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  useEffect(() => {
    if (current) void open()
  }, [current])
  useEffect(() => {
    if (isCurrent() && directory) onDirChange?.(directory)
  }, [current, directory])

  const navigate = (path: string) => {
    if (!isCurrent() || busy.current || path === directory) return
    const next = sftpDirectoryRoutePrefix + path
    const index = navPath.value.indexOf(next, basePath.length)
    if (path === mount?.root) navPath.setValue(basePath)
    else if (index >= 0) navPath.setValue(navPath.value.slice(0, index + 1))
    else navPath.setValue([...navPath.value, next])
  }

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
    if (busy.current || !active.current || !isCurrent()) {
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
    if (busy.current || !active.current || !isCurrent()) {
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
      if (!active.current || !isCurrent() || busy.current) {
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
    if (!current || !paneHandle || !mount || !directory || !transferDestination) return
    const handle: SftpPaneHandle = {
      mountId: mount.id,
      upload,
    }
    paneHandle.current = handle
    return () => { if (paneHandle.current === handle) paneHandle.current = null }
  }, [current, paneHandle, mount?.id, directory, transferDestination])

  const pickerParent = onChoose ? sftpParent(directory) : null
  const goToPath = async () => {
    const path = await Dialog.prompt({ title: "前往远端目录", placeholder: "/Users/name 或 D:/文件夹", defaultValue: directory })
    if (path?.trim()) navigate(path.trim().replace(/\\/g, "/"))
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
        <Button title={file.isDirectory ? "打开" : "预览"} systemImage={file.isDirectory ? "folder" : "eye"} action={() => file.isDirectory ? navigate(file.path) : preview(file)} disabled={!!status} />
        <Button title="简介" systemImage="info.circle" action={() => showInfo(file)} />
        <Button title="复制路径" systemImage="doc.on.clipboard" action={() => copyPath(file.path)} />
        <Button title="重命名" systemImage="pencil" action={() => rename(file)} disabled={!!status} />
        <Divider />
        <Button title="删除" systemImage="trash" role="destructive" action={() => remove(file)} disabled={!!status} />
      </Group> }}
      trailingSwipeActions={asGrid || onChoose || status ? undefined : {
        allowsFullSwipe: false,
        actions: [
          <Button title="删除" tint="systemRed" action={() => remove(file)} />,
          <Button title="简介" tint="systemOrange" action={() => showInfo(file)} />,
        ],
      }}
      listRowBackground={!asGrid && dropTarget === file.path ? <Rectangle fill="systemBlue" opacity={0.16} /> : undefined}
    >
      <Button action={() => file.isDirectory ? navigate(file.path) : preview(file)} buttonStyle="plain" disabled={!!status}>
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
  const directoryReadFailed = !!route && !!session.connection?.client.isActive && error !== "已取消连接"
  const connectionFeedback = !directory || error === "已取消连接" ? (
    <ContentUnavailableView
      label={<Text>{error === "已取消连接" ? error : directoryReadFailed ? "无法打开目录" : "无法连接 SFTP"}</Text>}
      description={error && error !== "已取消连接" ? <Text multilineTextAlignment="center">{error}</Text> : undefined}
      actions={[<Button title={directoryReadFailed ? "重试" : "重新连接"} action={() => open(undefined, !directoryReadFailed)} />]}
    />
  ) : !error && files.length === 0 && !onChoose ? (
    <ContentUnavailableView title="此目录为空" systemImage="folder" description={transferDestination ? "可从另一栏拖入文件" : undefined} allowsHitTesting={false} />
  ) : undefined
  const centerContent = transferStatus ? <TransferPopup transfer={transferStatus} /> : progress ?? connectionFeedback
  const folder = directory || (route ? requested : "")
  const directoryTitle = onChoose ? "选择远端文件夹"
    : folder && folder !== mount?.root ? Path.basename(folder) || folder : mount?.name ?? target.host
  const titlePath = mount && folder && folder !== mount.root ? `${mount.name}/${directoryTitle}` : directoryTitle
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
    navigationDestination: destination,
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
        {pickerParent ? <ToolbarItem placement="principal">
          <Menu title={directoryTitle} disabled={!!status}>
            <Button title="上一级目录" systemImage="folder" action={() => route ? navigate(pickerParent) : open(pickerParent)} />
          </Menu>
        </ToolbarItem> : null}
        {onBack && !route ? <ToolbarItem placement="topBarLeading">
          <Button title="连接设置" systemImage="chevron.backward" action={onBack} disabled={!!status} />
        </ToolbarItem> : null}
        <ToolbarItem placement="topBarTrailing">
          {onChoose
            ? <Button title="前往路径" systemImage="folder" action={goToPath} disabled={!!status} />
            : <Menu title="更多" systemImage="ellipsis.circle" disabled={!!status}>
              <Button title="上传文件" systemImage="arrow.up.to.line" action={chooseUpload} disabled={!directory} />
              <Button title="重新连接" systemImage="arrow.clockwise" action={() => open(undefined, true)} />
            </Menu>}
        </ToolbarItem>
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
          hostKey: session.hostKey,
          tailscaleConnectionId: session.fallbackId,
        })} disabled={!directory || !!status || !!error} /> : null}
        {onChoose && directory && !status && !error && files.length === 0 ? <Text foregroundStyle="secondaryLabel">没有子文件夹</Text> : null}
      </Section>
      <Section>{files.map(file => item(file, false))}</Section>
    </List>
  )
}
