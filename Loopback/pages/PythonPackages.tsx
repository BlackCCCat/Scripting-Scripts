import { Button, HStack, List, NavigationStack, ProgressView, Section, Spacer, Text, VStack } from "scripting";
import { tx } from "../core/i18n";
import { readyCount, type Preflight } from "../kit/python";
import { Row, useSession, Working } from "./TunnelState";

type Props = {
  report?: Preflight;
  preparing: boolean;
  details?: boolean;
  retry?: () => void;
};

export function PythonPackages({ report, preparing, details, retry }: Props) {
  const packages = report?.packages ?? [];
  const ready = readyCount(report);
  const total = packages.length;
  const progress = total > 0 && (preparing || packages.some(pkg => pkg.state === "failed"));
  const labels = {
    cached: tx("缓存校验通过", "Cache verified"),
    installed: tx("已安装", "Already installed"),
    downloaded: tx("已通过 pip 安装", "Installed with pip"),
    installing: tx("正在安装", "Installing"),
    pending: progress ? tx("等待安装", "Waiting") : tx("未检测", "Pending"),
    failed: tx("安装失败", "Failed"),
  };
  return (
    <Section header={details ? <Text>{tx("Python 包检测", "Python Package Checks")}</Text> : undefined}>
      {!report && preparing ? <Working note={tx("正在检测 Python 包与 OpenSSL…", "Checking Python packages and OpenSSL…")} /> : null}
      {progress ? (
        <VStack alignment="leading" spacing={8}>
          <HStack>
            <Text>{tx(`已就绪 ${ready}/${total}`, `${ready}/${total} ready`)}</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel">{`${Math.round(100 * ready / total)}%`}</Text>
          </HStack>
          <ProgressView value={ready} total={total} progressViewStyle="linear" />
        </VStack>
      ) : null}
      {details ? <Row label="Python" value={report?.python ?? "—"} /> : null}
      {details ? <Row label="OpenSSL" value={report?.openssl ?? "—"} /> : null}
      {packages.map(pkg => (
        <Row key={pkg.name} label={details ? pkg.name + " " + pkg.version : pkg.name} value={labels[pkg.state]}
          color={pkg.state === "failed" ? "systemRed" : pkg.state === "pending" ? "secondaryLabel"
            : pkg.state === "installing" ? "systemBlue" : "systemGreen"} />
      ))}
      {report?.error ? <Text font="footnote" foregroundStyle="systemRed">{report.error}</Text> : null}
      {report?.error && retry ? <Button title={tx("重试", "Retry")} systemImage="arrow.clockwise" action={retry} /> : null}
    </Section>
  );
}

export function PythonPackageSheet({ close, retry }: { close: () => void; retry: () => void }) {
  const { preflight, preparing, busy, active } = useSession();
  return (
    <NavigationStack presentationDetents={["medium", "large"]} presentationDragIndicator="visible">
      <List
        listStyle="insetGroup"
        navigationTitle={preflight?.error ? tx("Python 环境检测失败", "Python Setup Failed") : tx("安装 Python 依赖", "Install Python Packages")}
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          cancellationAction: <Button title={preparing ? tx("收起", "Hide") : tx("关闭", "Close")}
            systemImage={preparing ? "chevron.down" : "xmark"} labelStyle="iconOnly" action={close} />,
        }}
      >
        <PythonPackages report={preflight} preparing={preparing} retry={busy || active ? undefined : retry} />
      </List>
    </NavigationStack>
  );
}
