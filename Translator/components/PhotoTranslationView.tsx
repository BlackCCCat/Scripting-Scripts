import {
  Button, CaptureVideoPreviewView, GeometryReader, HStack, Image, MagnifyGesture, Menu,
  Navigation, NavigationStack, ProgressView, Rectangle, Script, Spacer, Text, VStack, ZStack, modifiers,
  useColorScheme, useEffect, useEffectEvent, useRef, useState,
} from "scripting"
import type { CameraControlParameter } from "scripting"
import { AUTO_LANGUAGE, LANGUAGE_OPTIONS } from "../constants"
import type { TranslatorEngineEntry } from "../types"
import { isLiveEngineAvailable } from "../utils/live_translation"
import {
  orientAlbumText, photoDisplayAspect, prepareAlbumPhoto, preparePhotoImage, recognizePhotoText,
  uprightTextBox, type TextTurn,
} from "../utils/photo_orientation"
import { translatePhoto, type PhotoTextBlock, type PhotoTranslation } from "../utils/photo_translation"
import { getExecutableEngines, loadTranslatorSettings } from "../utils/translator_settings"
import { EngineIcon } from "./EngineIcon"

type Camera = { session: AVCaptureSession; device: AVCaptureDevice; photo: AVCapturePhotoOutput }
type PageOrientation = Device.CurrentInterfaceOrientation | "landscape"
type Photo = { image: UIImage; aspect: number; textTurn?: TextTurn }
const SELECT_TEXT_MESSAGE = "点击文字区域选择内容，确认后翻译。"

function heldInterfaceOrientation(orientation: Device.Orientation): Device.CurrentInterfaceOrientation | null {
  // UIKit uses opposite landscape names for physical and interface orientation.
  if (orientation === "landscapeLeft") return "landscapeRight"
  if (orientation === "landscapeRight") return "landscapeLeft"
  return orientation === "portrait" || orientation === "portraitUpsideDown" ? orientation : null
}

function CameraOpeningCurtain({ dark, revealing }: { dark: boolean; revealing: boolean }) {
  const color = dark ? "black" : "white"
  const animation = { animation: Animation.easeOut(0.45), value: revealing }
  return <GeometryReader frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
    ignoresSafeArea={{ regions: "container", edges: "all" }}>
    {(proxy) => {
      const { width, height } = proxy.size
      const bleed = Math.max(120, proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom + 16)
      const halfHeight = height / 2 + bleed
      return <ZStack frame={{ width, height }}>
        <Rectangle fill={color} frame={{ width: width + bleed * 2, height: halfHeight + 1 }}
          position={{ x: width / 2, y: height / 4 - bleed / 2 }}
          offset={{ x: 0, y: revealing ? -halfHeight - 1 : 0 }}
          animation={animation} />
        <Rectangle fill={color} frame={{ width: width + bleed * 2, height: halfHeight + 1 }}
          position={{ x: width / 2, y: height * 3 / 4 + bleed / 2 }}
          offset={{ x: 0, y: revealing ? halfHeight + 1 : 0 }}
          animation={animation} />
        <Image systemName="camera.fill" font={52}
          foregroundStyle={dark ? "white" : "black"}
          position={{ x: width / 2, y: height / 2 }}
          opacity={revealing ? 0 : 1} animation={animation} />
      </ZStack>
    }}
  </GeometryReader>
}

function PhotoOverlay({ image, blocks, selecting, selected, onSelect, onTap, size, aspect, offset }: {
  image: UIImage
  blocks: PhotoTextBlock[]
  selecting: boolean
  selected: number[]
  onSelect: (index: number) => void
  onTap?: () => void
  size: { width: number; height: number }
  aspect: number
  offset?: { x: number; y: number }
}) {
  const width = Math.min(size.width, size.height * aspect)
  const height = width / aspect
  return (
    <ZStack frame={size} offset={offset}
      contentShape={onTap ? "rect" : undefined} clipped onTapGesture={onTap}>
      <Image image={image} resizable
        frame={{ width, height }}
        overlay={
          <ZStack frame={{ width, height }}>
            {blocks.map((block, index) => {
              const { x, y, width: w, height: h } = block.box
              const center = { x: (x + w / 2) * width, y: (1 - y - h / 2) * height }
              if (selecting) {
                const isSelected = selected.includes(index)
                return <Button key={index} buttonStyle="plain"
                  position={center}
                  accessibilityLabel={`${isSelected ? "已选中" : "选择"}：${block.text}`}
                  action={() => onSelect(index)}>
                  <Rectangle
                    fill={isSelected ? "rgba(0,122,255,0.24)" : "rgba(0,122,255,0.08)"}
                    stroke={isSelected ? "accentColor" : "white"}
                    frame={{ width: w * width, height: h * height }}
                    contentShape="rect" />
                </Button>
              }
              if (!block.translatedText.trim()) return null
              const boxWidth = Math.min(width, Math.max(48, w * width))
              const boxHeight = Math.min(height, Math.max(22, h * height))
              const fontSize = Math.max(7, Math.min(16, Math.sqrt(boxWidth * boxHeight / Math.max(1, block.translatedText.length) / 1.2)))
              return <Text key={index} font={fontSize}
                foregroundStyle="label" background="systemBackground" padding={2}
                lineLimit={Math.max(1, Math.floor(boxHeight / (fontSize * 1.2)))}
                multilineTextAlignment="center"
                frame={{ width: boxWidth, height: boxHeight, alignment: "center" }}
                position={{
                  x: Math.max(boxWidth / 2, Math.min(width - boxWidth / 2, center.x)),
                  y: Math.max(boxHeight / 2, Math.min(height - boxHeight / 2, center.y)),
                }}>
                {block.translatedText}
              </Text>
            })}
          </ZStack>
        } />
    </ZStack>
  )
}

export function PhotoTranslationView({ initialBatch = null, startInCamera = false, active = true, onClose }: {
  initialBatch?: CameraControlParameter | null
  startInCamera?: boolean
  active?: boolean
  onClose?: () => void
}) {
  const dismiss = Navigation.useDismiss()
  const colorScheme = useColorScheme()
  const settings = loadTranslatorSettings()
  const engines = getExecutableEngines(settings).filter(isLiveEngineAvailable)
  const [engineId, setEngineId] = useState(engines[0]?.id ?? "")
  const engine = engines.find((entry) => entry.id === engineId) ?? engines[0]
  const [sourceCode, setSourceCode] = useState(settings.defaultSourceLanguageCode)
  const [targetCode, setTargetCode] = useState(
    settings.defaultTargetLanguageCode === "zh-Hans" ? "auto" : settings.defaultTargetLanguageCode
  )
  const [camera, setCamera] = useState<Camera | null>(null)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const image = photo?.image ?? null
  const textLandscapeSide = photo?.textTurn === 90 ? "landscapeRight"
    : photo?.textTurn === -90 ? "landscapeLeft" : null
  const [photoLayoutOverride, setPhotoLayoutOverride] = useState<"portrait" | "landscape" | null>(null)
  const [result, setResult] = useState<PhotoTranslation | null>(null)
  const [recognizedBlocks, setRecognizedBlocks] = useState<PhotoTextBlock[]>([])
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [previewBlocks, setPreviewBlocks] = useState<PhotoTextBlock[]>([])
  const [controlsVisible, setControlsVisible] = useState(true)
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [openingPhase, setOpeningPhase] = useState<"idle" | "waiting" | "revealing">(
    active && startInCamera && !initialBatch ? "waiting" : "idle"
  )
  const [previewMounted, setPreviewMounted] = useState(false)
  const [translationHost] = useState(() => new Translation())
  const cameraRef = useRef<Camera | null>(null)
  const cameraOpenedOnceRef = useRef(false)
  const pinchStartZoomRef = useRef<number | null>(null)
  const stoppingRef = useRef<Promise<void>>(Promise.resolve())
  const revisionRef = useRef(0)
  const workingRef = useRef(false)
  const seenCaptureIds = useRef(new Set<string>())
  const aliveRef = useRef(true)
  const activeRef = useRef(active)
  const forcedOrientationRef = useRef<{
    target: PageOrientation
    held: Device.CurrentInterfaceOrientation | null
  } | null>(null)
  const previewAspectRef = useRef(Device.screen.width / Device.screen.height)
  activeRef.current = active
  const useGlass = Number.parseInt(Device.systemVersion, 10) >= 26
  const compactControls = Math.min(Device.screen.width, Device.screen.height) < 360
  const sideWidth = compactControls ? 96 : 116
  const sideButtonSize = compactControls ? 44 : 56

  function currentPageOrientation(): PageOrientation {
    return Device.interfaceOrientation ?? (previewAspectRef.current > 1 ? "landscape" : "portrait")
  }

  function setPageOrientation(target: PageOrientation) {
    forcedOrientationRef.current = { target, held: heldInterfaceOrientation(Device.orientation) }
    Device.supportedInterfaceOrientations = [target]
  }

  useEffect(() => {
    if (!active || (!Device.isiPhone && !Device.isiPad)) return
    const previous = Device.supportedInterfaceOrientations
    Device.supportedInterfaceOrientations = ["all"]
    const onOrientation = (orientation: Device.Orientation) => {
      const forced = forcedOrientationRef.current
      const held = heldInterfaceOrientation(orientation)
      if (!forced || !held || held === forced.held) return
      forcedOrientationRef.current = null
      Device.supportedInterfaceOrientations = ["all"]
    }
    Device.addOrientationListener(onOrientation)
    const held = heldInterfaceOrientation(Device.orientation)
    if (held?.startsWith("landscape") && currentPageOrientation() !== held) setPageOrientation(held)
    return () => {
      Device.removeOrientationListener(onOrientation)
      forcedOrientationRef.current = null
      if (!onClose || Device.isiPad) Device.supportedInterfaceOrientations = previous
    }
  }, [active])

  useEffect(() => {
    if (!activeRef.current || (!Device.isiPhone && !Device.isiPad) || !photo || photo.aspect === 1) return
    const landscape = photo.aspect > 1
    const current = currentPageOrientation()
    const held = heldInterfaceOrientation(Device.orientation)
    const target = held && held.startsWith("landscape") === landscape &&
      (held !== "portraitUpsideDown" || Device.isiPad)
      ? held
      : current.startsWith("landscape") === landscape ? current
        : landscape ? textLandscapeSide ?? "landscape" : "portrait"
    const pending = forcedOrientationRef.current?.target
    if (current !== target || (pending != null && pending !== target)) {
      setPageOrientation(target)
    }
  }, [photo])

  async function stopCamera() {
    const current = cameraRef.current
    cameraRef.current = null
    pinchStartZoomRef.current = null
    const previous = stoppingRef.current
    const stopping = current
      ? current.session.stopRunning().finally(() => current.session.dispose())
      : Promise.resolve()
    stoppingRef.current = Promise.all([previous, stopping]).then(() => {}, () => {})
    await stoppingRef.current
    if (aliveRef.current) setCamera(null)
  }

  async function startCamera() {
    if (workingRef.current || cameraRef.current?.session.isRunning) return
    workingRef.current = true
    setOpeningPhase(cameraOpenedOnceRef.current ? "idle" : "waiting")
    setPreviewMounted(false)
    setBusy(true)
    setMessage("正在打开相机…")
    const revision = ++revisionRef.current
    try {
      await stopCamera()
      const device = AVCaptureDevice.default("video")
      if (!device) throw new Error("当前设备没有可用相机，可从相册导入图片。")
      const session = new AVCaptureSession()
      const photo = new AVCapturePhotoOutput()
      const input = new AVCaptureDeviceInput(device)
      cameraRef.current = { session, device, photo }
      session.configure(() => {
        session.sessionPreset = "photo"
        if (!session.canAddInput(input) || !session.canAddOutput(photo)) throw new Error("无法配置相机。")
        session.addInput(input)
        session.addOutput(photo)
      })
      await session.startRunning()
      if (!aliveRef.current || revision !== revisionRef.current) {
        await stopCamera()
        return
      }
      cameraOpenedOnceRef.current = true
      setPhoto(null)
      setResult(null)
      setRecognizedBlocks([])
      setSelectedIds([])
      setPreviewBlocks([])
      setCamera(cameraRef.current)
      setMessage("")
    } catch (error) {
      await stopCamera()
      if (aliveRef.current && revision === revisionRef.current) {
        setOpeningPhase("idle")
        setMessage(error instanceof Error ? error.message : String(error))
      }
    } finally {
      workingRef.current = false
      if (aliveRef.current) setBusy(false)
    }
  }

  async function recognizeImage(nextImage: UIImage, options?: { previewAspect?: number; album?: true; fileAspect?: number }) {
    const { previewAspect, album, fileAspect } = options ?? {}
    const fromCamera = previewAspect != null
    const revision = ++revisionRef.current
    const initialPhoto = fromCamera ? null
      : { image: nextImage, aspect: fileAspect ?? photoDisplayAspect(nextImage) }
    if (initialPhoto) setPhoto(initialPhoto)
    setPhotoLayoutOverride(null)
    setResult(null)
    setRecognizedBlocks([])
    setSelectedIds([])
    setPreviewBlocks([])
    setControlsVisible(true)
    setBusy(true)
    setMessage("正在识别图片文字…")
    try {
      if (!fromCamera) await stopCamera()
      if (!aliveRef.current || revision !== revisionRef.current) return
      const recognition = await recognizePhotoText(nextImage, sourceCode, previewAspect)
      if (!aliveRef.current || revision !== revisionRef.current) return
      const oriented = album && initialPhoto
        ? orientAlbumText(recognition.image, initialPhoto.aspect, recognition.result.candidates)
        : null
      const blocks = recognition.result.candidates
        .filter((item) => item.content.trim() && item.boundingBox.width > 0 && item.boundingBox.height > 0)
        .map((item) => ({ text: item.content.trim(), translatedText: "", box: uprightTextBox(item.boundingBox, oriented?.textTurn) }))
      if (!blocks.length) throw new Error("没有识别到可选择的文字，请重新拍照或导入图片。")
      if (oriented) {
        setPhoto(oriented)
      } else if (fromCamera) {
        setPhoto({ image: recognition.image, aspect: photoDisplayAspect(recognition.image) })
      }
      setRecognizedBlocks(blocks)
      setMessage(SELECT_TEXT_MESSAGE)
      if (fromCamera) await stopCamera()
    } catch (error) {
      if (aliveRef.current && revision === revisionRef.current)
        setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      if (aliveRef.current && revision === revisionRef.current) setBusy(false)
    }
  }

  async function processImage(options: {
    engine?: TranslatorEngineEntry
    sourceCode?: string
    targetCode?: string
    recognized: Pick<PhotoTranslation, "blocks">
  }) {
    const revision = ++revisionRef.current
    setBusy(true)
    setControlsVisible(true)
    setResult(null)
    setPreviewBlocks(options.recognized.blocks.map((block) => ({ ...block, translatedText: "" })))
    try {
      await stopCamera()
      const selectedEngine = options.engine ?? engine
      if (!selectedEngine) throw new Error("请先在设置中启用翻译引擎。")
      const translated = await translatePhoto({
        engine: selectedEngine,
        sourceLanguageCode: options.sourceCode ?? sourceCode,
        targetLanguageCode: options.targetCode ?? targetCode,
        recognized: options.recognized,
        translationHost, isCurrent: () => aliveRef.current && revision === revisionRef.current,
        onProgress: (text) => { if (aliveRef.current && revision === revisionRef.current) setMessage(text) },
        onBlock: (index, translatedText) => {
          if (aliveRef.current && revision === revisionRef.current) {
            setPreviewBlocks((current) => current[index]?.translatedText === translatedText
              ? current
              : current.map((block, blockIndex) =>
                blockIndex === index ? { ...block, translatedText } : block
              ))
          }
        },
      })
      if (aliveRef.current && revision === revisionRef.current) {
        setResult(translated)
        setMessage("")
        setControlsVisible(false)
      }
    } catch (error) {
      if (aliveRef.current && revision === revisionRef.current) setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      if (aliveRef.current && revision === revisionRef.current) setBusy(false)
    }
  }

  function confirmSelection() {
    if (!image || !selectedIds.length || busy) return
    const blocks = recognizedBlocks.filter((_, index) => selectedIds.includes(index))
    void processImage({ recognized: { blocks } })
  }

  function resetSelection() {
    if (!image || !result || !recognizedBlocks.length || busy) return
    setResult(null)
    setPreviewBlocks([])
    setSelectedIds([])
    setControlsVisible(true)
    setMessage(SELECT_TEXT_MESSAGE)
  }

  async function capture() {
    const current = cameraRef.current
    if (!current || workingRef.current) return
    setOpeningPhase("idle")
    workingRef.current = true
    setBusy(true)
    let started = false
    try {
      const previewAspect = previewAspectRef.current
      const photo = await current.photo.capturePhoto({ codec: "jpeg" })
      if (aliveRef.current) {
        const prepared = preparePhotoImage(photo.image)
        started = true
        void recognizeImage(prepared, { previewAspect })
      }
    } catch (error) {
      if (aliveRef.current) setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      workingRef.current = false
      if (aliveRef.current && !started) setBusy(false)
    }
  }

  async function pickImage() {
    if (busy) return
    setBusy(true)
    let started = false
    try {
      const picked = await Photos.pick({ filter: PHPickerFilter.images(), limit: 1 })
      if (!picked.length) return
      const selected = await prepareAlbumPhoto(picked[0])
      if (!aliveRef.current || !activeRef.current) return
      if (!selected) throw new Error("无法读取所选图片。")
      started = true
      void recognizeImage(selected.image, { album: true, fileAspect: selected.fileAspect })
    } catch (error) {
      if (aliveRef.current) setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      if (aliveRef.current && !started) setBusy(false)
    }
  }

  const receiveBatch = useEffectEvent((batch: CameraControlParameter | null) => {
    if (!batch || seenCaptureIds.current.has(batch.captureId)) return
    const photo = batch.assets.find((asset) => asset.type === "photo")
    if (!photo) { setMessage("本次拍摄没有照片。"); return }
    try {
      const decoded = UIImage.fromFile(photo.filePath)
      if (!decoded) throw new Error("无法读取相机交付的照片。")
      const prepared = preparePhotoImage(decoded)
      seenCaptureIds.current.add(batch.captureId)
      void recognizeImage(prepared)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  })

  useEffect(() => {
    aliveRef.current = true
    if (initialBatch) receiveBatch(initialBatch)
    const unsubscribe = Script.onResume((event) => {
      if (!activeRef.current) return
      if (event.cameraControlParameter) receiveBatch(event.cameraControlParameter)
      else if (Script.env === "camera_control" && !cameraRef.current) void startCamera()
    })
    return () => {
      aliveRef.current = false
      revisionRef.current += 1
      unsubscribe()
      void stopCamera()
    }
  }, [])

  useEffect(() => {
    if (!active) {
      revisionRef.current += 1
      setOpeningPhase("idle")
      void stopCamera()
      return
    }
    if (startInCamera && !initialBatch) {
      setPhoto(null)
      setResult(null)
      setRecognizedBlocks([])
      setSelectedIds([])
      setPreviewBlocks([])
      setControlsVisible(true)
      void startCamera()
    }
  }, [active])

  useEffect(() => {
    if (!active || !camera || !previewMounted || image || openingPhase !== "waiting") return
    const timer = setTimeout(() => {
      void withAnimation(Animation.easeOut(0.45), () => setOpeningPhase("revealing"))
    }, 100)
    return () => clearTimeout(timer)
  }, [active, camera, previewMounted, image, openingPhase])

  useEffect(() => {
    if (openingPhase !== "revealing") return
    const timer = setTimeout(() => setOpeningPhase("idle"), 500)
    return () => clearTimeout(timer)
  }, [openingPhase])

  async function close() {
    revisionRef.current += 1
    setOpeningPhase("idle")
    setBusy(true)
    if (Device.isiPhone) setPageOrientation("portrait")
    await stopCamera()
    if (onClose) onClose()
    else dismiss()
  }

  function changeSource(code: string) {
    if (code === sourceCode) return
    setSourceCode(code)
    if (image && result) void processImage({ sourceCode: code, recognized: result })
  }

  function changeTarget(code: string) {
    if (code === targetCode) return
    setTargetCode(code)
    if (image && result) void processImage({ targetCode: code, recognized: result })
  }

  function changeEngine(nextEngine: TranslatorEngineEntry) {
    if (nextEngine.id === engine?.id) return
    setEngineId(nextEngine.id)
    if (image && result) void processImage({ engine: nextEngine, recognized: result })
  }

  const viewingCamera = !!camera && !image
  const photoLandscape = photo && (Device.isiPhone || Device.isiPad)
    ? (photoLayoutOverride != null ? photoLayoutOverride === "landscape"
      : photo.aspect !== 1 ? photo.aspect > 1 : undefined)
    : undefined
  const landscapeSide = photoLandscape
    ? (photoLayoutOverride == null ? textLandscapeSide : null) ??
      forcedOrientationRef.current?.target ?? heldInterfaceOrientation(Device.orientation)
    : currentPageOrientation()
  const landscapeTurn = landscapeSide === "landscapeLeft" ? -90 : 90
  const photoTurn = photoLandscape ? landscapeTurn : -landscapeTurn
  const showingCaptureSurface = !image && (viewingCamera || (active && startInCamera))
  const pageBackground = showingCaptureSurface ? "black" : image ? "systemBackground" : "systemGroupedBackground"
  const showOpeningCurtain = openingPhase !== "idle" ||
    (!cameraOpenedOnceRef.current && active && startInCamera && !camera && !image && !message)
  const sourcePicker = (width: number) => <Menu
    buttonStyle={useGlass ? "glass" : "bordered"}
    frame={{ width }}
    disabled={busy}
    label={<Text lineLimit={1} truncationMode="tail">
      {sourceCode === "auto" ? AUTO_LANGUAGE.label : LANGUAGE_OPTIONS.find((item) => item.code === sourceCode)?.label ?? sourceCode}
    </Text>}
  >
    {[AUTO_LANGUAGE, ...LANGUAGE_OPTIONS].map((option) => (
      <Button key={option.code} title={`${option.label}-${option.promptName}`} action={() => changeSource(option.code)} />
    ))}
  </Menu>
  const targetPicker = (width: number) => <Menu
    buttonStyle={useGlass ? "glass" : "bordered"}
    frame={{ width }}
    disabled={busy}
    label={<Text lineLimit={1} truncationMode="tail">
      {targetCode === "auto" ? "自动切换" : LANGUAGE_OPTIONS.find((item) => item.code === targetCode)?.label ?? targetCode}
    </Text>}
  >
    <Button title="自动切换（中文 ↔ 英语）" action={() => changeTarget("auto")} />
    {LANGUAGE_OPTIONS.map((option) => (
      <Button key={option.code} title={`${option.label}-${option.promptName}`} action={() => changeTarget(option.code)} />
    ))}
  </Menu>
  const enginePicker = (width?: number) => <Menu
    buttonStyle={useGlass ? "glass" : "bordered"}
    frame={width == null ? { maxWidth: "infinity" } : { width }}
    disabled={busy}
    label={<HStack spacing={8}>
      {engine ? <EngineIcon kind={engine.kind} mode={engine.config?.compatibilityMode} size={20} /> : null}
      <Text lineLimit={1} truncationMode="tail">{engine?.label ?? "没有可用的翻译引擎"}</Text>
      <Image systemName="chevron.up.chevron.down" font="caption2" />
    </HStack>}
  >
    {engines.map((item) => (
      <Button key={item.id} action={() => changeEngine(item)}>
        <HStack spacing={8}>
          <EngineIcon kind={item.kind} mode={item.config?.compatibilityMode} size={20} />
          <Text>{item.label}</Text>
          {engine?.id === item.id ? <Image systemName="checkmark" /> : null}
        </HStack>
      </Button>
    ))}
  </Menu>
  const albumButton = <Button
    buttonStyle={useGlass ? "glass" : "bordered"}
    frame={{ width: sideButtonSize, height: sideButtonSize }}
    disabled={busy}
    accessibilityLabel="从相册选择"
    action={() => { void pickImage() }}
  ><Image systemName="photo.on.rectangle" font="title2" /></Button>
  const captureButton = <Button
    buttonStyle="plain"
    frame={{ width: 76, height: 76 }}
    disabled={busy}
    accessibilityLabel={viewingCamera ? "拍照" : "打开相机"}
    action={() => { void (viewingCamera ? capture() : startCamera()) }}
  ><Image systemName={viewingCamera ? "circle.inset.filled" : "camera.circle.fill"}
    font={68} foregroundStyle={showingCaptureSurface ? "white" : "accentColor"} /></Button>
  const selectionButton = image && recognizedBlocks.length
    ? result ? <Button buttonStyle={useGlass ? "glass" : "bordered"}
        frame={{ width: compactControls ? 44 : 52, height: sideButtonSize }}
        disabled={busy}
        accessibilityLabel="重新选择识别文字"
        action={resetSelection}>
        <Image systemName="arrow.counterclockwise" font="title2" />
      </Button>
    : <Button buttonStyle="borderedProminent"
        frame={{ width: compactControls ? 44 : 52, height: sideButtonSize }}
        disabled={busy || !selectedIds.length}
        accessibilityLabel={`确认翻译已选中的 ${selectedIds.length} 处文字`}
        action={confirmSelection}>
        <Image systemName="checkmark" font="title" />
      </Button>
    : null
  const rotateButton = Device.isiPhone ? <Button
    buttonStyle={useGlass ? "glass" : "bordered"}
    frame={{ width: compactControls ? 44 : 52, height: sideButtonSize }}
    disabled={busy}
    accessibilityLabel="切换横竖屏"
    action={() => {
      const current = forcedOrientationRef.current?.target ?? currentPageOrientation()
      const target = (photoLandscape ?? current.startsWith("landscape")) ? "portrait" : "landscape"
      if (image) setPhotoLayoutOverride(target)
      setPageOrientation(target)
    }}
  ><Image systemName="rotate.right" font="title2" /></Button> : null
  const closeButton = <Button
    buttonStyle={useGlass ? "glass" : "bordered"}
    frame={{ width: sideButtonSize, height: sideButtonSize }}
    accessibilityLabel="退出拍照翻译"
    action={() => { void close() }}
  ><Image systemName="xmark" font="title2" /></Button>
  const status = image && recognizedBlocks.length && !result && !busy && message === SELECT_TEXT_MESSAGE
    ? `已选 ${selectedIds.length} 处，点击相册旁的勾选按钮翻译。`
    : message
  const statusText = status && !(image && busy)
    ? <Text foregroundStyle={showingCaptureSurface ? "white" : "label"}
        allowsHitTesting={false}
        padding={{ horizontal: 20, vertical: 8 }}>{status}</Text>
    : !camera && !image ? <Text foregroundStyle="secondaryLabel">拍照或从相册选择图片，再点选文字翻译。</Text> : null
  return (
    <NavigationStack background={pageBackground}><ZStack
      navigationBarVisibility="hidden"
      navigationBarBackButtonHidden
      tabBarVisibility="hidden"
      preferredColorScheme={showingCaptureSurface && !showOpeningCurtain ? "dark" : undefined}
      translationHost={translationHost}
      background={pageBackground}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      onCameraCaptureEvent={{
        isEnabled: viewingCamera && !busy,
        primaryAction: (event) => { if (event.phase === "ended") void capture() },
      }}
      simultaneousGesture={{
        gesture: MagnifyGesture()
          .onChanged(({ magnification }) => {
            const current = cameraRef.current
            if (!current || image || !Number.isFinite(magnification) || magnification <= 0) return
            const device = current.device
            const startZoom = pinchStartZoomRef.current ?? device.videoZoomFactor
            pinchStartZoomRef.current = startZoom
            const zoom = Math.max(device.minAvailableVideoZoomFactor,
              Math.min(device.maxAvailableVideoZoomFactor, startZoom * magnification))
            if (zoom !== device.videoZoomFactor) device.setVideoZoomFactor(zoom)
          })
          .onEnded(() => { pinchStartZoomRef.current = null }),
        isEnabled: viewingCamera && !busy,
      }}
    >
      {camera ? (
        <CaptureVideoPreviewView
          session={camera.session} videoDevice={camera.device}
          onAppear={() => setPreviewMounted(true)}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          opacity={image ? 0 : 1}
          ignoresSafeArea={{ regions: "container", edges: "all" }}
          accessibilityLabel="相机取景"
        />
      ) : null}
      <GeometryReader frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        {({ size, safeAreaInsets: insets }) => {
          const sceneLandscape = size.width > size.height
          // Resolve the layout once; all controls and overlays share this viewport.
          const landscape = photoLandscape ?? sceneLandscape
          const rotated = landscape !== sceneLandscape
          const canvas = rotated ? { width: size.height, height: size.width } : size
          const fullSize = {
            width: size.width + insets.leading + insets.trailing,
            height: size.height + insets.top + insets.bottom,
          }
          if (!photo) previewAspectRef.current = fullSize.width / fullSize.height
          const photoSize = rotated ? canvas : fullSize
          const languageWidth = Math.max(0, Math.floor((canvas.width - 84) / 2))
          const landscapeColumnWidth = Math.max(0, canvas.width - sideWidth - 44)
          const landscapeHeight = Math.max(0, canvas.height - 24)
          const landscapePickerWidth = Math.max(0, Math.floor((landscapeColumnWidth - 40) / 3))
          const footerPadding = Math.min(24, Math.max(0, (canvas.width - 2 * sideWidth - 76) / 2))
          const layout = modifiers().frame(canvas)
          if (rotated) {
            layout.clipped(true)
              .rotationEffect({ degrees: photoTurn, anchor: "center" })
              .frame({ width: size.width, height: size.height })
              .clipped(true)
          }
          return (
            <ZStack modifiers={layout}>
              {photo ? <PhotoOverlay image={photo.image} aspect={photo.aspect} size={photoSize}
                offset={rotated ? undefined : {
                  x: (insets.trailing - insets.leading) / 2,
                  y: (insets.bottom - insets.top) / 2,
                }}
                blocks={result?.blocks ?? (recognizedBlocks.length && !busy ? recognizedBlocks : previewBlocks)}
                selecting={!result && !busy && recognizedBlocks.length > 0}
                selected={selectedIds}
                onSelect={(index) => {
                  setSelectedIds((current) => current.includes(index)
                    ? current.filter((id) => id !== index) : [...current, index])
                  setMessage(SELECT_TEXT_MESSAGE)
                }}
                onTap={result && !busy ? () => setControlsVisible(!controlsVisible) : undefined}
              /> : null}
              {image && busy ? (
                <VStack spacing={10} padding={16}
                  glassEffect={useGlass ? { type: "rect", cornerRadius: 16 } : undefined}
                  background={useGlass ? undefined : "regularMaterial"}
                  clipShape={{ type: "rect", cornerRadius: 16 }}>
                  <ProgressView progressViewStyle="circular" controlSize="large" />
                  <Text font="subheadline">{message || "翻译中…"}</Text>
                </VStack>
              ) : null}
              {busy && !image && !showOpeningCurtain
                ? <ProgressView progressViewStyle="circular" controlSize="large" tint="white" /> : null}
              {controlsVisible ? (landscape ? (
                <HStack spacing={12}
                  modifiers={modifiers().padding({ horizontal: 16, vertical: 12 }).frame(canvas).clipped(true)}>
                  <VStack frame={{ width: landscapeColumnWidth, height: landscapeHeight }}>
                    <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
                      {sourcePicker(landscapePickerWidth)}
                      <Image systemName="arrow.right" frame={{ width: 16 }}
                        foregroundStyle={showingCaptureSurface ? "white" : "label"} />
                      {targetPicker(landscapePickerWidth)}
                      {enginePicker(landscapePickerWidth)}
                    </HStack>
                    <Spacer />
                    {statusText}
                    <Spacer />
                  </VStack>
                  <VStack spacing={8} frame={{ width: sideWidth, height: landscapeHeight }}>
                    {closeButton}
                    {rotateButton}
                    <Spacer minLength={0} />
                    {captureButton}
                    <Spacer minLength={0} />
                    {selectionButton ? <HStack spacing={8} frame={{ width: sideWidth }}>
                      {albumButton}
                      {selectionButton}
                    </HStack> : albumButton}
                  </VStack>
                </HStack>
              ) : (
                <VStack modifiers={modifiers().frame(canvas).clipped(true)} spacing={12}>
                  <HStack spacing={8} padding={{ horizontal: 16, top: 10 }}>
                    {sourcePicker(languageWidth)}
                    <Image systemName="arrow.right" foregroundStyle={showingCaptureSurface ? "white" : "label"} />
                    {targetPicker(languageWidth)}
                  </HStack>
                  <HStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>
                    {enginePicker()}
                  </HStack>
                  <Spacer />
                  {statusText}
                  <HStack spacing={0} frame={{ maxWidth: "infinity" }} padding={{ horizontal: footerPadding, bottom: 12 }}>
                    <HStack spacing={8} frame={{ width: sideWidth, alignment: "leading" }}>
                      {albumButton}
                      {selectionButton}
                    </HStack>
                    <Spacer minLength={0} />
                    {captureButton}
                    <Spacer minLength={0} />
                    <HStack spacing={8} frame={{ width: sideWidth, alignment: "trailing" }}>
                      {rotateButton}
                      {closeButton}
                    </HStack>
                  </HStack>
                </VStack>
              )) : null}
            </ZStack>
          )
        }}
      </GeometryReader>
      {showOpeningCurtain
        ? <CameraOpeningCurtain dark={colorScheme === "dark"} revealing={openingPhase === "revealing"} />
        : null}
    </ZStack></NavigationStack>
  )
}
