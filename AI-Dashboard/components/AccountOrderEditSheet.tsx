import { moveAccounts } from "../utils/account_order"
import { localize } from "../utils/localization"
import {
  Button,
  ContentUnavailableView,
  ForEach,
  HStack,
  Image,
  List,
  NavigationStack,
  ReorderableForEach,
  ScrollView,
  Section,
  Text,
  useEffect,
  useObservable,
  useRef,
  VStack,
} from "scripting"
import { SubscriptionAccount } from "../models/types"
import { localizeAccountName } from "../utils/providers_catalog"
import { ProviderIconView } from "./ProviderIconView"
import { isNativeMac } from "../utils/platform"
import { MacPageContent } from "./MacPageLayout"

export type AccountOrderEditSheetProps = {
  accounts: SubscriptionAccount[]
  embedded?: boolean
  navigationTransition?: { type: "zoom"; sourceID: string | number; namespace: any }
  onReorderAccounts: (reordered: SubscriptionAccount[]) => void
  onDeleteAccount: (accountId: string) => void
  onDismiss: () => void
  onCancel: () => void
}

export function AccountOrderEditSheet(props: AccountOrderEditSheetProps) {
  const {
    accounts,
    onReorderAccounts,
    onDeleteAccount,
    onDismiss,
    onCancel,
  } = props

  const accountsObservable = useObservable<SubscriptionAccount[]>(() => accounts)
  const editMode = useObservable(() => EditMode.active())
  const macActiveAccount = useObservable<SubscriptionAccount | null>(() => null)
  const listOrder = useRef(accounts)
  const actions = useRef({ onReorderAccounts, onDeleteAccount })
  actions.current = { onReorderAccounts, onDeleteAccount }

  useEffect(() => {
    const listener = (next: SubscriptionAccount[]) => {
      const previous = listOrder.current
      if (next.length === previous.length && next.every((account, i) => account.id === previous[i].id)) return
      listOrder.current = next

      if (next.length < previous.length) {
        const remainingIds = new Set(next.map((account) => account.id))
        for (const account of previous) {
          if (!remainingIds.has(account.id)) actions.current.onDeleteAccount(account.id)
        }
        return
      }
      actions.current.onReorderAccounts(next)
    }
    accountsObservable.subscribe(listener)
    return () => accountsObservable.unsubscribe(listener)
  }, [accountsObservable])

  useEffect(() => {
    // Record the parent order before updating the native binding so it can't echo back as an edit.
    const previous = listOrder.current
    listOrder.current = accounts
    if (accounts.length === previous.length && accounts.every((account, i) => account === previous[i])) return
    accountsObservable.setValue(accounts)
  }, [accounts, accountsObservable])

  if (isNativeMac) {
    const handleMove = (indices: number[], newOffset: number) => {
      const reordered = moveAccounts(accountsObservable.value, indices, newOffset)
      if (reordered) accountsObservable.setValue(reordered)
    }
    const removeMacAccount = (accountID: string) => {
      const next = accountsObservable.value.filter((account) => account.id !== accountID)
      if (next.length !== accountsObservable.value.length) accountsObservable.setValue(next)
    }
    const macContent = (
      <ScrollView
        navigationTitle={localize("编辑账号卡片")}
        toolbar={{
          topBarLeading: props.embedded ? undefined : <Button title={localize("取消")} action={onCancel} />,
          topBarTrailing: <Button title={localize("完成")} fontWeight="semibold" action={onDismiss} />,
        }}
      >
        <MacPageContent>
          <Text font="headline">{localize("拖动排序与删除")}</Text>
          {accountsObservable.value.length === 0 ? (
            <ContentUnavailableView
              title={localize("暂无已添加的账号")}
              systemImage="tray"
              description={localize("请先在首页添加 AI 供应商账号")}
            />
          ) : (
            <ReorderableForEach
              active={macActiveAccount}
              data={accountsObservable.value}
              onMove={handleMove}
              builder={(acc) => (
                <HStack
                  key={acc.id}
                  alignment="center"
                  spacing={10}
                  padding={12}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  contentShape={{ kind: "dragPreview", shape: { type: "rect", cornerRadius: 14, style: "continuous" } }}
                  background={{ style: "secondarySystemGroupedBackground", shape: { type: "rect", cornerRadius: 14, style: "continuous" } }}
                >
                  <ProviderIconView provider={acc.provider} size={34} />
                  <Text font="headline" frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    {localizeAccountName(acc.provider, acc.displayName)}
                  </Text>
                  <Image systemName="line.3.horizontal" font="body" foregroundStyle="secondaryLabel" accessibilityLabel={localize("长按拖动排序")} />
                  <Button
                    title={localize("删除")}
                    role="destructive"
                    action={() => removeMacAccount(acc.id)}
                  />
                </HStack>
              )}
            />
          )}
        </MacPageContent>
      </ScrollView>
    )
    return props.embedded ? macContent : <NavigationStack>{macContent}</NavigationStack>
  }

  const content = (
    <List
      tint="systemIndigo"
      navigationTitle={localize("编辑账号卡片")}
      listStyle="insetGroup"
      navigationTransition={props.navigationTransition}
      environments={{
        editMode,
      }}
      toolbar={{
        topBarLeading: props.embedded ? undefined : (
          <Button
            title={localize("取消")}
            action={onCancel}
          />
        ),
        topBarTrailing: (
          <Button
            title={localize("完成")}
            fontWeight="semibold"
            action={onDismiss}
          />
        ),
      }}
    >
        {accountsObservable.value.length === 0 ? (
          <Section>
            <ContentUnavailableView
              title={localize("暂无已添加的账号")}
              systemImage="tray"
              description={localize("请先在首页添加 AI 供应商账号")}
            />
          </Section>
        ) : (
          <Section
            header={<Text>{localize("拖动排序与删除")}</Text>}
            footer={
              <Text>
                {localize("按住右侧三道杠滑块可上下拖动调整在首页的展示顺序；向左滑动或点击红圈可删除对应供应商账号。")}</Text>
            }
          >
            <ForEach
              data={accountsObservable}
              editActions="all"
              builder={(acc) => {
                return (
                  <HStack
                    key={acc.id}
                    alignment="center"
                    spacing={12}
                    padding={{ vertical: 4 }}
                    trailingSwipeActions={{
                      allowsFullSwipe: true,
                      actions: [
                        <Button
                          title={localize("删除")}
                          systemImage="trash"
                          role="destructive"
                          tint="red"
                          action={() => onDeleteAccount(acc.id)}
                        />,
                      ],
                    }}
                  >
                    <ProviderIconView provider={acc.provider} size={32} />
                    <VStack alignment="leading" spacing={2}>
                      <Text font="headline">{localizeAccountName(acc.provider, acc.displayName)}</Text>
                    </VStack>
                  </HStack>
                )
              }}
            />
          </Section>
        )}
      </List>
  )

  return props.embedded ? content : <NavigationStack>{content}</NavigationStack>
}
