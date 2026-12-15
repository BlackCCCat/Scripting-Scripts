import { pageSurface } from "./appearance";
import { tr } from "../core/i18n";
// 全部原始字段。能搜，点一行复制值。

import { List, Section, Text, useState } from "scripting";
import { RawRow } from "./common";

export function RawListPage({ title, rows }: { title: string; rows: [string, string][] }) {
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLowerCase();
  const shown = keyword
    ? rows.filter(([label, value]) => label.toLowerCase().includes(keyword) || value.toLowerCase().includes(keyword))
    : rows;

  return (
    <List {...pageSurface()}
      navigationTitle={title}
      navigationBarTitleDisplayMode="inline"
      searchable={{ value: query, onChanged: setQuery, prompt: tr("搜索字段") }}
    >
      <Section footer={<Text foregroundStyle="tertiaryLabel">{tr("共 {0} 项，点一行复制它的值。", shown.length)}</Text>}>
        {shown.map(([label, value]) => (
          <RawRow key={label} label={label} value={value} />
        ))}
      </Section>
    </List>
  );
}
