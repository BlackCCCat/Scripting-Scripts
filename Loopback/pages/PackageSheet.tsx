import { Button, List, NavigationStack, Section, Text } from "scripting";
import { tx } from "../core/i18n";
import { sdkBusy, sdkPackage } from "../kit/sdkSetup";
import { PythonPackages } from "./PythonPackages";
import { useSession, Working } from "./TunnelState";

export function PackageSheet({ npm, close, retry }: { npm: boolean; close: () => void; retry: () => void }) {
  const { preflight, preparing, busy, active, sdk } = useSession();
  const running = npm ? sdkBusy() : preparing;
  const retryAction = busy || active ? undefined : retry;
  const title = npm
    ? sdk.error ? tx("rsd-sdk 安装失败", "rsd-sdk Setup Failed") : tx("安装 npm 依赖", "Install npm Package")
    : preflight?.error ? tx("Python 环境检测失败", "Python Setup Failed") : tx("安装 Python 依赖", "Install Python Packages");
  return (
    <NavigationStack presentationDetents={["medium", "large"]} presentationDragIndicator="visible">
      <List
        listStyle="insetGroup"
        navigationTitle={title}
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          cancellationAction: <Button title={running ? tx("收起", "Hide") : tx("关闭", "Close")}
            systemImage={running ? "chevron.down" : "xmark"} labelStyle="iconOnly" action={close} />,
        }}
      >
        {npm ? (
          <Section header={<Text>{sdkPackage}</Text>}>
            {running ? <Working note={sdk.stage === "verifying" ? tx("正在验证加载…", "Verifying the package…")
              : tx("正在运行 npm install…", "Running npm install…")} /> : null}
            {sdk.error ? <Text font="footnote" foregroundStyle="systemRed">{sdk.error}</Text> : null}
            {sdk.error && retryAction ? <Button title={tx("重试", "Retry")} systemImage="arrow.clockwise" action={retryAction} /> : null}
          </Section>
        ) : <PythonPackages report={preflight} preparing={preparing} retry={retryAction} />}
      </List>
    </NavigationStack>
  );
}
