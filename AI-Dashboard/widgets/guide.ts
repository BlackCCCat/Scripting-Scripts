import type { DashboardLanguage } from "../utils/localization"

export const widgetGuideMarkdown: Record<DashboardLanguage, string> = {
  zh: `# 选好账号，再排卡片

1. 添加或编辑账号时，给需要单独显示的账号设置唯一的**小组件参数**。例如，把两个 Codex 账号分别设为 \`cx1\` 和 \`cx2\`。卡片标题仍用供应商名称。保存后，修改账号名称不影响匹配。
2. 在桌面添加 **Scripting** 小组件，选择尺寸和 **AI Dashboard** 脚本。编辑小组件，在**参数**栏填写要显示的账号或供应商。
3. 想先看效果，可以到**设置 → 小组件预览**，选择**优先真实数据**。预览不会修改桌面配置，每个小组件都要单独填写参数。

## 参数怎么填

- **指定账号**用自己设置的参数。每个参数必须唯一，不区分大小写，不能与供应商名称、别名或 ID 重复，也不能包含空格、双引号、逗号或分号。
- 未设置参数的账号仍可按账号名称匹配。设置后，请把原来填写账号名称的小组件改为使用新参数。
- **指定供应商**可用 ID、名称或别名，如 \`codex\`、\`copilot\`。多个参数可用逗号、分号或空格分隔。名称含空格时请用逗号。例如，填写 \`cx2,cx1,deepseek\`。混填时，每个供应商 ID 选一张卡，直接指定的账号独立显示。
- **留空**时按看板顺序选卡。只填一个供应商 ID 时也按该供应商的顺序选卡。小号和中号取第一张，大号最多两张，特大号最多三张。
- 同一供应商的单额度账号可两两合并为一张卡，钱包和 Muse 除外。想分开显示，请给每个账号设置不同的参数，并在大号或特大号中逐个填写。
- 未匹配的参数会跳过，不用其他账号补位。若没有匹配结果，请检查账号是否已添加、参数是否已保存。

## 不同尺寸怎么排

卡片按填写顺序从左到右、从上到下排列。下列示例中的 \`cx1\` 和 \`cx2\` 需要先在账号中设置。

- **小号**显示一张卡。填 \`cx1\` 只看这个账号。
- **中号**最多显示两个不同供应商。填 \`codex,copilot\` 并排显示两张小卡。填 \`cx2,cx1\` 只显示排在前面的 \`cx2\`，使用中卡样式。
- **大号**最多 4 张。1–2 张用中卡竖排。填 \`cx2,cx1,deepseek\`，上排是两张 Codex 小卡，下排是 DeepSeek 中卡。4 张时为两行两列。
- **特大号**最多 6 张。1–3 张用中卡竖排。4 张为两小两中，5 张为四小一中，6 张全是小卡。4–6 张时横版两行，竖版三行。可试填 \`cx2, cx1, deepseek, copilot, claude, workbuddy\`。

## 刷新与同步

- 点击刷新图标或旁边的更新时间，只查询当前卡片。合并卡会刷新卡内两个账号。
- 多个小组件同时刷新同一账号时，会尽量共用一次查询并同步结果。查询结束后可立即再次手动刷新。
- 在**设置 → 桌面小组件 → 小组件刷新间隔**调整后台刷新，默认 30 分钟。实际唤醒时间由系统安排。唤醒时只检查当前显示的账号，数据缺失或已满 3 分钟时可重新查询。遇到限流或网络错误会保留已有数据，稍后重试。
- 要刷新所有参与全局刷新的账号，可在「快捷指令」中添加「运行意图脚本」操作并选择 **AI Dashboard**。

## 样式与隐私

- **小组件进度样式**默认自动。小卡的单额度用马蹄环，多额度用进度条，钱包显示金额。也可选择胶囊、分段、指针或脉冲。添加或编辑账号时设置的供应商样式优先，对该供应商的所有账号生效。并排小卡沿用各自的样式和水印。
- 开启**小组件账号隐私保护**可遮罩合并卡中的账号标识。开启**用量标识适配透明模式**后，余量越少，状态圆点越小，耗尽时显示空心圆。`,

  "zh-Hant": `# 選好帳號，再排列卡片

1. 新增或編輯帳號時，為需要單獨顯示的帳號設定唯一的**小組件參數**。例如，將兩個 Codex 帳號分別設為 \`cx1\` 和 \`cx2\`。卡片標題仍使用供應商名稱。儲存後，即使變更帳號名稱也能照常使用。
2. 在桌面加入 **Scripting** 小組件，選擇尺寸和 **AI Dashboard** 腳本。編輯小組件，在**參數**欄填入要顯示的帳號或供應商。
3. 想先看效果，可到**設定 → 小組件預覽**，選擇**優先真實資料**。預覽不會變更桌面設定，每個小組件都要分別填寫參數。

## 如何填寫參數

- **指定帳號**時，請使用自行設定的參數。每個參數必須唯一，不分大小寫，不可與供應商名稱、別名或 ID 重複，也不能包含空格、雙引號、逗號或分號。
- 尚未設定參數的帳號仍可依帳號名稱比對。設定後，請將原本填寫帳號名稱的小組件改用新參數。
- **指定供應商**可用 ID、名稱或別名，例如 \`codex\`、\`copilot\`。多個參數可用逗號、分號或空格分隔。名稱含空格時請用逗號。例如，填入 \`cx2,cx1,deepseek\`。混用時，每個供應商 ID 選取一張卡，直接指定的帳號會獨立顯示。
- **留空**時依看板順序選取卡片。只填一個供應商 ID 時，則依該供應商的帳號順序選取。小號和中號取第一張，大號最多兩張，特大號最多三張。
- 同一供應商的單額度帳號可兩兩合併為一張卡，錢包和 Muse 除外。若要分開顯示，請為每個帳號設定不同的參數，並在大號或特大號中逐一填入。
- 找不到對應帳號的參數會略過，不會用其他帳號補位。若沒有符合的結果，請確認已新增帳號並儲存參數。

## 各尺寸的排列方式

卡片依填寫順序由左至右、由上至下排列。下列範例中的 \`cx1\` 和 \`cx2\` 需要先在帳號中設定。

- **小號**顯示一張卡。填入 \`cx1\` 只看這個帳號。
- **中號**最多顯示兩個不同供應商。填入 \`codex,copilot\` 並排顯示兩張小卡。填入 \`cx2,cx1\` 只顯示排在前面的 \`cx2\`，使用中卡樣式。
- **大號**最多 4 張。1–2 張用中卡直排。填入 \`cx2,cx1,deepseek\`，上排是兩張 Codex 小卡，下排是 DeepSeek 中卡。4 張時為兩行兩欄。
- **特大號**最多 6 張。1–3 張用中卡直排。4 張為兩小兩中，5 張為四小一中，6 張全是小卡。4–6 張時橫向兩行，直向三行。可試填 \`cx2, cx1, deepseek, copilot, claude, workbuddy\`。

## 刷新與同步

- 點按刷新圖示或旁邊的更新時間，只查詢目前這張卡。合併卡會刷新卡內的兩個帳號。
- 多個小組件同時刷新同一帳號時，會盡量共用一次查詢並同步結果。查詢結束後可立即再次手動刷新。
- 在**設定 → 桌面小組件 → 小組件刷新間隔**調整背景刷新，預設為 30 分鐘。實際喚醒時間由系統安排。喚醒時只檢查目前顯示的帳號，資料缺漏或已滿 3 分鐘時可重新查詢。遇到流量限制或網路錯誤會保留現有資料，稍後重試。
- 若要刷新所有參與全域刷新的帳號，可在「捷徑」中加入「執行意圖腳本」動作並選擇 **AI Dashboard**。

## 樣式與隱私

- **小組件進度樣式**預設為自動。小卡的單額度使用馬蹄環，多額度使用進度條，錢包顯示金額。也可選擇膠囊、分段、指針或脈衝。新增或編輯帳號時設定的供應商樣式優先，適用於該供應商的所有帳號。並排小卡沿用各自的樣式和浮水印。
- 開啟**小組件帳號隱私保護**可遮蔽合併卡中的帳號識別資訊。開啟**用量標識適配透明模式**後，剩餘額度越少，狀態圓點越小，用盡時顯示空心圓。`,

  en: `# Choose accounts and arrange cards

1. When adding or editing an account, give it a unique value in **Widget Parameters** to show it separately. For example, assign \`cx1\` and \`cx2\` to two Codex accounts. The card title uses the provider name. Renaming an account won’t change its parameter.
2. Add a **Scripting** widget to your Home Screen or desktop. Choose a size and the **AI Dashboard** script. Edit the widget and enter your selection in **Parameters**.
3. To check the layout first, go to **Settings → Widget Preview** and choose **Prefer Live Data**. Preview changes don’t apply to your desktop. Set the parameters on each widget separately.

## Choose what to show

- **Account parameters** are case insensitive. Each must be unique and cannot match a provider name, alias, or ID. Avoid spaces, double quotes, commas, and semicolons within a parameter.
- Account names still work until you assign a parameter. Then replace the account name with the new parameter in any existing widgets that use it.
- **Provider IDs**, names, and aliases also work. Try \`codex\` or \`copilot\`. Separate entries with commas, semicolons, or spaces. Use commas for names with spaces. You can mix IDs and account parameters, as in \`cx2,cx1,deepseek\`. In a list, each provider ID selects one card. An account selected by its own parameter stays separate.
- **Leave Parameters blank** to follow dashboard order. Enter just one provider ID to follow that provider’s account order. Small and Medium take the first card, Large takes up to two, and Extra Large takes up to three.
- Two single-quota accounts from the same provider can share a card. Wallets and Muse are excluded. To show separate cards, assign different parameters and enter them individually on a Large or Extra Large widget.
- Unmatched entries are skipped. Other accounts won’t fill the gaps. If nothing matches, check that you added the accounts and saved their parameters.

## Layout by size

Cards follow the order entered, left to right and then top to bottom. The examples assume you’ve assigned \`cx1\` and \`cx2\` to two Codex accounts.

- **Small** shows one card. Enter \`cx1\` to see just that account.
- **Medium** shows up to two different providers. Enter \`codex,copilot\` for two small cards side by side. With \`cx2,cx1\`, only \`cx2\` appears, as a medium card.
- **Large** fits up to 4 cards. One or two medium cards stack vertically. With \`cx2,cx1,deepseek\`, two small Codex cards sit above one medium DeepSeek card. Four cards form a 2 × 2 grid.
- **Extra Large** fits up to 6 cards. Up to three medium cards stack vertically. Four matches give two small and two medium cards, five give four small and one medium, and six give all small cards. With 4–6 cards, landscape uses two rows and portrait uses three. Try \`cx2, cx1, deepseek, copilot, claude, workbuddy\`.

## Refresh and sync

- Tap a refresh icon or the time beside it to update only that card. A merged card refreshes both accounts.
- Widgets refreshing the same account at the same time share a request when possible and display the same result. You can refresh manually again as soon as the request finishes.
- Choose a refresh interval under **Settings → Home Screen Widgets → Refresh Interval**. The default is 30 minutes. The system decides when widgets wake. On wake, only visible accounts with missing data or data at least 3 minutes old are eligible for a refresh. After a network error or rate limit, widgets keep the last available data and retry later.
- To refresh all accounts enabled for bulk refresh, add **Run Intent Script** in Shortcuts and select **AI Dashboard**.

## Style and privacy

- **Widget Progress Style** defaults to **Auto**. Small cards use a horseshoe ring for one quota, bars for multiple quotas, and amounts for wallets. You can also choose Capsule, Segments, Needle, or Pulse. A style set when adding or editing an account overrides the global style for that provider’s accounts. Side-by-side cards keep their own styles and watermarks.
- **Hide Account Details in Widgets** masks account identifiers on merged cards. With **Adapt Usage Indicators for Transparent Backgrounds** enabled, the dot shrinks as quota falls and becomes a hollow circle when depleted.`,
}
