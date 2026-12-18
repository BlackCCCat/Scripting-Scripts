import { detail, Panel, success, primaryButton } from "./Glass";
import { Button, HStack, ProgressView, Spacer, Text, VStack } from "scripting";
import { tx } from "../core/i18n";
import { readyCount, type Preflight } from "../kit/python";
import { Row, Working } from "./TunnelState";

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
  const progress = total > 0 && (preparing || packages.some((pkg) => pkg.state === "failed"));
  const labels = {
    cached: tx("缓存校验通过", "Cache verified"),
    installed: tx("已安装", "Already installed"),
    downloaded: tx("已通过 pip 安装", "Installed with pip"),
    installing: tx("正在安装", "Installing"),
    pending: progress ? tx("等待安装", "Waiting") : tx("未检测", "Pending"),
    failed: tx("安装失败", "Failed"),
  };
  return (
    <Panel controls={!!report?.error && !!retry} header={<Text>{tx("Python 包检测", "Python Package Checks")}</Text>}>
      {!report && preparing ? <Working note={tx("正在检测 Python 包与 OpenSSL…", "Checking Python packages and OpenSSL…")} /> : null}
      {progress ? (
        <VStack alignment="leading" spacing={8}>
          <HStack>
            <Text>{tx(`已就绪 ${ready}/${total}`, `${ready}/${total} ready`)}</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel">{`${Math.round((100 * ready) / total)}%`}</Text>
          </HStack>
          <ProgressView value={ready} total={total} progressViewStyle="linear" />
        </VStack>
      ) : null}
      {details ? <Row label="Python" value={report?.python ?? "—"} /> : null}
      {details ? <Row label="OpenSSL" value={report?.openssl ?? "—"} /> : null}
      {packages.map((pkg) => (
        <HStack key={pkg.name} spacing={8} padding={{ vertical: 5 }}>
          <VStack alignment="leading" spacing={3}>
            <Text font="footnote" fontDesign="monospaced">
              {pkg.name}
            </Text>
            <Text font="caption" foregroundStyle={detail}>
              {pkg.version}
            </Text>
          </VStack>
          <Spacer minLength={2} />
          <Text
            font="footnote"
            multilineTextAlignment="trailing"
            foregroundStyle={
              pkg.state === "failed" ? "systemRed" : pkg.state === "pending" ? detail : pkg.state === "installing" ? "systemBlue" : success
            }
          >
            {labels[pkg.state]}
          </Text>
        </HStack>
      ))}
      {report?.error ? (
        <Text font="footnote" foregroundStyle="systemRed">
          {report.error}
        </Text>
      ) : null}
      {report?.error && retry ? (
        <Button buttonStyle={primaryButton} title={tx("重试", "Retry")} systemImage="arrow.clockwise" action={retry} />
      ) : null}
    </Panel>
  );
}
