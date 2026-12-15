import { pageSurface } from "./appearance";
import { tr } from "../core/i18n";
// 底层：硬件规格、硬件树、设备开放了哪些服务，外加开发者磁盘镜像的状态。
//
// 这一页原先的主角是 MobileGestalt 查询。iOS 27 起系统把那条路停了
//（回包恒为 `MobileGestaltDeprecated`），所以整块去掉了——留着只会让人对着
// 空列表试键名。能用的东西都搬到了这几项里，替代品是 lockdown 的 GetValue。

import { HStack, Image, List, NavigationLink, Section, Spacer, Text, VStack, type Color } from "scripting";
import { readImageStatus, type ImageStatus } from "../kit/imageMounter";
import { HardwarePage } from "./HardwarePage";
import { ServicesPage } from "./ServicesPage";
import { SpecPage } from "./SpecPage";
import { TaskStateSection, useDeviceTask, ValueRow } from "./common";

function Row({
  title,
  subtitle,
  systemImage,
  color,
}: {
  title: string;
  subtitle: string;
  systemImage: string;
  color: Color;
}) {
  return (
    <HStack spacing={12}>
      <Image systemName={systemImage} foregroundStyle={color} font="title3" frame={{ width: 30 }} />
      <VStack alignment="leading" spacing={2}>
        <Text>{title}</Text>
        <Text font="caption" foregroundStyle="secondaryLabel">
          {subtitle}
        </Text>
      </VStack>
      <Spacer />
    </HStack>
  );
}

function ImageSection({ status }: { status: ImageStatus & { instruments: boolean } }) {
  const images = status.mountedImages;
  return (
    <Section
      header={<Text>{tr("开发者磁盘镜像")}</Text>}
      footer={<Text foregroundStyle="tertiaryLabel">{tr("镜像状态来自设备挂载清单。实时性能和进程占用通过 Instruments 服务采集。")}</Text>}
    >
      <ValueRow label={tr("镜像")} value={images === null ? tr("未知") : images.length
        ? tr("已挂载 {0} 个", images.length) : tr("未挂载")} />
      <ValueRow label="Instruments" value={status.instruments ? tr("服务已列出") : tr("服务未列出")} />
      <ValueRow
        label={tr("开发者模式")}
        value={status.developerMode === null ? tr("读不到") : status.developerMode ? tr("已打开") : tr("没打开")}
      />
    </Section>
  );
}

export function LowLevelPage() {
  const task = useDeviceTask(async session => ({
    ...await readImageStatus(session),
    instruments: session.hasService("com.apple.instruments.dtservicehub"),
  }));

  return (
    <List {...pageSurface()} navigationTitle={tr("硬件与服务")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup" refreshable={task.reload}>
      <Section
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {tr("硬件规格是解码过的摘要，硬件树是原始的那棵。两边数据同源，前者好读，后者全。")}</Text>
        }
      >
        <NavigationLink destination={<SpecPage />}>
          <Row title={tr("硬件规格")} subtitle={tr("芯片、屏幕、触控、存储，解码后的")} systemImage="cpu" color="systemPink" />
        </NavigationLink>
        <NavigationLink destination={<HardwarePage />}>
          <Row title={tr("硬件树")} subtitle={tr("IORegistry 原始节点，可自己填类名")} systemImage="list.bullet.indent" color="systemIndigo" />
        </NavigationLink>
        <NavigationLink destination={<ServicesPage />}>
          <Row
            title={tr("设备提供的服务")}
            subtitle={tr("握手时设备自报的那份表")}
            systemImage="list.bullet.rectangle.portrait"
            color="systemTeal"
          />
        </NavigationLink>
      </Section>

      <TaskStateSection task={task} />
      {task.data ? <ImageSection status={task.data} /> : null}
    </List>
  );
}
