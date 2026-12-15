import { useEffect, useState } from "scripting"
import { languageState, subscribeLanguage } from "../core/language"

export function useLanguage() {
  const [language, setLanguage] = useState(languageState)
  useEffect(() => {
    const unsubscribe = subscribeLanguage(setLanguage)
    setLanguage(languageState())
    return unsubscribe
  }, [])
  return language
}
