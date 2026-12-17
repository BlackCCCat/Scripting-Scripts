import {
  Button,
  Markdown,
  NavigationStack,
  ScrollView,
  VStack,
  type VirtualNode,
} from 'scripting'
import { useChangelog } from '../hooks/useChangelog'
export default function ChangelogSheet({ children }: { children: VirtualNode }) {
  const { visible, show, text, markRead } = useChangelog()
  return (
    <VStack
      spacing={0}
      sheet={{
        isPresented: visible,
        onChanged: show,
        content: (
          <NavigationStack
            presentationDragIndicator="visible"
            presentationDetents={Device.isMac ? undefined : ['medium']}
            navigationContainerBackground="clear"
          >
            <ScrollView
              scrollContentBackground="hidden"
              navigationTitle="更新日志"
              navigationBarTitleDisplayMode={Device.isMac ? undefined : 'inline'}
              toolbar={{
                confirmationAction: <Button title="完成" action={() => show(false)} />,
              }}
              frame={Device.isMac ? { width: 440, height: 420 } : undefined}
              onAppear={markRead}
            >
              <Markdown content={text} theme="basic" padding={20} />
            </ScrollView>
          </NavigationStack>
        ),
      }}
    >
      {children}
    </VStack>
  )
}
