import { Dashboard } from "./pages/dashboard/Dashboard";

// 首页由宿主管理生命周期，直接挂载导航栈，不导入独立运行入口。
export default function HomeScreenView() {
  return <Dashboard />;
}
