import { useEffect, useState } from "scripting"
import { displayLanguage, preference, subscribeLanguage } from "../core/language"

function snapshot() {
  const choice = preference()
  return { choice, locale: displayLanguage(choice) }
}

export function useLanguage() {
  const [language, setLanguage] = useState(snapshot)
  useEffect(() => {
    const update = () => {
      const next = snapshot()
      setLanguage(previous => previous.choice === next.choice && previous.locale === next.locale ? previous : next)
    }
    const unsubscribe = subscribeLanguage(update)
    update()
    return unsubscribe
  }, [])
  return language
}
