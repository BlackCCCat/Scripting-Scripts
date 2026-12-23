import { execute } from "../macos/Native"
import { Divider, HStack, Image, ProgressView, Spacer, Text, VStack, useEffect, useMemo, useState } from "scripting"
import { PlayButton } from "../components/PlayButton"
import { VolumeControls } from "../components/VolumeControls"
import { SoundWriter, percent } from "../macos/System"
import { adjustPage, PageIcons, pageID, pageScript, parsePages, previewPages } from "../services/BrowserMedia"
import { browserMessage } from "../services/Playback"
import type { Adjustment, Browser, Page, Player, Sound, Transport } from "../shared/types"

type Actions = {player?: Player, transport: Transport}
function PageRow({page, compact, player, transport}: {page: Page, compact: boolean} & Actions) {
  const id = pageID(page)
  const live = player?.pages?.find(p => pageID(p) === id)
  const [local, setSound] = useState<Sound | null>()
  const sound = local === undefined ? page : local
  const writer = useMemo(() => new SoundWriter(patch => adjustPage(page, patch), setSound), [id])
  const icon = useMemo(() => page.icon ? UIImage.fromBase64String(page.icon) : null, [page.icon])
  const change = (patch: Adjustment) => {
    setSound(s => ({...(s ?? page), ...patch}))
    void writer.change(patch)
  }
  return <VStack spacing={compact ? 3 : 6} padding={{top: 7, bottom: 3}}>
    <HStack spacing={9}>
      {icon ? <Image image={icon} resizable frame={{width: 20, height: 20}} /> :
        <Image systemName="globe" foregroundStyle="secondaryLabel" />}
      <Text font={compact ? 12 : 14} fontWeight="medium" lineLimit={1} help={page.title}>{page.title}</Text>
      <Spacer minLength={0} />
      {player && <PlayButton player={player} page={live ?? page} title={page.title} transport={transport} />}
    </HStack>
    {sound ? <VolumeControls title={page.title} compact={compact} muted={sound.muted} level={sound.level}
      adjust={v => change({level: percent(v)})} toggle={() => change({muted: !sound.muted})} />
      : <Text font="callout" foregroundStyle="systemOrange">网页已变化或拒绝调节，请重新展开。</Text>}
  </VStack>
}

const favicons = new PageIcons()

type Details = {pages: Page[], message?: string, ids?: string}
export type PageCache = {pages?: Page[]}

// Mounted only while expanded. A tab change cancels both the current read and
// its icon retry, so neither can reopen a collapsed browser.
export function BrowserPages({browser, compact, player, transport, cache}: {
  browser: Browser, compact: boolean, cache: PageCache
} & Actions) {
  const known = useMemo(() => player?.pages && favicons.apply(player.pages), [player?.pages])
  const ids = known?.map(pageID).sort().join(",")
  const [loaded, setLoaded] = useState<Details>()
  // Status already contains working controls. Only fetch the labels and
  // missing icons after disclosure. Titles live only in the mounted row.
  const details = loaded && loaded.ids === ids ? loaded :
    known?.length ? {pages: previewPages(known, cache.pages)} : undefined
  const error = player?.error
  useEffect(() => {
    if (error) { setLoaded(undefined); cache.pages = undefined; return }
    function setDetails(value: Details) {
      cache.pages = value.pages
      setLoaded({...value, ids})
    }
    let cancelled = false
    let timer: number | undefined
    async function load() {
      const raw = await execute(pageScript(browser, undefined, false, ids ? known : undefined))
      if (cancelled) return
      const pages = favicons.apply(parsePages(browser, raw))
      setDetails({pages, message: browserMessage(browser, raw) || "未发现可调节的播放器。"})
      const missing = pages.filter(p => !p.icon)
      if (missing.length) timer = setTimeout(async () => {
        const extra = await execute(pageScript(browser, undefined, false, missing)).catch(() => "")
        if (cancelled || !extra) return
        favicons.apply(parsePages(browser, extra))
        setDetails({pages: favicons.apply(pages)})
      }, 220)
    }
    void load().catch(() => { if (!cancelled) setDetails({pages: [], message: "无法读取网页，请刷新后重试。"}) })
    return () => { cancelled = true; if (timer != null) clearTimeout(timer) }
  }, [browser, ids, error])

  return <VStack spacing={0} padding={{leading: compact ? 17 : 23}}>
    {error || !details?.pages.length ? <VStack spacing={6}>
      <Divider />
      {error || details ? <Text font="caption" foregroundStyle="secondaryLabel">{error || details?.message || ""}</Text>
        : <ProgressView controlSize="small" />}
    </VStack> : details.pages.map(p => <VStack key={pageID(p)} spacing={0}>
      <Divider />
      <PageRow page={p} compact={compact} player={player} transport={transport} />
    </VStack>)}
  </VStack>
}
