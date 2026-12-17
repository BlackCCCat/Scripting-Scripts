import { Script, useEffect, useState } from 'scripting'
const key = 'awake.changelog.seen'
export function useChangelog() {
  const [text, setText] = useState('')
  const [visible, show] = useState(false)
  useEffect(() => {
    let mounted = true
    FileManager.readAsString(`${Script.directory}/changelog.md`)
      .then((body) => {
        if (mounted && body.trim() && Storage.get<string>(key) !== body) {
          setText(body)
          show(true)
        }
      })
      .catch(console.warn)
    return () => {
      mounted = false
    }
  }, [])
  return {
    text,
    visible,
    show,
    markRead: () => {
      if (text && !Storage.set(key, text)) console.warn('未能保存更新日志阅读记录')
    },
  }
}
