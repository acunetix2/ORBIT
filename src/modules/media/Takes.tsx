import { FileCode2, FileJson, FileText, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/shared/api";
import { useTick } from "@/shared/hooks";
import { useToast } from "@/shared/overlays";
import { Button, Select } from "@/shared/ui";
import { notesJson, writeMidi } from "./midi";
import { reportHtml, toBase64, type NoteRecorder, type Take } from "./notes";

const safe = (s: string) => s.replace(/[^A-Za-z0-9._ -]/g, "").trim().slice(0, 60) || "notes";

/** Notes heard so far (the current take and the last few songs), exported as a report, MIDI or JSON. */
export function TakeExport({ recorder, takes, onNew, select }: { recorder: () => NoteRecorder; takes: Take[]; onNew: () => void; select?: number | null }) {
  useTick(1000);
  const toast = useToast();
  const [pick, setPick] = useState("live");
  // Show a take as soon as it is made for you (e.g. a song's beat as notes).
  useEffect(() => {
    if (select != null) setPick(String(select));
  }, [select]);
  const live = recorder().take(performance.now());
  const chosen = pick === "live" ? live : (takes.find((t) => String(t.startedAt) === pick) ?? live);
  const count = live?.notes.length ?? 0;

  const save = async (kind: "html" | "mid" | "json") => {
    if (!chosen) return;
    const base = safe(chosen.name ?? "notes");
    try {
      const path =
        kind === "html"
          ? await api.exportSave(`${base} notes.html`, reportHtml(chosen), "html")
          : kind === "mid"
            ? await api.exportSave(`${base}.mid`, toBase64(writeMidi(chosen)), "mid")
            : await api.exportSave(`${base}.orbit-notes.json`, notesJson(chosen), "json");
      if (path) toast("success", `Saved ${path.split(/[\\/]/).pop()}`);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="tabular flex items-center gap-1.5 text-xs text-fg-muted">
        <span className={count ? "size-1.5 animate-pulse rounded-full bg-red-500" : "size-1.5 rounded-full bg-fg-muted/40"} />
        {count} notes
      </span>
      {takes.length > 0 && (
        <Select label="Take" hideLabel value={pick} onChange={(e) => setPick(e.target.value)} className="w-44">
          <option value="live">Now</option>
          {takes.map((t) => (
            <option key={t.startedAt} value={String(t.startedAt)}>
              {t.name ?? new Date(t.startedAt).toLocaleTimeString()}
            </option>
          ))}
        </Select>
      )}
      <Button variant="ghost" icon={FileText} disabled={!chosen} onClick={() => void save("html")} title="Report: key, tempo, chord flow, piano roll, every note">
        Report
      </Button>
      <Button variant="ghost" icon={FileCode2} disabled={!chosen} onClick={() => void save("mid")} title="MIDI file">
        MIDI
      </Button>
      <Button variant="ghost" icon={FileJson} disabled={!chosen} onClick={() => void save("json")} title="ORBIT notes file (plays back in Media)">
        JSON
      </Button>
      <Button variant="ghost" icon={RotateCcw} disabled={!count} onClick={onNew} title="Start a new take">
        New
      </Button>
    </div>
  );
}
