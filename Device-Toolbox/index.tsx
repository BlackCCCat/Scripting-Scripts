import { LiveActivity, Navigation, Script } from "scripting";
import { deviceHub } from "./kit/hub";
import { Dashboard } from "./pages/dashboard/Dashboard";

async function run() {
  try {
    await Navigation.present({
      element: <Dashboard />,
      modalPresentationStyle: "fullScreen",
      swipeBackBehavior: "dismiss",
    });
  } finally {
    await LiveActivity.endAllActivities({ dismissTimeInterval: 0 }).catch(() => undefined);
    await deviceHub.disconnect();
    Script.exit();
  }
}

void run();
