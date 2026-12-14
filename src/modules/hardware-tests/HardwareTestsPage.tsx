import { Keyboard } from "lucide-react";
import { useEffect, useState } from "react";
import { useNav } from "@/app-shell/router";
import { Page } from "@/shared/Page";
import { PageHeader, Tabs } from "@/shared/ui";
import { MicTest, SpeakerTest } from "./AudioTests";
import { CameraTest } from "./CameraTest";
import { DisplayTest } from "./DisplayTest";
import { FrequencyTest } from "./FrequencyTest";
import { FixBar } from "./FixBar";
import { KeyboardTest } from "./KeyboardTest";

type T = "keyboard" | "camera" | "microphone" | "speakers" | "response" | "display";
const TABS: { id: T; label: string }[] = [
  { id: "keyboard", label: "Keyboard" },
  { id: "camera", label: "Camera" },
  { id: "microphone", label: "Microphone" },
  { id: "speakers", label: "Speakers" },
  { id: "response", label: "Sound response" },
  { id: "display", label: "Display" },
];

export default function HardwareTestsPage() {
  const { param, go } = useNav();
  const [tab, setTab] = useState<T>(TABS.some((t) => t.id === param) ? (param as T) : "keyboard");
  useEffect(() => {
    if (param && TABS.some((t) => t.id === param)) setTab(param as T);
  }, [param]);
  return (
    <Page>
      <PageHeader
        icon={Keyboard}
        title="Hardware tests"
        description="Keyboard, camera, mic, speakers and screen."
        actions={<Tabs value={tab} onChange={(t) => (setTab(t), go("tests", t))} tabs={TABS} />}
      />
      {/* Keyed so a test's camera/microphone is released as soon as you switch tabs. */}
      <div key={tab}>
        {tab === "keyboard" && <KeyboardTest />}
        {tab === "camera" && <CameraTest />}
        {tab === "microphone" && <MicTest />}
        {tab === "speakers" && <SpeakerTest />}
        {tab === "response" && <FrequencyTest />}
        {tab === "display" && <DisplayTest />}
      </div>
      <FixBar test={tab} />
    </Page>
  );
}
