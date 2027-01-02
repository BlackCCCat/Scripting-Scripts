// 双浏览器页面 - 左右两个文件浏览器并排显示，中间可拖拽调整比例

import { HStack, VStack, ZStack, Image, Text, GeometryReader, useState, useEffect, useRef, useCallback, useMemo, Path, Button, ToolbarItem, Menu, type VirtualNode } from "scripting"
import { GeneralBrowser } from "./GeneralBrowser"
import { AppSettings, readSettings, saveSettings } from "../manager/Settings"
import { Bookmark } from "../manager/BookmarkManager"
import { invalidateDirectoryCache, FileInfo, getFileCategory } from "../manager/utils"
import { getSftpMounts, onSftpMountsChanged } from "../manager/SftpMounts"
import { SftpDirectoryView, type SftpPaneHandle } from "./SftpDirectoryView"
import { readPaneLocation, savePaneLocation, type LocalPaneLocation, type RemotePaneLocation } from "../manager/DualBrowserLocation"
import { createSftpDragItem } from "../manager/dropHandler"
import { showToast } from "../manager/ToastManager"

interface DualBrowserPageProps {
  settings: AppSettings
  refreshKey: number
  onSettingsChange?: (settings: AppSettings) => void
  bookmarks?: Bookmark[]
  secondaryToolbarLeadingItems?: any
  initialLeftPath?: string
  // 保存到 File Store 后需要高亮的文件完整路径
  initialHighlightPath?: string
  // 是否处于焦点状态（TabView 当前 Tab）
  isFocused?: boolean
}

export function DualBrowserPage({
  settings,
  refreshKey,
  bookmarks,
  onSettingsChange,
  secondaryToolbarLeadingItems,
  initialLeftPath,
  initialHighlightPath,
  isFocused = true,
}: DualBrowserPageProps) {
  // 跨栏复制文件乐观更新注入
  const leftAddFilesRef = useRef<(files: FileInfo[]) => void>(() => { })
  const rightAddFilesRef = useRef<(files: FileInfo[]) => void>(() => { })
  const leftFolderCountUpdateRef = useRef<(folderPath: string, count: number) => void>(() => { })
  const rightFolderCountUpdateRef = useRef<(folderPath: string, count: number) => void>(() => { })

  // 每个分栏只在本次会话开始时读取；布局重建优先使用当前会话的位置。
  const [initialPanes] = useState(() => ({
    left: initialLeftPath ? undefined : readPaneLocation("left"),
    right: readPaneLocation("right"),
  }))
  const leftLocal = useRef<LocalPaneLocation | undefined>(initialPanes.left?.local)
  const rightLocal = useRef<LocalPaneLocation | undefined>(initialPanes.right.local)
  const [leftSettings, setLeftSettings] = useState<AppSettings>(() => {
    const local = leftLocal.current
    return {
      ...settings,
      homeCurrentPath: local?.root ?? settings.dualLeftPath ?? settings.homeCurrentPath,
      homeDirectoryBookmarkName: local ? local.bookmarkName : settings.dualLeftPath ? settings.dualLeftBookmarkName : settings.homeDirectoryBookmarkName,
    }
  })

  const [rightSettings, setRightSettings] = useState<AppSettings>(() => {
    const local = rightLocal.current
    return {
      ...settings,
      homeCurrentPath: local?.root ?? settings.dualRightPath ?? settings.homeCurrentPath,
      homeDirectoryBookmarkName: local ? local.bookmarkName : settings.dualRightPath ? settings.dualRightBookmarkName : settings.homeDirectoryBookmarkName,
    }
  })

  // 父级 settings 变化时同步全局字段（browserLayout、显示开关等）到两栏，
  // 仅保留两栏各自的导航状态（homeCurrentPath / homeDirectoryBookmarkName）
  useEffect(() => {
    setLeftSettings((prev) => ({
      ...settings,
      homeCurrentPath: prev.homeCurrentPath,
      homeDirectoryBookmarkName: prev.homeDirectoryBookmarkName,
    }))
    setRightSettings((prev) => ({
      ...settings,
      homeCurrentPath: prev.homeCurrentPath,
      homeDirectoryBookmarkName: prev.homeDirectoryBookmarkName,
    }))
    if (settings.dualModeEnabled !== undefined && settings.dualModeEnabled !== isDualMode) {
      setIsDualMode(settings.dualModeEnabled)
    }
  }, [settings])

  // 各自独立的 settings 变更处理器
  const handleLeftSettingsChange = useCallback((newSettings: AppSettings) => {
    // 检测导航变更 → 保存到专属键，同时保留对方的最新状态
    if (newSettings.homeCurrentPath !== leftSettings.homeCurrentPath || newSettings.homeDirectoryBookmarkName !== leftSettings.homeDirectoryBookmarkName) {
      leftLocal.current = undefined
      saveSettings({
        ...readSettings(),
        dualLeftPath: newSettings.homeCurrentPath,
        dualLeftBookmarkName: newSettings.homeDirectoryBookmarkName,
      })
    }
    // 浏览视图（browserLayout）是全局设置：本栏切换后向上同步父级 settings，
    // 另一栏经父级 settings → 同步 useEffect 更新布局
    if (newSettings.browserLayout !== settings.browserLayout) {
      onSettingsChange?.(newSettings)
    }
    setLeftSettings(newSettings)
  }, [leftSettings, settings, onSettingsChange])

  const handleRightSettingsChange = useCallback((newSettings: AppSettings) => {
    if (newSettings.homeCurrentPath !== rightSettings.homeCurrentPath || newSettings.homeDirectoryBookmarkName !== rightSettings.homeDirectoryBookmarkName) {
      rightLocal.current = undefined
      saveSettings({
        ...readSettings(),
        dualRightPath: newSettings.homeCurrentPath,
        dualRightBookmarkName: newSettings.homeDirectoryBookmarkName,
      })
    }
    // 浏览视图（browserLayout）是全局设置：向上同步父级 settings，另一栏随之更新
    if (newSettings.browserLayout !== settings.browserLayout) {
      onSettingsChange?.(newSettings)
    }
    setRightSettings(newSettings)
  }, [rightSettings, settings, onSettingsChange])

  // 左右各自独立的 refreshKey，互不影响
  const [leftKey, setLeftKey] = useState(0)
  const [rightKey, setRightKey] = useState(0)

  // ── 高亮新增或刚刚导入的文件 ──
  // GeneralBrowser 的 highlightFile 使用文件名，所以这里从完整路径提取 basename。
  const [leftHighlightFile, setLeftHighlightFile] =
    useState<string | undefined>(() =>
      initialHighlightPath
        ? Path.basename(initialHighlightPath)
        : undefined
    )

  const [rightHighlightFile, setRightHighlightFile] =
    useState<string | undefined>()

  useEffect(() => {
    if (!leftHighlightFile) return

    const target = leftHighlightFile

    const timer = setTimeout(() => {
      setLeftHighlightFile((current) =>
        current === target ? undefined : current
      )
    }, 3000)

    return () => clearTimeout(timer)
  }, [leftHighlightFile])

  useEffect(() => {
    if (!rightHighlightFile) return

    const target = rightHighlightFile

    const timer = setTimeout(() => {
      setRightHighlightFile((current) =>
        current === target ? undefined : current
      )
    }, 3000)

    return () => clearTimeout(timer)
  }, [rightHighlightFile])

  // 从 URL Scheme 保存到 File Store 后，高亮左栏对应文件 3 秒。
  useEffect(() => {
    if (!initialHighlightPath) return

    const fileName = Path.basename(initialHighlightPath)

    setLeftHighlightFile((current) =>
      current === fileName ? current : fileName
    )
  }, [initialHighlightPath])


  // 当全局 refreshKey 变化时，两边都刷新
  useEffect(() => {
    setLeftKey((k) => k + 1)
    setRightKey((k) => k + 1)
  }, [refreshKey])

  // ── 跨栏共享剪贴板
  const [sharedCopiedPath, setSharedCopiedPath] = useState<string | null>(null)

  const handleExternalCopy = useCallback((path: string) => {
    setSharedCopiedPath(path || null)
  }, [])

  // ── 左右各自当前目录（用于复制到对方） ──
  const [leftDir, setLeftDir] = useState<string>("")
  const [rightDir, setRightDir] = useState<string>("")
  const [mounts, setMounts] = useState(getSftpMounts)
  useEffect(() => onSftpMountsChanged(() => setMounts(getSftpMounts())), [])
  const [leftRemote, setLeftRemote] = useState<RemotePaneLocation | null>(() => initialPanes.left?.remote ?? null)
  const [rightRemote, setRightRemote] = useState<RemotePaneLocation | null>(() => initialPanes.right.remote ?? null)
  const leftMount = mounts.find(mount => mount.id === leftRemote?.id)
  const rightMount = mounts.find(mount => mount.id === rightRemote?.id)
  const leftDropTarget = useRef({})
  const rightDropTarget = useRef({})
  const leftSftpPane = useRef<SftpPaneHandle | null>(null)
  const rightSftpPane = useRef<SftpPaneHandle | null>(null)

  const remoteDirectoryMenu = (select: (location: RemotePaneLocation) => void, currentMountId?: string) => {
    const choices = mounts.filter(mount => mount.id !== currentMountId)
    return choices.length > 0 ? (
      <Menu title="SFTP 目录" systemImage="network">
        {choices.map(mount => <Button key={mount.id} title={mount.name} systemImage="folder" action={() => select({ id: mount.id, root: mount.root })} />)}
      </Menu>
    ) : undefined
  }

  const handleLeftDirChange = useCallback((location: LocalPaneLocation) => {
    leftLocal.current = location
    setLeftDir(location.directory)
    savePaneLocation("left", { local: location })
  }, [])

  const handleRightDirChange = useCallback((location: LocalPaneLocation) => {
    rightLocal.current = location
    setRightDir(location.directory)
    savePaneLocation("right", { local: location })
  }, [])

  useEffect(() => {
    if (initialLeftPath) savePaneLocation("left", { remote: null })
  }, [])

  useEffect(() => {
    if (leftRemote && !leftMount) {
      setLeftRemote(null)
      savePaneLocation("left", { remote: null })
    }
  }, [leftRemote?.id, leftMount?.id])

  useEffect(() => {
    if (rightRemote && !rightMount) {
      setRightRemote(null)
      savePaneLocation("right", { remote: null })
    }
  }, [rightRemote?.id, rightMount?.id])

  // ── 布局相关状态（复制提示文案需要根据 layoutDir 区分左右/上下，须先于复制处理函数声明） ──
  // 左右比例 (0~1)，0.5 = 各占一半；从持久化设置恢复，退出后记住拖动条位置
  const [ratio, setRatio] = useState(typeof settings.dualRatio === "number" ? settings.dualRatio : 0.5)
  // 布局方向：horizontal（左右分栏）或 vertical（上下分栏）
  const [layoutDir, setLayoutDir] = useState(settings.dualLayoutDir as "horizontal" | "vertical")
  // 双栏显示开关：关闭时保留两侧路径、布局方向和比例
  const [isDualMode, setIsDualMode] = useState(settings.dualModeEnabled)

  // 把文件复制到右侧当前目录
  const handleCopyLeftToRight = useCallback(
    async (filePath: string) => {
      if (!isDualMode || !rightDir) {
        if (!rightDir) {
          await Dialog.alert({ title: "提示", message: "右侧尚未进入任何目录", buttonLabel: "确定" })
        }
        return
      }
      try {
        const baseName = Path.basename(filePath)
        const ext = Path.extname(baseName)
        const nameBody = Path.basename(baseName, ext)
        let destPath = Path.join(rightDir, baseName)
        let counter = 1
        while (await FileManager.exists(destPath)) {
          destPath = Path.join(rightDir, `${nameBody}_${counter}${ext}`)
          counter++
        }
        await FileManager.copyFile(filePath, destPath)
        // 乐观更新：立即在右侧显示复制的文件（同步注入，不等 isDirectory）
        {
          const sourceIsDirectory = await FileManager.isDirectory(filePath).catch(() => false)
          const destExt = sourceIsDirectory ? "" : Path.extname(destPath)
          rightAddFilesRef.current([
            {
              name: Path.basename(destPath),
              path: destPath,
              isDirectory: sourceIsDirectory,
              isLink: false,
              size: 0,
              creationDate: Date.now(),
              modificationDate: Date.now(),
              extension: destExt,
              category: sourceIsDirectory ? "unknown" : getFileCategory(destExt) as any,
              mimeType: "",
              icon: sourceIsDirectory ? "folder.fill" : "doc.text",
              iconColor: sourceIsDirectory ? "systemBlue" : "systemGray",
            },
          ])
        }
        // 复制完成后刷新右侧并高亮新文件
        invalidateDirectoryCache(rightDir)
        setRightHighlightFile(Path.basename(destPath))
        setRightKey((k) => k + 1)
        // 左右分栏提示右侧，上下分栏提示下方
        showCopyToastAction(layoutDir === "horizontal" ? "已复制到右侧目录" : "已复制到下方目录")
      } catch (e) {
        console.log("复制到右侧目录失败:", e)
        await Dialog.alert({ title: "错误", message: "复制失败：" + String(e), buttonLabel: "确定" })
      }
    },
    [rightDir, layoutDir, isDualMode],
  )

  // 把文件复制到左侧当前目录
  const handleCopyRightToLeft = useCallback(
    async (filePath: string) => {
      if (!isDualMode || !leftDir) {
        if (!leftDir) {
          await Dialog.alert({ title: "提示", message: "左侧尚未进入任何目录", buttonLabel: "确定" })
        }
        return
      }
      try {
        const baseName = Path.basename(filePath)
        const ext = Path.extname(baseName)
        const nameBody = Path.basename(baseName, ext)
        let destPath = Path.join(leftDir, baseName)
        let counter = 1
        while (await FileManager.exists(destPath)) {
          destPath = Path.join(leftDir, `${nameBody}_${counter}${ext}`)
          counter++
        }
        await FileManager.copyFile(filePath, destPath)
        // 乐观更新：立即在左侧显示复制的文件（同步注入，不等 isDirectory）
        {
          const sourceIsDirectory = await FileManager.isDirectory(filePath).catch(() => false)
          const destExt = sourceIsDirectory ? "" : Path.extname(destPath)
          leftAddFilesRef.current([
            {
              name: Path.basename(destPath),
              path: destPath,
              isDirectory: sourceIsDirectory,
              isLink: false,
              size: 0,
              creationDate: Date.now(),
              modificationDate: Date.now(),
              extension: destExt,
              category: sourceIsDirectory ? "unknown" : getFileCategory(destExt) as any,
              mimeType: "",
              icon: sourceIsDirectory ? "folder.fill" : "doc.text",
              iconColor: sourceIsDirectory ? "systemBlue" : "systemGray",
            },
          ])
        }
        // 复制完成后刷新左侧并高亮新文件
        invalidateDirectoryCache(leftDir)
        setLeftHighlightFile(Path.basename(destPath))
        setLeftKey((k) => k + 1)
        // 左右分栏提示左侧，上下分栏提示上方
        showCopyToastAction(layoutDir === "horizontal" ? "已复制到左侧目录" : "已复制到上方目录")
      } catch (e) {
        console.log("复制到左侧目录失败:", e)
        await Dialog.alert({ title: "错误", message: "复制失败：" + String(e), buttonLabel: "确定" })
      }
    },
    [leftDir, layoutDir, isDualMode],
  )

  // 复制到对方目录的顶部提示
  const [showCopyToast, setShowCopyToast] = useState(false)
  const [copyToastMessage, setCopyToastMessage] = useState("")
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 组件卸载时清除活跃的 toast 超时，避免在已卸载的组件上 setState
  useEffect(
    () => () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
    },
    [],
  )

  const showCopyToastAction = (msg: string) => {
    setCopyToastMessage(msg)
    setShowCopyToast(true)
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
    copyTimeoutRef.current = setTimeout(() => setShowCopyToast(false), 2000)
  }

  const dualModeToolbarItem = useMemo(() => (
    <ToolbarItem placement="topBarLeading">
      <Button
        title={isDualMode ? "关闭双栏模式" : "开启双栏模式"}
        systemImage={isDualMode ? "r.square.on.square.fill" : "r.square.fill"}
        action={() => {
          setIsDualMode((prev) => {
            const dualModeEnabled = !prev
            const newSettings = { ...readSettings(), dualModeEnabled }
            saveSettings(newSettings)
            onSettingsChange?.(newSettings)
            return dualModeEnabled
          })
        }}
      />
    </ToolbarItem>
  ), [isDualMode, onSettingsChange])

  // 拖拽松手后的比例保存
  const handleRatioChangeEnd = (newRatio: number) => {
    const rounded = Math.round(newRatio * 1000) / 1000
    // 分隔线松手后，两个页面尺寸平滑过渡，避免瞬间跳变。
    withAnimation(Animation.smooth({ duration: 0.35 }), () => setRatio(rounded))
    // 读取当前磁盘上的最新配置，防止覆盖左右栏刚刚切换的路径
    const currentSettings = readSettings()
    const nextSettings = { ...currentSettings, dualRatio: rounded }
    saveSettings(nextSettings)
    onSettingsChange?.(nextSettings)
  }

  // 切换横竖分栏布局的保存
  const handleToggleLayout = () => {
    const nextDir: "horizontal" | "vertical" = layoutDir === "horizontal" ? "vertical" : "horizontal"
    withAnimation(Animation.smooth({ duration: 0.4 }), () => setLayoutDir(nextDir))
    const currentSettings = readSettings()
    const nextSettings = { ...currentSettings, dualLayoutDir: nextDir }
    saveSettings(nextSettings)
    onSettingsChange?.(nextSettings)
  }

  // 紧凑分栏判定：处于双栏模式且为横向左右分栏时，每栏宽度减半，工具栏与项目进入紧凑模式
  const isNarrowLayout = isDualMode && layoutDir === "horizontal"
  const leftDestination = layoutDir === "horizontal" ? "左侧目录" : "上方目录"
  const rightDestination = layoutDir === "horizontal" ? "右侧目录" : "下方目录"

  const transferDestination = (
    dir: string,
    target: object,
    uploadTarget: object,
    refresh: (update: (key: number) => number) => void,
    highlight: (filename: string) => void,
  ) => ({
    target,
    uploadTarget,
    onSaved: (path: string) => {
      const destination = Path.dirname(path)
      invalidateDirectoryCache(destination)
      if (destination === dir) highlight(Path.basename(path))
      refresh(key => key + 1)
    },
  })

  const createUploadItem = (
    file: FileInfo,
    target: object,
    pane: { current: SftpPaneHandle | null },
    mountId: string,
  ) => createSftpDragItem(target, async directory => {
    const current = pane.current
    if (current?.mountId !== mountId) {
      showToast("SFTP 目标已切换，请重新拖放")
      return
    }
    await current.upload(file.path, directory)
  })

  const leftRemoteMenu = useMemo(() => remoteDirectoryMenu(remote => {
    setLeftDir("")
    setLeftRemote(remote)
    savePaneLocation("left", { remote })
  }, leftMount?.id), [mounts, leftMount?.id])
  const rightRemoteMenu = useMemo(() => remoteDirectoryMenu(remote => {
    setRightDir("")
    setRightRemote(remote)
    savePaneLocation("right", { remote })
  }, rightMount?.id), [mounts, rightMount?.id])

  const leftLocalBrowser = useMemo(() => (
    <GeneralBrowser
      key={JSON.stringify(["left", leftSettings.homeCurrentPath, leftSettings.homeDirectoryBookmarkName])}
      isHomePage={true}
      settings={leftSettings}
      onSettingsChange={handleLeftSettingsChange}
      refreshKey={leftKey}
      showFolderItemCounts={settings.showFolderItemCounts ?? true}
      highlightFile={leftHighlightFile}
      externalCopiedPath={sharedCopiedPath}
      onExternalCopy={handleExternalCopy}
      onDirChange={handleLeftDirChange}
      initialLocation={leftLocal.current}
      toolbarLeadingItems={dualModeToolbarItem}
      oppositeDirName={isDualMode && !rightMount && rightDir ? "复制到" + rightDestination : undefined}
      onCopyToOppositeDir={isDualMode && !rightMount && rightDir ? handleCopyLeftToRight : undefined}
      addFilesRef={leftAddFilesRef}
      folderCountUpdateRef={leftFolderCountUpdateRef}
      bookmarks={bookmarks}
      remoteDirectoryMenu={leftRemoteMenu}
      sftpDropTarget={isDualMode && rightMount ? leftDropTarget.current : undefined}
      createTransferItem={isDualMode && rightMount ? file => createUploadItem(file, rightDropTarget.current, rightSftpPane, rightMount.id) : undefined}
      isFocused={isFocused}
      isDualMode={isNarrowLayout}
      onFolderCountChanged={(folderPath, count) => rightFolderCountUpdateRef.current(folderPath, count)}
      onFilesAdded={(files) => {
        if (isDualMode && leftDir === rightDir && rightDir) rightAddFilesRef.current(files)
      }}
      onDropCompleted={() => { if (isDualMode) setRightKey((key) => key + 1) }}
    />
  ), [
    leftSettings, handleLeftSettingsChange, leftKey, settings.showFolderItemCounts,
    leftHighlightFile, sharedCopiedPath, handleExternalCopy, handleLeftDirChange, dualModeToolbarItem,
    rightDir, rightMount, rightDestination, handleCopyLeftToRight, bookmarks, isFocused, leftDir, isDualMode, isNarrowLayout, leftRemoteMenu,
  ])

  const rightLocalBrowser = useMemo(() => (
    <GeneralBrowser
      key={JSON.stringify(["right", rightSettings.homeCurrentPath, rightSettings.homeDirectoryBookmarkName])}
      isHomePage={true}
      settings={rightSettings}
      onSettingsChange={handleRightSettingsChange}
      refreshKey={rightKey}
      showFolderItemCounts={settings.showFolderItemCounts ?? true}
      highlightFile={rightHighlightFile}
      externalCopiedPath={sharedCopiedPath}
      onExternalCopy={handleExternalCopy}
      onDirChange={handleRightDirChange}
      initialLocation={rightLocal.current}
      toolbarLeadingItems={secondaryToolbarLeadingItems}
      oppositeDirName={isDualMode && !leftMount && leftDir ? "复制到" + leftDestination : undefined}
      onCopyToOppositeDir={isDualMode && !leftMount && leftDir ? handleCopyRightToLeft : undefined}
      initialLoadDelay={300}
      addFilesRef={rightAddFilesRef}
      folderCountUpdateRef={rightFolderCountUpdateRef}
      bookmarks={bookmarks}
      remoteDirectoryMenu={rightRemoteMenu}
      sftpDropTarget={isDualMode && leftMount ? rightDropTarget.current : undefined}
      createTransferItem={isDualMode && leftMount ? file => createUploadItem(file, leftDropTarget.current, leftSftpPane, leftMount.id) : undefined}
      isFocused={isFocused}
      isDualMode={isNarrowLayout}
      onFolderCountChanged={(folderPath, count) => leftFolderCountUpdateRef.current(folderPath, count)}
      onFilesAdded={(files) => {
        if (isDualMode && leftDir === rightDir && leftDir) leftAddFilesRef.current(files)
      }}
      onDropCompleted={() => { if (isDualMode) setLeftKey((key) => key + 1) }}
    />
  ), [
    rightSettings, handleRightSettingsChange, rightKey, settings.showFolderItemCounts,
    rightHighlightFile, sharedCopiedPath, handleExternalCopy, handleRightDirChange, secondaryToolbarLeadingItems,
    leftDir, leftMount, leftDestination, handleCopyRightToLeft, bookmarks, isFocused, rightDir, isDualMode, isNarrowLayout, rightRemoteMenu,
  ])

  const remoteBrowser = (
    mount: NonNullable<typeof leftMount>,
    side: "left" | "right",
    location: RemotePaneLocation | null,
    setRemote: (remote: RemotePaneLocation | null) => void,
    destination: ReturnType<typeof transferDestination> | undefined,
    leadingItem?: VirtualNode,
  ) => (
    <SftpDirectoryView
      key={mount.connectionRevision ?? mount.id}
      mount={mount}
      target={mount}
      initialDirectory={location?.root === mount.root && location.id === mount.id ? location.directory : undefined}
      onDirChange={directory => {
        const remote = { id: mount.id, root: mount.root, directory }
        setRemote(remote)
        savePaneLocation(side, { remote })
      }}
      grid={settings.browserLayout === "grid"}
      marqueeEnabled={settings.gridFileNameMarquee}
      isFocused={isFocused}
      isNarrowLayout={isNarrowLayout}
      leadingItem={leadingItem}
      paneHandle={side === "left" ? leftSftpPane : rightSftpPane}
      onReturnToLocal={() => {
        setRemote(null)
        savePaneLocation(side, { remote: null })
      }}
      remoteDirectoryMenu={side === "left" ? leftRemoteMenu : rightRemoteMenu}
      transferDestination={destination}
    />
  )
  const leftBrowser = leftMount ? remoteBrowser(
    leftMount, "left", leftRemote, setLeftRemote,
    isDualMode && !rightMount ? transferDestination(rightDir, rightDropTarget.current, leftDropTarget.current, setRightKey, setRightHighlightFile) : undefined,
    dualModeToolbarItem,
  ) : leftLocalBrowser
  const rightBrowser = rightMount ? remoteBrowser(
    rightMount, "right", rightRemote, setRightRemote,
    isDualMode && !leftMount ? transferDestination(leftDir, leftDropTarget.current, rightDropTarget.current, setLeftKey, setLeftHighlightFile) : undefined,
    secondaryToolbarLeadingItems,
  ) : rightLocalBrowser

  return (
    <VStack
      ignoresSafeArea={{ edges: ["bottom"] }}
      toast={{
        isPresented: showCopyToast,
        onChanged: setShowCopyToast,
        content: (
          <HStack spacing={8}>
            <Image systemName="checkmark.circle.fill" foregroundStyle="white" />
            <Text foregroundStyle="white" font={13}>
              {copyToastMessage}
            </Text>
          </HStack>
        ),
        position: "top",
      }}
    >
      <GeometryReader>
        {(proxy) => {
          const totalW = proxy.size.width
          const totalH = proxy.size.height

          return (
            <ZStack animation={{ animation: Animation.smooth({ duration: 0.5 }), value: layoutDir }}>
              {/* ── 内容分栏（根据 layoutDir 选择左右或上下） ── */}
              {!isDualMode ? (
                <VStack key="single-col" frame={{ maxWidth: "infinity", maxHeight: "infinity" }} spacing={0}>
                  {leftBrowser}
                </VStack>
              ) : layoutDir === "horizontal" ? (
                <HStack key="dual-h" spacing={0}>
                  <VStack key="dual-left-h" frame={{ width: Math.max(40, totalW * ratio) }} spacing={0}>
                    {leftBrowser}
                  </VStack>

                  <VStack key="dual-right-h" frame={{ width: Math.max(40, totalW * (1 - ratio)) }} spacing={0}>
                    {rightBrowser}
                  </VStack>
                </HStack>
              ) : (
                <VStack key="dual-v" spacing={0}>
                  <VStack key="dual-left-v" frame={{ height: Math.max(40, totalH * ratio) }} spacing={0}>
                    {leftBrowser}
                  </VStack>

                  <VStack key="dual-right-v" frame={{ height: Math.max(40, totalH * (1 - ratio)) }} spacing={0}>
                    {rightBrowser}
                  </VStack>
                </VStack>
              )}

              {isDualMode ? (
                <DraggableDivider
                  layoutDir={layoutDir}
                  totalW={totalW}
                  totalH={totalH}
                  ratio={ratio}
                  onDragEnd={handleRatioChangeEnd}
                  onToggleLayout={handleToggleLayout}
                />
              ) : null}

            </ZStack>
          )
        }}
      </GeometryReader>
    </VStack>
  )
}

// ── 单独的可拖拽分隔线组件（隔离 dragOffset 状态，避免拖动时重绘整个页面） ──
function DraggableDivider({
  layoutDir,
  totalW,
  totalH,
  ratio,
  onDragEnd,
  onToggleLayout,
}: {
  layoutDir: "horizontal" | "vertical"
  totalW: number
  totalH: number
  ratio: number
  onDragEnd: (newRatio: number) => void
  onToggleLayout: () => void
}) {
  // dragOffset 是本组件内部状态，变化时只重绘此组件和分隔线，不影响父级和两个 GeneralBrowser
  const [dragOffset, setDragOffset] = useState(0)
  // 拖拽标记：有实际拖动时抑制松手后的 tap 手势，避免拖到边缘时误触布局切换
  const wasDraggedRef = useRef(false)
  // 触感触发器：每次事件递增，触发 sensoryFeedback
  const [hapticTrigger, setHapticTrigger] = useState(0)

  const splitCenterX = totalW * ratio - totalW / 2
  const splitCenterY = totalH * ratio - totalH / 2
  const previewOffset = layoutDir === "horizontal" ? { x: splitCenterX + dragOffset, y: 0 } : { x: 0, y: splitCenterY + dragOffset }

  const handleDragChanged = (details: {
    translation: {
      width: number
      height: number
    }
  }) => {
    const offset = layoutDir === "horizontal" ? details.translation.width : details.translation.height
    setDragOffset(offset)
    if (Math.abs(offset) > 5) {
      if (!wasDraggedRef.current) {
        // 首次有意义的拖拽移动 → 触感反馈
        setHapticTrigger((v) => v + 1)
      }
      wasDraggedRef.current = true
    }
  }

  const handleDragEnded = () => {
    const total = layoutDir === "horizontal" ? totalW : totalH
    if (total > 0) {
      const newRatio = ratio + dragOffset / total
      const clamped = Math.max(0.1, Math.min(0.9, newRatio))
      onDragEnd(clamped) // 只负责向上传递计算结果
    }
    setDragOffset(0)
    setHapticTrigger((v) => v + 1)
    setTimeout(() => {
      wasDraggedRef.current = false
    }, 100)
  }


  const handleTap = () => {
    if (wasDraggedRef.current) return
    setHapticTrigger((v) => v + 1)
    // 立即切换布局，无需等待触感反馈（触感反馈异步执行不阻塞渲染）
    onToggleLayout()
  }


  return (
    <VStack>
        <VStack
          frame={layoutDir === "horizontal" ? { width: 35, height: 150 } : { width: 120, height: 35 }}
          background={"rgba(0,0,0,0.0001)"}
          offset={previewOffset}
          sensoryFeedback={{ trigger: hapticTrigger, feedback: "impact" }}
          onTapGesture={handleTap}
          onDragGesture={{
            minDistance: 0,
            coordinateSpace: "global",
            onChanged: handleDragChanged,
            onEnded: handleDragEnded,
          }}
        >
          <VStack
            frame={layoutDir === "horizontal" ? { width: 4, height: 130 } : { width: 100, height: 4 }}
            overlay={<VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }} background="rgba(128,128,128,0.25)" />}
            clipShape="capsule"
          />
        </VStack>
    </VStack>
  )
}
