import { tr } from "../../core/i18n";
import {
  useEffect,
  useRef,
  useState,
} from "scripting"
import type { ContainerScope, DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import type { AfcEntryItem } from "../remote/afc"
import { ContainerApps } from "./ContainerApps"
import { listAppContainer } from "../remote/housearrest"
import { AfcWorkspacePanel } from "./AfcActionsPanel"
import { TaskStatusSection } from "./TaskStatus"
import {
  BentoCard,
  InputFieldSlot,
  PageCanvas,
  PrimaryButton,
  SegmentedPills,
  barButton,
  hapticTap,
} from "./design"

interface HouseArrestViewProps {
  session: DeviceSession
  initialBundleId?: string
}

function rootDirForScope(scope: ContainerScope): string {
  return scope === "documents" ? "/Documents" : "/"
}

function parentDirOf(path: string, scope: ContainerScope): string {
  const root = rootDirForScope(scope)
  if (!path || path === root || path === "/") return root
  const idx = path.lastIndexOf("/")
  const parent = idx <= 0 ? "/" : path.slice(0, idx)
  if (scope === "documents" && parent !== "/Documents" && !parent.startsWith("/Documents/")) {
    return "/Documents"
  }
  return parent
}

function formatHouseArrestError(err: unknown, scope: ContainerScope): string {
  const raw = describeError(err)
  if (raw.includes("InstallationLookupFailed")) {
    return tr("{0}\n提示：iOS 仅允许访问开发签名应用（含 get-task-allow）或开启了文件共享（UIFileSharingEnabled）的应用容器，普通商店版应用会被系统拒绝。", raw)
  }
  if (raw.includes("status 10")) {
    const hint = scope === "documents"
      ? tr("「文稿目录」模式仅支持访问 /Documents 及其子目录，不能读取沙盒上层根目录。")
      : tr("当前应用未授予该路径访问权限。")
    return tr("{0}\n提示：{1}", raw, hint)
  }
  return raw
}

export function HouseArrestView({ session, initialBundleId }: HouseArrestViewProps) {
  const [bundleId, setBundleId] = useState(initialBundleId ?? "")
  const [scope, setScope] = useState<ContainerScope>("documents")
  const [cwd, setCwd] = useState("/Documents")
  const [entries, setEntries] = useState<AfcEntryItem[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadedTarget, setLoadedTarget] = useState<{ bundleId: string; scope: ContainerScope } | null>(null)
  const requestSeqRef = useRef(0)

  const loadContainer = async (targetBundle: string, targetScope: ContainerScope, dir = rootDirForScope(targetScope)) => {
    const cleanId = targetBundle.trim()
    if (!cleanId) {
      setError(tr("请输入有效的用户应用 Bundle ID。"))
      return
    }
    const seq = ++requestSeqRef.current
    const sameContext = loadedTarget?.bundleId === cleanId && loadedTarget?.scope === targetScope
    if (!sameContext) {
      setLoadedTarget(null)
      setEntries([])
      setCwd(rootDirForScope(targetScope))
    }
    setIsLoading(true)
    setError(null)
    try {
      const result = await listAppContainer(session, cleanId, targetScope, dir)
      if (requestSeqRef.current !== seq) return
      setLoadedTarget({ bundleId: cleanId, scope: targetScope })
      setCwd(result.root || dir)
      setEntries(result.items)
    } catch (err) {
      if (requestSeqRef.current !== seq) return
      setError(formatHouseArrestError(err, targetScope))
    } finally {
      if (requestSeqRef.current === seq) setIsLoading(false)
    }
  }

  useEffect(() => {
    if (initialBundleId?.trim()) {
      void loadContainer(initialBundleId, scope, rootDirForScope(scope))
    }
  }, [session, initialBundleId])

  const activeScope = loadedTarget?.scope ?? scope
  const rootDir = rootDirForScope(activeScope)
  const hasLoaded = loadedTarget !== null

  return (
    <PageCanvas
      pageTitle={tr("应用容器")}
      onRefresh={
        loadedTarget
          ? () => loadContainer(loadedTarget.bundleId, loadedTarget.scope, cwd)
          : undefined
      }
      trailingAction={loadedTarget && cwd !== rootDir
        ? barButton(tr("上一级"), "arrow.up", () => {
            void loadContainer(loadedTarget.bundleId, loadedTarget.scope, parentDirOf(cwd, loadedTarget.scope))
          })
        : undefined}
    >
      <BentoCard contentPadding={14} spacing={12}>
        <InputFieldSlot
          label="Bundle ID"
          value={bundleId}
          onChanged={setBundleId}
          placeholder="com.example.app"
          systemImage="app.dashed"
          monospaced
        />

        <SegmentedPills<ContainerScope>
          options={[
            { label: tr("文稿目录"), value: "documents" },
            { label: tr("完整沙盒"), value: "container" },
          ]}
          value={scope}
          onChanged={next => {
            setScope(next)
            if (bundleId.trim() && (hasLoaded || error)) {
              void loadContainer(bundleId, next, rootDirForScope(next))
            }
          }}
          tone="blue"
        />

        <PrimaryButton
          title={isLoading ? tr("打开中…") : tr("打开容器")}
          systemImage="folder.badge.person.crop"
          tone="blue"
          isDisabled={isLoading || !bundleId.trim()}
          action={() => { void loadContainer(bundleId, scope, rootDirForScope(scope)) }}
        />
      </BentoCard>

      <ContainerApps
        session={session}
        selectedId={bundleId.trim()}
        onSelect={app => {
          hapticTap()
          const nextScope = !app.supportsContainer && app.supportsDocuments ? "documents" : scope
          setScope(nextScope)
          setBundleId(app.bundleId)
          void loadContainer(app.bundleId, nextScope)
        }}
      />

      <TaskStatusSection
        isLoading={isLoading}
        loadingText={tr("正在读取容器目录…")}
        error={error}
        onRetry={() => {
          const target = loadedTarget
          if (target && target.bundleId === bundleId.trim() && target.scope === scope) {
            void loadContainer(target.bundleId, target.scope, cwd)
          } else {
            void loadContainer(bundleId, scope, rootDirForScope(scope))
          }
        }}
      />

      {loadedTarget ? (
        <AfcWorkspacePanel
          key={`${loadedTarget.bundleId}:${loadedTarget.scope}`}
          session={session}
          target={{ kind: "housearrest", bundleId: loadedTarget.bundleId, scope: loadedTarget.scope }}
          cwd={cwd}
          entries={entries}
          isLoading={isLoading}
          onNavigateDir={next => { void loadContainer(loadedTarget.bundleId, loadedTarget.scope, next) }}
          onRefresh={() => { void loadContainer(loadedTarget.bundleId, loadedTarget.scope, cwd) }}
          onError={message => setError(message ? formatHouseArrestError(message, loadedTarget.scope) : null)}
        />
      ) : null}
    </PageCanvas>
  )
}
