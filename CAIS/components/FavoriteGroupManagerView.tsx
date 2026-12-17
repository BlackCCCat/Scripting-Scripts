import {
  Button,
  Form,
  ForEach,
  HStack,
  Image,
  Navigation,
  NavigationStack,
  Section,
  Spacer,
  Text,
  VStack,
  useEffect,
  useObservable,
  useRef,
  useState,
} from "scripting"

import type { FavoriteGroup } from "../types"
import type { NavigationZoomNamespace, NavigationZoomTransition } from "../utils/navigation_zoom"
import { FavoriteGroupEditorView, type FavoriteGroupDraft } from "./FavoriteGroupEditorView"

const EditModeAPI = (globalThis as any).EditMode

export function FavoriteGroupManagerView(props: {
  initialGroups: FavoriteGroup[]
  initialCounts: Record<string, number>
  reloadCounts: () => Promise<Record<string, number>>
  embedded?: boolean
  navigationTransition?: NavigationZoomTransition
  zoomNamespace?: NavigationZoomNamespace
  onCreateGroup: (draft: FavoriteGroupDraft) => Promise<FavoriteGroup>
  onSaveGroup: (group: FavoriteGroup, draft: FavoriteGroupDraft) => Promise<FavoriteGroup>
  onDeleteGroup: (group: FavoriteGroup) => Promise<void>
  onReorderGroups: (groups: FavoriteGroup[]) => Promise<void>
}) {
  const dismiss = Navigation.useDismiss()
  const editMode = useObservable(() =>
    typeof EditModeAPI?.inactive === "function" && typeof EditModeAPI?.active === "function"
      ? EditModeAPI.inactive()
      : null,
  )
  const nativeSorting = editMode.value != null
  const groups = useObservable(props.initialGroups)
  const updatingGroups = useRef(false)
  const [counts, setCounts] = useState(props.initialCounts)
  const [editingGroup, setEditingGroup] = useState<FavoriteGroup | null>(null)
  const [editorPresented, setEditorPresented] = useState(false)
  const [saving, setSaving] = useState(false)

  function setGroups(next: FavoriteGroup[]) {
    updatingGroups.current = true
    try {
      groups.setValue(next)
    } finally {
      updatingGroups.current = false
    }
  }

  useEffect(() => {
    function onGroupsMoved(next: FavoriteGroup[], previous: FavoriteGroup[]) {
      if (updatingGroups.current || next.length !== previous.length || next.every((group, index) => group.id === previous[index]?.id)) return
      void props.onReorderGroups(next).catch(async (error: any) => {
        if (groups.value === next) setGroups(previous)
        await Dialog.alert({ message: String(error?.message ?? error ?? "分组排序失败") })
      })
    }
    groups.subscribe(onGroupsMoved)
    return () => groups.unsubscribe(onGroupsMoved)
  }, [groups, props.onReorderGroups])

  function edit(group: FavoriteGroup) {
    setEditingGroup(group)
    setEditorPresented(true)
  }

  function add() {
    setEditingGroup(null)
    setEditorPresented(true)
  }

  function toggleEditMode() {
    editMode.setValue(editMode.value.isEditing ? EditModeAPI.inactive() : EditModeAPI.active())
  }

  function moveGroup(id: string, offset: -1 | 1) {
    const next = [...groups.value]
    const index = next.findIndex((group) => group.id === id)
    const target = index + offset
    if (index < 0 || target < 0 || target >= next.length) return
    next.splice(target, 0, next.splice(index, 1)[0])
    // Use the same observer as a native drag.
    groups.setValue(next)
  }

  async function save(draft: FavoriteGroupDraft) {
    if (saving) return
    setSaving(true)
    try {
      const nextGroup = editingGroup
        ? await props.onSaveGroup(editingGroup, draft)
        : await props.onCreateGroup(draft)
      setGroups(editingGroup
        ? groups.value.map((item) => item.id === editingGroup.id ? nextGroup : item)
        : [...groups.value, nextGroup]
      )
      setEditorPresented(false)
      void props.reloadCounts().then(setCounts).catch((error) => console.warn("[CAIS] Favorite group counts unavailable", error))
    } finally {
      setSaving(false)
    }
  }

  async function remove(group: FavoriteGroup) {
    const previousGroups = groups.value
    try {
      const confirmed = await Dialog.confirm({
        title: `删除“${group.title}”？`,
        message: "分组内的收藏会回到自动分类。",
        cancelLabel: "取消",
        confirmLabel: "删除",
      })
      if (!confirmed) return
      setGroups(groups.value.filter((item) => item.id !== group.id))
      await props.onDeleteGroup(group)
      void props.reloadCounts().then(setCounts).catch((error) => console.warn("[CAIS] Favorite group counts unavailable", error))
    } catch (error: any) {
      setGroups(previousGroups)
      await Dialog.alert({ message: String(error?.message ?? error ?? "分组删除失败") })
    }
  }

  const form = (
    <Form
      navigationTransition={props.navigationTransition}
      navigationTitle="分组管理"
      navigationBarTitleDisplayMode="inline"
      tabBarVisibility={props.embedded ? "visible" : undefined}
      formStyle="grouped"
      environments={nativeSorting ? { editMode } : undefined}
      toolbar={{
        topBarLeading: props.embedded
          ? undefined
          : <Button title="" systemImage="xmark" accessibilityLabel="关闭" action={() => dismiss()} />,
        topBarTrailing: (
          <HStack spacing={12}>
            <Button
              title=""
              systemImage="plus"
              accessibilityLabel="添加分组"
              matchedTransitionSource={props.zoomNamespace ? {
                id: "favorite-group-add",
                namespace: props.zoomNamespace,
              } : undefined}
              action={add}
            />
            {nativeSorting ? <Button
              title=""
              systemImage={editMode.value.isEditing ? "checkmark" : "arrow.up.arrow.down"}
              accessibilityLabel={editMode.value.isEditing ? "完成排序" : "排序分组"}
              action={toggleEditMode}
            /> : null}
          </HStack>
        ),
      }}
      navigationDestination={{
        isPresented: editorPresented,
        onChanged: (isPresented: boolean) => {
          setEditorPresented(isPresented)
          if (!isPresented) setEditingGroup(null)
        },
        content: (
          <FavoriteGroupEditorView
            key={editingGroup?.id ?? "new-favorite-group"}
            initial={editingGroup ?? undefined}
            embedded
            navigationTransition={props.zoomNamespace ? {
              type: "zoom",
              sourceID: editingGroup ? `favorite-group:${editingGroup.id}` : "favorite-group-add",
              namespace: props.zoomNamespace,
            } : undefined}
            onCancel={() => setEditorPresented(false)}
            onSave={save}
          />
        ),
      }}
    >
      <Section
        header={<Text>收藏分组</Text>}
        footer={Device.isMac ? undefined : <Text>点击分组可修改规则；进入编辑模式后可拖动排序，左滑可以编辑或删除。</Text>}
      >
        {groups.value.length ? (
          <ForEach
            data={groups}
            editActions={nativeSorting ? "move" : null}
            builder={(group, index) => {
              return (
                <HStack
                  key={group.id}
                  matchedTransitionSource={props.zoomNamespace ? {
                    id: `favorite-group:${group.id}`,
                    namespace: props.zoomNamespace,
                  } : undefined}
                  spacing={12}
                  frame={{ maxWidth: "infinity", alignment: "center" as any }}
                  background="rgba(0,0,0,0.001)"
                  contentShape={{ kind: "interaction", shape: { type: "rect" } } as any}
                  onTapGesture={Device.isMac ? undefined : () => edit(group)}
                  trailingSwipeActions={Device.isMac ? undefined : {
                    allowsFullSwipe: false,
                    actions: [
                      <Button
                        title=""
                        systemImage="square.and.pencil"
                        tint="systemOrange"
                        action={() => edit(group)}
                      />,
                      <Button
                        title=""
                        systemImage="trash"
                        tint="systemRed"
                        action={() => void remove(group)}
                      />,
                    ],
                  }}
                >
                  <VStack
                    spacing={4}
                    frame={{ maxWidth: "infinity", alignment: "leading" as any }}
                    contentShape={Device.isMac ? "rect" : undefined}
                    onTapGesture={Device.isMac && !editMode.value?.isEditing ? () => edit(group) : undefined}
                  >
                    <Text frame={{ maxWidth: "infinity", alignment: "leading" as any }}>{group.title}</Text>
                    <Text
                      font="caption"
                      foregroundStyle="secondaryLabel"
                      lineLimit={1}
                      frame={{ maxWidth: "infinity", alignment: "leading" as any }}
                      multilineTextAlignment="leading"
                    >
                      {`${group.ruleType === "regex" ? "正则" : "关键词"}${group.ruleType === "keyword" && group.ignoreCase ? "（忽略大小写）" : ""}：${group.pattern}`}
                    </Text>
                  </VStack>
                  <Spacer />
                  <Text foregroundStyle="secondaryLabel" monospacedDigit>{counts[`favorite-group:${group.id}`] ?? 0}</Text>
                  {Device.isMac ? (
                    <HStack spacing={10} buttonStyle="borderless">
                      {!nativeSorting ? (
                        <>
                          <Button title="" systemImage="arrow.up" accessibilityLabel="上移" disabled={index === 0} action={() => moveGroup(group.id, -1)} />
                          <Button title="" systemImage="arrow.down" accessibilityLabel="下移" disabled={index === groups.value.length - 1} action={() => moveGroup(group.id, 1)} />
                        </>
                      ) : null}
                      <Button title="" systemImage="square.and.pencil" accessibilityLabel="编辑" action={() => edit(group)} />
                      <Button title="" systemImage="trash" accessibilityLabel="删除" role="destructive" action={() => void remove(group)} />
                    </HStack>
                  ) : <Image systemName="chevron.right" foregroundStyle="tertiaryLabel" />}
                </HStack>
              )
            }}
          />
        ) : (
          <Text foregroundStyle="secondaryLabel">暂无收藏分组</Text>
        )}
      </Section>
    </Form>
  )

  return props.embedded ? form : <NavigationStack>{form}</NavigationStack>
}
