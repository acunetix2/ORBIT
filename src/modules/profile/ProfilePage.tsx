import { Clock, Hourglass, Laptop, Pencil, ShieldAlert, ShieldCheck, UserRound } from "lucide-react";
import { useState } from "react";
import { useNav } from "@/app-shell/router";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import { formatDateTime, formatDuration, hm } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { Badge, Button, Card, CardHeader, ErrorState, KeyValue, LoadingBlock, PageHeader, TextInput } from "@/shared/ui";
import { Avatar } from "@/shared/Avatar";

export default function ProfilePage() {
  const prof = useAsync(() => api.userProfile(), []);
  const st = useAsync(() => api.screenTime(), [], 60_000);
  const sys = useAsync(() => api.systemSnapshot(), []);
  const { get, set } = useSettings();
  const { go } = useNav();
  const toast = useToast();
  const display = get<string>("profile.displayName", "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(display);
  const p = prof.data;
  const name = display || p?.fullName || p?.userName || "";

  const save = async () => {
    try {
      await set("profile.displayName", draft.trim());
      setEditing(false);
      toast("success", "Name saved.");
    } catch (e) {
      toast("error", toOrbitError(e).message);
    }
  };

  return (
    <Page>
      <PageHeader icon={UserRound} title="Profile" description="Your account on this PC." />
      {prof.error && !p ? (
        <ErrorState error={prof.error} onRetry={prof.reload} />
      ) : !p ? (
        <LoadingBlock label="Reading your account" />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Card className="relative overflow-hidden p-6">
            <div aria-hidden className="pointer-events-none absolute -top-20 -left-10 size-64 rounded-full bg-violet/15 blur-3xl" />
            <div className="relative flex flex-wrap items-center gap-5">
              <Avatar name={name} picture={p.pictureDataUrl} size={88} />
              <div className="min-w-0 flex-1">
                {editing ? (
                  <form
                    className="flex items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void save();
                    }}
                  >
                    <TextInput value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={40} placeholder={p.fullName ?? p.userName} autoFocus aria-label="Display name" />
                    <Button size="sm" variant="primary" type="submit">
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <div className="flex items-center gap-2">
                    <h2 className="truncate font-display text-2xl font-semibold">{name}</h2>
                    <button onClick={() => (setDraft(display), setEditing(true))} className="rounded p-1 text-fg-subtle hover:text-fg" aria-label="Edit display name" title="Change the name ORBIT shows">
                      <Pencil className="size-4" />
                    </button>
                  </div>
                )}
                <div className="mt-1 text-[13px] text-fg-muted">
                  {p.domain}\{p.userName}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Badge tone="info">{p.accountType}</Badge>
                  {p.administrator ? <Badge tone="high" icon={ShieldAlert}>Administrator</Badge> : <Badge tone="accent" icon={ShieldCheck}>Standard user</Badge>}
                  {sys.data?.elevated && <Badge tone="high">ORBIT running as admin</Badge>}
                </div>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader icon={Hourglass} title="Today" actions={<Button size="sm" variant="ghost" onClick={() => go("screentime")}>Screen time</Button>} />
            <div className="grid grid-cols-2 gap-4 px-5 pb-5">
              <div>
                <div className="text-xs text-fg-muted">Screen time</div>
                <div className="tabular font-display text-2xl font-semibold">{st.data ? hm(st.data.totalSecs) : "-"}</div>
              </div>
              <div>
                <div className="text-xs text-fg-muted">Apps used</div>
                <div className="tabular font-display text-2xl font-semibold">{st.data?.apps.length ?? "-"}</div>
              </div>
              <div>
                <div className="text-xs text-fg-muted">PC on for</div>
                <div className="tabular font-display text-lg font-semibold">{formatDuration((Date.now() - Date.parse(p.bootAt)) / 1000)}</div>
              </div>
              <div>
                <div className="text-xs text-fg-muted">Daily average</div>
                <div className="tabular font-display text-lg font-semibold">{st.data ? hm(st.data.dailyAverageSecs) : "-"}</div>
              </div>
            </div>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader icon={Laptop} title="Account details" />
            <div className="px-5 pb-5">
              <KeyValue
                items={[
                  ["Full name", p.fullName],
                  ["User name", p.userName],
                  ["Signed in with", p.accountType],
                  ["Account rights", p.administrator ? "Administrator (apps still ask before using admin rights)" : "Standard user"],
                  ["Computer", p.computerName],
                  ["Last sign-in", p.lastLogon ? formatDateTime(p.lastLogon) : null],
                  ["PC started", formatDateTime(p.bootAt)],
                ]}
              />
              <div className="mt-4 flex items-center gap-2 text-xs text-fg-subtle">
                <Clock className="size-3.5" aria-hidden /> Your Windows picture and name come from Windows. The display name above changes only what ORBIT shows.
              </div>
            </div>
          </Card>
        </div>
      )}
    </Page>
  );
}
