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
            presentationBackground={Device.isMac ? undefined : 'clear'}
            navigationContainerBackground="clear"
          >
            <ScrollView
              presentationDetents={Device.isMac ? undefined : ['medium', 'large']}
              presentationDragIndicator="visible"
              presentationBackground={Device.isMac ? undefined : 'clear'}
              toolbarBackgroundVisibility={Device.isMac ? undefined : 'hidden'}
              scrollContentBackground="hidden"
              navigationTitle="更新日志"
              navigationBarTitleDisplayMode={Device.isMac ? undefined : 'inline'}
              toolbar={{
                confirmationAction: <Button title="完成" action={() => show(false)} />,
              }}
              frame={Device.isMac ? { width: 440, height: 420 } : undefined}
              onAppear={markRead}
            >
              <Markdown content={text} theme="basic" background="clear" scrollable={Device.isMac} padding={Device.isMac ? 20 : { horizontal: 18, top: 16, bottom: 8 }} />
            </ScrollView>
          </NavigationStack>
        ),
      }}
    >
      {children}
    </VStack>
  )
}
