import { tr } from "../../core/i18n";
import {
  Button,
  HStack,
  Image,
  ProgressView,
  Spacer,
  Text,
  VStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import {
  preparePickedTestFile,
  removeTempTestFile,
  runFileBenchmark,
  runTunnelBenchmark,
  type BenchmarkProgress,
  type BenchmarkResult,
  type PreparedTestFile,
} from "../remote/benchmark"
import { formatBytes } from "../remote/service"
import {
  BentoCard,
  GaugeBar,
  IconBadge,
  KeyValueRow,
  MetricTile,
  PageCanvas,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  SegmentedPills,
  StatusPill,
  hapticError,
  hapticSuccess,
  hapticTap,
} from "./design"

interface BenchmarkViewProps {
  session: DeviceSession
}

const SIZE_OPTIONS = [
  { value: 5, label: "5 MB" },
  { value: 10, label: "10 MB" },
  { value: 25, label: "25 MB" },
]

export function BenchmarkView({ session }: BenchmarkViewProps) {
  const [pickedFile, setPickedFile] = useState<PreparedTestFile | null>(null)
  const [isPicking, setIsPicking] = useState(false)
  const [sizeMB, setSizeMB] = useState(10)
  const [isRunning, setIsRunning] = useState(false)
  const [progress, setProgress] = useState<BenchmarkProgress | null>(null)
  const [result, setResult] = useState<BenchmarkResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const tempPathRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      mountedRef.current = false
      const stale = tempPathRef.current
      tempPathRef.current = null
      if (stale) void removeTempTestFile(stale)
    }
  }, [])

  async function handlePickTestFile() {
    if (isPicking || isRunning) return
    hapticTap()
    setError(null)
    setIsPicking(true)
    try {
      const paths = await DocumentPicker.pickFiles({
        allowsMultipleSelection: false,
        shouldShowFileExtensions: true,
      })
      const filePath = paths[0]
      if (!filePath) return
      const prepared = await preparePickedTestFile(filePath)
      if (!mountedRef.current) {
        await removeTempTestFile(prepared.tempPath)
        return
      }
      const previousTemp = tempPathRef.current
      tempPathRef.current = prepared.tempPath
      if (previousTemp && previousTemp !== prepared.tempPath) {
        void removeTempTestFile(previousTemp)
      }
      setPickedFile(prepared)
      hapticSuccess()
    } catch (pickError) {
      if (mountedRef.current) {
        setError(tr("选择文件失败：{0}", describeError(pickError)))
        hapticError()
      }
    } finally {
      if (mountedRef.current) setIsPicking(false)
    }
  }

  async function handleRunFile() {
    if (isRunning) return
    if (!pickedFile) {
      setError(tr("请先从文件 App 选择一个要测速的文件。"))
      hapticError()
      return
    }
    setIsRunning(true)
    setError(null)
    setProgress(null)
    try {
      const next = await runFileBenchmark(session, pickedFile, update => {
        if (mountedRef.current) setProgress(update)
      })
      if (mountedRef.current) {
        setResult(next)
        hapticSuccess()
      }
    } catch (benchError) {
      if (mountedRef.current) {
        setError(describeError(benchError))
        hapticError()
      }
    } finally {
      if (mountedRef.current) {
        setIsRunning(false)
        setProgress(null)
      }
    }
  }

  async function handleRunSynthetic() {
    if (isRunning) return
    setIsRunning(true)
    setError(null)
    setProgress(null)
    try {
      const next = await runTunnelBenchmark(session, sizeMB, update => {
        if (mountedRef.current) setProgress(update)
      })
      if (mountedRef.current) {
        setResult(next)
        hapticSuccess()
      }
    } catch (benchError) {
      if (mountedRef.current) {
        setError(describeError(benchError))
        hapticError()
      }
    } finally {
      if (mountedRef.current) {
        setIsRunning(false)
        setProgress(null)
      }
    }
  }

  const progressPct = progress ? Math.round((progress.transferred / Math.max(progress.total, 1)) * 100) : 0
  const phaseLabel =
    progress?.phase === "upload" ? tr("上行写入") : progress?.phase === "download" ? tr("下行回读") : tr("清理远端")
  const verifyLabel = !result?.verified
    ? tr("未校验")
    : result.verifyEngine === "sha256"
      ? tr("SHA-256 通过")
      : tr("抽样校验通过")

  return (
    <PageCanvas
        pageTitle={tr("传输测速")}
      >
        <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <SectionHeader title={tr("文件测速")} trailing={tr("SHA-256 校验")} />
          <BentoCard contentPadding={16} spacing={12}>
            <Button buttonStyle="plain" action={handlePickTestFile}>
                <HStack spacing={12} frame={{ maxWidth: "infinity", minHeight: 48 }} contentShape="rect">
                  <IconBadge
                    systemName={pickedFile ? "doc.fill" : "doc.badge.plus"}
                    tone={pickedFile ? "green" : "blue"}
                    size={38}
                    iconSize={16}
                  />
                  <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    <Text font="subheadline" fontWeight="semibold" foregroundStyle="label" lineLimit={1} truncationMode="middle">
                      {pickedFile ? pickedFile.name : tr("选择本地文件")}
                    </Text>
                    <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
                      {pickedFile
                        ? tr("文件大小 {0} · 点击更换", formatBytes(pickedFile.byteLength))
                        : isPicking
                          ? tr("正在拷贝至临时目录…")
                          : tr("上传到设备后读回并校验")}
                    </Text>
                  </VStack>
                  <Image systemName="chevron.right" font={12} fontWeight="semibold" foregroundStyle="tertiaryLabel" />
                </HStack>
            </Button>

            {pickedFile ? (
              <PrimaryButton
                title={isRunning ? tr("测速运行中…") : tr("开始文件测速")}
                systemImage="arrow.up.arrow.down.circle.fill"
                tone="coral"
                isBusy={isRunning}
                action={handleRunFile}
              />
            ) : null}
          </BentoCard>
        </VStack>

        <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <SectionHeader title={tr("模拟数据测速")} trailing={tr("选择传输量")} />
          <BentoCard contentPadding={16} spacing={12}>
            <SegmentedPills options={SIZE_OPTIONS} value={sizeMB} onChanged={setSizeMB} isDisabled={isRunning} />
            <SecondaryButton
              title={isRunning ? tr("测速运行中…") : tr("开始 {0} MB 双向测速", sizeMB)}
              systemImage="gauge.with.needle.fill"
              tone="indigo"
              isBusy={isRunning}
              action={handleRunSynthetic}
            />
          </BentoCard>
        </VStack>

        {isRunning && progress ? (
          <BentoCard tone={progress.phase === "download" ? "green" : "coral"} contentPadding={16} spacing={10}>
            <HStack spacing={10} frame={{ maxWidth: "infinity" }}>
              <ProgressView tint="accentColor" />
              <Text font="subheadline" fontWeight="semibold" foregroundStyle="label">
                {phaseLabel}
              </Text>
              <Spacer />
              <Text font="subheadline" fontWeight="bold" monospaced foregroundStyle="label">
                {progressPct}%
              </Text>
            </HStack>
            <GaugeBar
              percent={progressPct}
              tone={progress.phase === "download" ? "green" : "coral"}
              height={7}
            />
          </BentoCard>
        ) : null}

        {error ? (
          <BentoCard tone="red" contentPadding={14} spacing={6}>
            <HStack alignment="top" spacing={8}>
              <Image systemName="exclamationmark.triangle.fill" font={15} foregroundStyle="systemRed" />
              <Text font="footnote" foregroundStyle="systemRed" textSelection frame={{ maxWidth: "infinity", alignment: "leading" }}>
                {error}
              </Text>
            </HStack>
          </BentoCard>
        ) : null}

        {result ? (
          <VStack alignment="leading" spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <SectionHeader
              title={tr("实测结果：{0}", result.label)}
              trailing={formatBytes(result.totalBytes)}
              tone="green"
            />
            <HStack spacing={10} frame={{ maxWidth: "infinity" }}>
              <MetricTile
                label={tr("上行速率")}
                value={`${result.uploadMBps.toFixed(2)} MB/s`}
                subtitle={tr("耗时 {0}s", result.uploadSeconds.toFixed(2))}
                systemName="arrow.up.circle.fill"
                tone="coral"
                monospaced
              />
              <MetricTile
                label={tr("下行速率")}
                value={`${result.downloadMBps.toFixed(2)} MB/s`}
                subtitle={tr("耗时 {0}s", result.downloadSeconds.toFixed(2))}
                systemName="arrow.down.circle.fill"
                tone="green"
                monospaced
              />
            </HStack>

            <BentoCard contentPadding={15} spacing={10}>
              <KeyValueRow label={tr("写入完成耗时")} value={`${result.uploadCloseMs} ms`} monospaced showDivider />
              {result.localReadMs !== undefined ? (
                <KeyValueRow label={tr("本地读盘耗时")} value={`${Math.round(result.localReadMs)} ms`} monospaced showDivider />
              ) : null}
              {result.verifyMs !== undefined && result.verifyMs > 0 ? (
                <KeyValueRow
                  label={result.verifyEngine === "sha256" ? tr("SHA-256 校验耗时") : tr("数据校验耗时")}
                  value={`${Math.round(result.verifyMs)} ms`}
                  monospaced
                  showDivider
                />
              ) : null}
              <HStack spacing={10} frame={{ maxWidth: "infinity" }}>
                <Text font="subheadline" foregroundStyle="secondaryLabel">
                  {tr("数据完整性校验")}</Text>
                <Spacer />
                <StatusPill
                  text={verifyLabel}
                  tone={result.verified ? "green" : "neutral"}
                  showDot={result.verified}
                />
              </HStack>
            </BentoCard>
          </VStack>
        ) : null}

    </PageCanvas>
  )
}
