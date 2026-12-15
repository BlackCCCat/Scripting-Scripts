import { NavigationLink, VStack, type VirtualNode } from "scripting";

type Props = {
  id: string;
  namespace: NamespaceID;
  destination: VirtualNode;
  children: VirtualNode;
  plain?: boolean;
  label?: string;
};

const zoom = !Device.isMac && parseInt(Device.systemVersion, 10) >= 18;

export function zoomSource(id: string, namespace: NamespaceID) {
  return zoom ? { id, namespace } : undefined;
}

export function zoomTransition(id: string, namespace: NamespaceID) {
  return zoom ? { type: "zoom" as const, sourceID: id, namespace } : undefined;
}

// 匹配真正显示的卡片或行。首页和工具列表各有自己的 namespace，同一工具可从两处进入。
export function ZoomLink({ id, namespace, destination, children, plain, label }: Props) {
  return (
    <NavigationLink
      buttonStyle={plain ? "plain" : undefined}
      accessibilityLabel={label}
      destination={
        <VStack spacing={0} navigationTransition={zoomTransition(id, namespace)}>
          {destination}
        </VStack>
      }
    >
      <VStack spacing={0} matchedTransitionSource={zoomSource(id, namespace)} contentShape="rect">
        {children}
      </VStack>
    </NavigationLink>
  );
}
