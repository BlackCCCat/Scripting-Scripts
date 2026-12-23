import { Button, Image } from "scripting"
import { pageID } from "../services/BrowserMedia"
import type { Page, Player, Transport } from "../shared/types"

export function PlayButton({player, page, transport, title}: {
  player: Player, page?: Page, transport: Transport, title: string
}) {
  const pending = transport.pending.get(player.pid)
  const target = pending && pending.page === (page && pageID(page)) ? pending.playing : undefined
  const playing = target ?? page?.playing ?? transport.playing(player)
  const label = (playing ? "暂停 " : "播放 ") + title
  return <Button buttonStyle="borderless" disabled={!!pending} contentShape="rect"
    action={() => transport.perform(player, page)} help={label} accessibilityLabel={label}>
    <Image systemName={playing ? "pause.fill" : "play.fill"}
      font={13} frame={{width: 32, height: page ? 20 : 28}} contentShape="rect" />
  </Button>
}
