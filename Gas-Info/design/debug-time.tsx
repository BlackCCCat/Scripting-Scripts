import { Script } from "scripting"
import { fetchOilPriceHistory, fetchOilPrices, matchProvince } from "../src/service"
import { getOilPriceSource } from "../src/settings"

async function main() {
  const t0 = Date.now()
  const data = await fetchOilPrices()
  const t1 = Date.now()
  const province = matchProvince(data.provinces, "河南") ?? data.provinces[0]
  let trendMs = -1
  let trendErr = ""
  try {
    await fetchOilPriceHistory(province.province, getOilPriceSource())
    trendMs = Date.now() - t1
  } catch (e) {
    trendMs = Date.now() - t1
    trendErr = e instanceof Error ? e.message : String(e)
  }
  const total = Date.now() - t0
  Script.exit(
    `prices=${t1 - t0}ms trend=${trendMs}ms total=${total}ms err=${trendErr || "-"}`
  )
}

void main()
