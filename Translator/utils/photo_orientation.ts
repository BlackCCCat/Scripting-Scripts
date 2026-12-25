const MAX_IMAGE_DIMENSION = 2000
const OCR_OPTIONS: Vision.TextRequestOptions = {
  recognitionLevel: "accurate",
  usesLanguageCorrection: true,
  minimumTextHeight: 0,
}

type Recognition = Awaited<ReturnType<typeof Vision.recognizeText>>

export type TextTurn = 90 | -90 | 180

export function orientAlbumText(image: UIImage, aspect: number, lines: Recognition["candidates"]) {
  const votes = new Map<TextTurn, { count: number; weight: number }>()
  let total = 0
  for (const line of lines) {
    const length = line.content.trim().length
    if (length < 4 || !line.corners) continue
    const { topLeft, topRight } = line.corners
    if (!topLeft || !topRight) continue
    const dx = (topRight.x - topLeft.x) * aspect
    const dy = topRight.y - topLeft.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.01) continue
    const weight = Math.min(length, 24)
    total += weight
    // Vision's line edge points along the text in a bottom-left coordinate space.
    const turn = Math.abs(dy) > 2 * Math.abs(dx) ? (dy < 0 ? 90 : -90)
      : Math.abs(dx) > 2 * Math.abs(dy) ? (dx < 0 ? 180 : 0) : null
    if (turn == null || turn === 0) continue
    const vote = votes.get(turn) ?? { count: 0, weight: 0 }
    vote.count += 1
    vote.weight += weight
    votes.set(turn, vote)
  }
  const textTurn = ([90, -90, 180] as const).find((turn) => {
    const vote = votes.get(turn)
    return vote != null && vote.count >= 2 && vote.weight >= total * 0.8
  })
  if (textTurn == null) return null
  try {
    return { image: image.rotated(-textTurn), aspect: textTurn === 180 ? aspect : 1 / aspect, textTurn }
  } catch {
    return null
  }
}

export function uprightTextBox(box: Recognition["candidates"][number]["boundingBox"], turn?: TextTurn) {
  const { x, y, width, height } = box
  if (turn === 90) return { x: 1 - y - height, y: x, width: height, height: width }
  if (turn === -90) return { x: y, y: 1 - x - width, width: height, height: width }
  if (turn === 180) return { x: 1 - x - width, y: 1 - y - height, width, height }
  return box
}

export async function prepareAlbumPhoto(selection: PHPickerResult): Promise<{
  image: UIImage
  fileAspect?: number
} | null> {
  if (typeof ImageIO !== "undefined" && typeof ImageIO.readMetadata === "function") {
    const path = await selection.imagePath().catch(() => null)
    if (path) {
      try {
        const metadata = await ImageIO.readMetadata(path).catch(() => null)
        const image = UIImage.fromFile(path)
        if (image) {
          const width = metadata?.pixelWidth ?? 0
          const height = metadata?.pixelHeight ?? 0
          const orientation = metadata?.orientation ?? 1
          // EXIF orientations 5-8 swap the displayed axes, including mirrored photos.
          const fileAspect = width > 0 && height > 0
            ? (orientation >= 5 && orientation <= 8 ? height / width : width / height)
            : undefined
          return { image: preparePhotoImage(image), fileAspect }
        }
      } finally {
        await FileManager.remove(path).catch(() => {})
      }
    }
  }
  const image = await selection.uiImage()
  return image ? { image: preparePhotoImage(image) } : null
}

export function preparePhotoImage(image: UIImage) {
  const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(image.width, image.height))
  if (scale === 1) return image
  return image.preparingThumbnail({
    width: Math.max(1, Math.round(image.width * scale)),
    height: Math.max(1, Math.round(image.height * scale)),
  }) ?? image
}

export function photoDisplayAspect(image: UIImage) {
  // Use the same displayed axes as Vision.
  try {
    const { width, height } = image.toPixels({ dataType: "data" })
    if (width > 0 && height > 0) return width / height
  } catch {
    // Older runtimes or oversized images may not provide pixel data.
  }
  return image.width / image.height
}

function cropToPreview(image: UIImage, result: Recognition, aspect: number) {
  if (!Number.isFinite(aspect) || aspect <= 0) return { image, result }
  const { width, height } = image
  if (Math.abs(width - height) >= 1 && (width >= height) !== (aspect >= 1)) return { image, result }
  const cropWidth = Math.min(width, height * aspect)
  const cropHeight = Math.min(height, width / aspect)
  if (Math.abs(cropWidth - width) < 1 && Math.abs(cropHeight - height) < 1) return { image, result }
  const x = (width - cropWidth) / 2
  const y = (height - cropHeight) / 2
  const candidates: Recognition["candidates"] = []
  for (const candidate of result.candidates) {
    const box = candidate.boundingBox
    const left = (box.x * width - x) / cropWidth
    const right = ((box.x + box.width) * width - x) / cropWidth
    const bottom = (box.y * height - y) / cropHeight
    const top = ((box.y + box.height) * height - y) / cropHeight
    // Match the viewfinder only when it won't cut off recognized text.
    if (left < 0 || right > 1 || bottom < 0 || top > 1) return { image, result }
    candidates.push({ ...candidate, boundingBox: { x: left, y: bottom, width: right - left, height: top - bottom } })
  }
  const cropped = candidates.length ? image.croppedTo({ x, y, width: cropWidth, height: cropHeight }) : null
  return cropped ? { image: cropped, result: { ...result, candidates } } : { image, result }
}

function supportedOcrLanguage(code: string) {
  if (code === "auto" || typeof Vision.getSupportedTextRecognitionLanguages !== "function") return undefined
  try {
    const languages = Vision.getSupportedTextRecognitionLanguages()
    return languages.find((language) => language === code) ??
      languages.find((language) => language.startsWith(`${code}-`))
  } catch {
    return undefined
  }
}

export async function recognizePhotoText(image: UIImage, sourceCode: string, previewAspect?: number) {
  const language = supportedOcrLanguage(sourceCode)
  const orientation = image.imageOrientation
  const result = await Vision.recognizeText(image, {
    ...OCR_OPTIONS,
    ...(language ? { recognitionLanguages: [language] } : { automaticallyDetectsLanguage: true }),
    ...(orientation && orientation !== "unknown" ? { orientation } : {}),
  })
  return previewAspect == null ? { image, result } : cropToPreview(image, result, previewAspect)
}
