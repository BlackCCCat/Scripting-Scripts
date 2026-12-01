export type ZdicSection = {
  id?: string
  title: string
  lines: string[]
}

export function groupResultSections(sections: ZdicSection[]) {
  const pages = [
    { title: "释义", sections: [] as ZdicSection[] },
    { title: "古籍", sections: [] as ZdicSection[] },
    { title: "字形音韵", sections: [] as ZdicSection[] },
    { title: "近反义词", sections: [] as ZdicSection[] },
    { title: "翻译", sections: [] as ZdicSection[] },
  ]
  for (const section of sections) {
    if (!section.lines.length) continue
    const { id, title } = section
    const index =
      id === "kxzd" || id === "swjz" || /康熙字典|[说說]文解字/.test(title) ? 1
      : id === "zyzx" || id === "yyfy" || /字源字形|音[韵韻]方言/.test(title) ? 2
      : id === "syn" || /^近反[义義][词詞]$/.test(title) ? 3
      : id === "trans" || /^翻[译譯]$/.test(title) ? 4
      : 0
    if (id === "zyzx" || /字源字形/.test(title)) pages[index].sections.unshift(section)
    else pages[index].sections.push(section)
  }
  const available = pages.filter((page) => page.sections.length > 0)
  return available.length ? available : [pages[0]]
}

export function groupDefinitionLines(lines: string[]) {
  const groups: { pos: string; lines: string[] }[] = [{ pos: "", lines: [] }]
  for (const line of lines) {
    if (line.startsWith("词性 ")) groups.push({ pos: line.slice(3), lines: [] })
    else groups[groups.length - 1].lines.push(line)
  }
  return groups.filter((group) => group.pos || group.lines.length > 0)
}
