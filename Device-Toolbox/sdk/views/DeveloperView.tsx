import { tr } from "../../core/i18n";
import {
  HStack,
  ProgressView,
  Spacer,
  Text,
  VStack,
  useEffect,
  useState,
} from "scripting"
import { api } from "../runtime"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import {
  readDeveloperState,
  type DeveloperSnapshot,
} from "../remote/developer"
import {
  readDeveloperPersonalization,
  unmountDeveloperImage,
  uploadAndMountDeveloperImage,
  type DeveloperPersonalizationSnapshot,
} from "../remote/developerControl"
import { formatServiceBytes } from "./format"
import { TaskStatusSection } from "./TaskStatus"
import {
  BentoCard,
  CompactButton,
  DividerLine,
  GaugeBar,
  IconBadge,
  InputFieldSlot,
  KeyValueRow,
  MetricTile,
  PageCanvas,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  SegmentedPills,
  SunkenSlot,
  barButton,
  hapticError,
  hapticSuccess,
} from "./design"

interface DeveloperViewProps {
  session: DeviceSession
}

interface PickedLocalBytes {
  name: string
  bytes: Uint8Array
}

function fileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || path
}

async function pickBytesFile(): Promise<PickedLocalBytes | null> {
  const picked = await DocumentPicker.pickFiles({ allowsMultipleSelection: false })
  if (!picked || picked.length === 0) return null
  const path = picked[0]
  const data = FileManager.readAsDataSync(path)
  const bytes = data?.toUint8Array() ?? new Uint8Array(0)
  if (bytes.length === 0) {
    throw new Error(tr("所选文件为空或无法读取。"))
  }
  return { name: fileNameFromPath(path), bytes }
}

export function DeveloperView({ session }: DeveloperViewProps) {
  const [state, setState] = useState<DeveloperSnapshot | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // DDI state
  const [imageType, setImageType] = useState<string>(api.PERSONALIZED_IMAGE_TYPE)
  const [personalization, setPersonalization] = useState<DeveloperPersonalizationSnapshot | null>(null)
  const [pickedImage, setPickedImage] = useState<PickedLocalBytes | null>(null)
  const [pickedSig, setPickedSig] = useState<PickedLocalBytes | null>(null)
  const [pickedTrustCache, setPickedTrustCache] = useState<PickedLocalBytes | null>(null)
  const [mountPathInput, setMountPathInput] = useState("/System/Developer")
  const [ddiBusy, setDdiBusy] = useState(false)
  const [uploadPercent, setUploadPercent] = useState<number | null>(null)
  const [ddiNote, setDdiNote] = useState<string | null>(null)

  const load = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const snap = await readDeveloperState(session)
      setState(snap)
    } catch (err) {
      setError(describeError(err))
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [session])

  const handleReadNonce = async () => {
    if (ddiBusy) return
    setDdiBusy(true)
    setError(null)
    setDdiNote(null)
    try {
      const snap = await readDeveloperPersonalization(session, imageType)
      setPersonalization(snap)
      hapticSuccess()
      setDdiNote(tr("已读取 {0} 字节 Nonce", snap.nonceBytes))
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setDdiBusy(false)
    }
  }

  const handleUploadAndMount = async () => {
    if (ddiBusy || !pickedImage || !pickedSig) return
    setDdiBusy(true)
    setError(null)
    setDdiNote(null)
    setUploadPercent(0)
    try {
      await uploadAndMountDeveloperImage(session, {
        imageType,
        imageBytes: pickedImage.bytes,
        signatureBytes: pickedSig.bytes,
        trustCacheBytes: pickedTrustCache?.bytes,
        onProgress(sent, total) {
          setUploadPercent(total > 0 ? Math.round((sent / total) * 100) : 100)
        },
      })
      hapticSuccess()
      setDdiNote(tr("已上传并挂载 {0}", pickedImage.name))
      await load()
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setDdiBusy(false)
      setUploadPercent(null)
    }
  }

  const handleUnmount = async () => {
    if (ddiBusy) return
    const ok = await Dialog.confirm({
      title: tr("卸载开发者镜像"),
      message: tr("确定从 {0} 卸载当前开发者镜像吗？", mountPathInput.trim() || "/System/Developer"),
      confirmLabel: tr("卸载镜像"),
      cancelLabel: tr("取消"),
    })
    if (!ok) return

    setDdiBusy(true)
    setError(null)
    setDdiNote(null)
    try {
      await unmountDeveloperImage(session, mountPathInput)
      hapticSuccess()
      setDdiNote(tr("已卸载开发者镜像"))
      await load()
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setDdiBusy(false)
    }
  }

  return (
    <PageCanvas
      pageTitle={tr("开发者工具")}
      onRefresh={load}
      trailingAction={barButton(tr("刷新"), "arrow.clockwise", () => { void load() })}
    >
      <TaskStatusSection
        isLoading={isLoading}
        loadingText={tr("正在读取开发者镜像与调试服务…")}
        error={error}
        onRetry={() => { void load() }}
      />

      {state ? (
        <HStack spacing={10} frame={{ maxWidth: "infinity" }}>
          <MetricTile
            subtitle={tr("设备设置")}
            label={tr("开发者模式")}
            value={state.developerMode === null ? tr("未知") : state.developerMode ? tr("已开启") : tr("未开启")}
            tone={state.developerMode ? "green" : "orange"}
            systemName="hammer.fill"
          />
          <MetricTile
            label={tr("已挂载镜像")}
            value={String(state.mountedImages.length)}
            subtitle={state.debugService ? tr("已发现调试服务") : tr("未发现调试服务")}
            tone={state.mountedImages.length > 0 ? "indigo" : "neutral"}
            systemName="externaldrive.fill"
          />
        </HStack>
      ) : null}

          {state && state.mountedImages.length > 0 ? (
            <>
              <SectionHeader title={tr("已挂载镜像")} trailing={tr("{0} 个", state.mountedImages.length)} />
              {state.mountedImages.map((img, idx) => (
                <BentoCard key={`${img.imageType}:${idx}`} tone="indigo" contentPadding={14} spacing={8}>
                  <KeyValueRow label={tr("类型")} value={img.personalizedType ?? img.imageType} monospaced showDivider />
                  <KeyValueRow label={tr("挂载点")} value={img.mountPath ?? "—"} monospaced showDivider />
                  <KeyValueRow label={tr("签名长度")} value={`${img.signature.length} B`} monospaced />
                </BentoCard>
              ))}
            </>
          ) : null}

          <BentoCard tone="blue" contentPadding={16} spacing={12}>
            <HStack spacing={12} frame={{ maxWidth: "infinity" }}>
              <IconBadge systemName="cpu.fill" tone="blue" size={40} iconSize={18} />
              <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <Text font="subheadline" fontWeight="bold" foregroundStyle="label">
                  {tr("个性化信息与 Nonce 读取")}</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {tr("获取 BoardID / ChipID / ApNonce，用于 TSS 签发或镜像挂载诊断")}</Text>
              </VStack>
            </HStack>

            <SegmentedPills<string>
              options={[
                { label: tr("iOS 17+ 镜像"), value: api.PERSONALIZED_IMAGE_TYPE },
                { label: tr("旧版镜像"), value: api.LEGACY_IMAGE_TYPE },
              ]}
              value={imageType}
              onChanged={setImageType}
              tone="blue"
            />

            <SecondaryButton
              title={ddiBusy ? tr("读取中…") : tr("读取 Nonce 与硬件识别信息")}
              systemImage="key.viewfinder"
              tone="blue"
              isDisabled={ddiBusy}
              action={() => { void handleReadNonce() }}
            />

            {personalization ? (
              <SunkenSlot contentPadding={12} spacing={6}>
                <KeyValueRow label="Board ID" value={`0x${personalization.boardId.toString(16)}`} monospaced />
                <DividerLine />
                <KeyValueRow label="Chip ID" value={`0x${personalization.chipId.toString(16)}`} monospaced />
                <DividerLine />
                <KeyValueRow label={`Nonce (${personalization.nonceBytes}B)`} value={personalization.nonceHex || "-"} monospaced />
              </SunkenSlot>
            ) : null}
          </BentoCard>

          <BentoCard tone="indigo" contentPadding={16} spacing={12}>
            <SectionHeader title={tr("镜像文件")} />
            <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
              <CompactButton
                title={pickedImage ? tr("镜像: {0}", pickedImage.name) : tr("选镜像 (.dmg)")}
                systemImage="doc.fill"
                tone={pickedImage ? "green" : "indigo"}
                action={() => {
                  void pickBytesFile()
                    .then(res => { if (res) setPickedImage(res) })
                    .catch(e => setError(describeError(e)))
                }}
              />
              <CompactButton
                title={pickedSig ? tr("签名: {0}", pickedSig.name) : tr("选签名/Manifest")}
                systemImage="signature"
                tone={pickedSig ? "green" : "indigo"}
                action={() => {
                  void pickBytesFile()
                    .then(res => { if (res) setPickedSig(res) })
                    .catch(e => setError(describeError(e)))
                }}
              />
            </HStack>
            <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
              <CompactButton
                title={pickedTrustCache ? `TrustCache: ${pickedTrustCache.name}` : tr("可选 TrustCache")}
                systemImage="shield.lefthalf.filled"
                tone={pickedTrustCache ? "green" : "neutral"}
                action={() => {
                  void pickBytesFile()
                    .then(res => { if (res) setPickedTrustCache(res) })
                    .catch(e => setError(describeError(e)))
                }}
              />
              {pickedImage || pickedSig || pickedTrustCache ? (
                <CompactButton
                  title={tr("重置已选文件")}
                  tone="neutral"
                  action={() => {
                    setPickedImage(null)
                    setPickedSig(null)
                    setPickedTrustCache(null)
                  }}
                />
              ) : null}
              <Spacer />
            </HStack>

            {pickedImage && pickedSig ? (
              <Text font="caption2" foregroundStyle="secondaryLabel">
                {tr("镜像 {0} · 签名 {1}", formatServiceBytes(pickedImage.bytes.length), formatServiceBytes(pickedSig.bytes.length))}
              </Text>
            ) : null}

            {uploadPercent !== null ? (
              <SunkenSlot contentPadding={10} spacing={5}>
                <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
                  <ProgressView progressViewStyle="circular" controlSize="small" />
                  <Text font="caption" foregroundStyle="systemIndigo">{tr("正在上传开发者镜像…")} {uploadPercent}%</Text>
                </HStack>
                <GaugeBar percent={uploadPercent} tone="indigo" />
              </SunkenSlot>
            ) : null}

            {ddiNote ? <Text font="caption" foregroundStyle="systemGreen">{ddiNote}</Text> : null}

            <PrimaryButton
              title={ddiBusy ? tr("正在挂载…") : tr("上传并挂载镜像")}
              systemImage="arrow.up.doc.fill"
              tone="indigo"
              isDisabled={ddiBusy || !pickedImage || !pickedSig}
              action={() => { void handleUploadAndMount() }}
            />

          </BentoCard>
          <BentoCard contentPadding={16} spacing={12}>
            <InputFieldSlot
              label={tr("卸载目标路径")}
              value={mountPathInput}
              onChanged={setMountPathInput}
              placeholder="/System/Developer"
              systemImage="eject.fill"
              monospaced
            />
            <SecondaryButton
              title={tr("卸载开发者镜像")}
              systemImage="eject"
              tone="red"
              isDisabled={ddiBusy}
              action={() => { void handleUnmount() }}
            />
          </BentoCard>
    </PageCanvas>
  )
}
