import { useEffect, useState } from "scripting"
import { subscribeLanguage } from "../local/localization"

export function useLanguage() {
  const [, setRevision] = useState(0)
  useEffect(() => subscribeLanguage(() => setRevision(value => value + 1)), [])
}
