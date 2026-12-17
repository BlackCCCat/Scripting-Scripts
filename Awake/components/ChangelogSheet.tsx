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
            presentationBackground={Device.isMac ? undefined : 'clear'}
            glassEffect={Device.isMac ? undefined : { type: 'rect', cornerRadius: 32 }}
          >
            <ScrollView
              navigationTitle="更新日志"
              navigationBarTitleDisplayMode={Device.isMac ? undefined : 'inline'}
              toolbar={{
                confirmationAction: <Button title="完成" buttonStyle={Device.isMac ? 'automatic' : 'glass'} action={() => show(false)} />,
              }}
              frame={Device.isMac ? { width: 440, height: 420 } : undefined}
              onAppear={markRead}
            >
              <Markdown content={text} theme="github" padding={20} />
            </ScrollView>
          </NavigationStack>
        ),
      }}
    >
      {children}
    </VStack>
  )
}
