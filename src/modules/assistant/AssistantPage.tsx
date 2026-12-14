import { ArrowUp, Cpu, Sparkles, Square } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/shared/api";
import { useAsync, useEvent } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { Page } from "@/shared/Page";
import { useSettings } from "@/app-shell/settings";
import { Badge, Button, cx, PageHeader, Select } from "@/shared/ui";

interface Msg {
  id: string;
  role: "user" | "assistant";
  content: string;
  source?: "ai" | "builtin";
  pending?: boolean;
}

const SUGGESTIONS = ["Why is my PC slow?", "What changed this week?", "When will my disk be full?", "Is my battery wearing out?", "Why is startup slow?", "Anything odd on the network?"];

// Kept in memory while ORBIT runs, so leaving the page doesn't lose the conversation.
let saved: Msg[] = [];

export default function AssistantPage() {
  const [msgs, setMsgs] = useState<Msg[]>(saved);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const providers = useAsync(() => api.aiDetect(), []);
  const { get, set: save } = useSettings();
  const provider = get<string>("ai.provider", "");
  const model = get<string>("ai.model", "");
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    saved = msgs;
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs]);

  useEvent<{ id: string; text: string }>("assistant://token", (e) => setMsgs((m) => m.map((x) => (x.id === e.id ? { ...x, content: x.content + e.text } : x))));

  // Pick the first local model found when none is chosen yet.
  useEffect(() => {
    const list = providers.data;
    if (!list || (provider && model)) return;
    const p = list.find((x) => x.running && x.models.length);
    if (p) {
      void save("ai.provider", p.id);
      void save("ai.model", p.models[0]);
    }
  }, [providers.data, provider, model, save]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    const id = `a${Date.now().toString(36)}`;
    const history = msgs.filter((m) => !m.pending).map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { id: `u${id}`, role: "user", content: question }, { id, role: "assistant", content: "", pending: true }]);
    setText("");
    setBusy(id);
    try {
      const r = await api.ask(id, question, history);
      setMsgs((m) => m.map((x) => (x.id === id ? { ...x, content: r.text, source: r.source, pending: false } : x)));
    } catch (e) {
      setMsgs((m) => m.map((x) => (x.id === id ? { ...x, content: `_${toOrbitError(e).message}_`, pending: false } : x)));
    } finally {
      setBusy(null);
      input.current?.focus();
    }
  };

  const options = (providers.data ?? []).flatMap((p) => (p.running ? p.models.map((m) => ({ value: `${p.id}|${m}`, label: `${p.label} · ${m}` })) : []));
  const current = provider && model ? `${provider}|${model}` : "";
  const none = providers.data && !options.length;

  return (
    <Page scroll={false}>
      <PageHeader
        icon={Sparkles}
        title="Ask ORBIT"
        description="Questions about this PC, answered on this PC."
        actions={
          <div className="flex items-center gap-2">
            {options.length > 0 ? (
              <Select
                label="Model"
                hideLabel
                value={current}
                onChange={(e) => {
                  const [p, ...m] = e.target.value.split("|");
                  void save("ai.provider", p);
                  void save("ai.model", m.join("|"));
                }}
              >
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
                <option value="|">Built-in answers</option>
              </Select>
            ) : (
              <Badge icon={Cpu}>Built-in answers</Badge>
            )}
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-line bg-panel">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {msgs.length === 0 ? (
            <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
              <div className="grid size-14 place-items-center rounded-2xl border border-accent/30 bg-accent-soft">
                <Sparkles className="size-6 text-accent" />
              </div>
              <div className="mt-4 font-display text-lg font-semibold text-fg">What would you like to know?</div>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} data-suggestion onClick={() => void ask(s)} className="rounded-full border border-line bg-bg-sunken px-3 py-1.5 text-[13px] text-fg-muted transition-colors hover:border-accent/40 hover:text-fg">
                    {s}
                  </button>
                ))}
              </div>
              {none && (
                <p className="mt-6 text-xs text-fg-subtle">
                  For written answers, run{" "}
                  <button className="text-accent hover:underline" onClick={() => void api.openExternal("https://ollama.com/download")}>
                    Ollama
                  </button>{" "}
                  or LM Studio on this PC.
                </p>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-4">
              {msgs.map((m) => (
                <div key={m.id} className={cx("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                  <div className={cx("max-w-[85%] rounded-2xl px-4 py-2.5 text-[13.5px] leading-relaxed", m.role === "user" ? "bg-accent text-accent-fg" : "border border-line bg-bg-sunken text-fg")}>
                    {m.role === "assistant" && m.pending && !m.content ? <Dots /> : <Markdown text={m.content} />}
                    {m.role === "assistant" && !m.pending && m.source === "builtin" && <div className="mt-1.5 text-[10.5px] text-fg-subtle">Built-in</div>}
                  </div>
                </div>
              ))}
              <div ref={end} />
            </div>
          )}
        </div>

        <form
          className="flex items-end gap-2 border-t border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(text);
          }}
        >
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void ask(text);
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder="Ask about your PC…"
            aria-label="Question"
            className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border border-line bg-bg-sunken px-3 py-2.5 text-[13.5px] text-fg outline-none placeholder:text-fg-subtle focus:border-accent/50"
          />
          {busy ? (
            <Button variant="secondary" icon={Square} onClick={() => void api.askCancel(busy)}>
              Stop
            </Button>
          ) : (
            <Button variant="primary" icon={ArrowUp} type="submit" disabled={!text.trim()}>
              Ask
            </Button>
          )}
        </form>
      </div>
    </Page>
  );
}

function Dots() {
  return (
    <span className="inline-flex gap-1 py-1" aria-label="Thinking">
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 animate-pulse rounded-full bg-fg-subtle" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </span>
  );
}

/** Minimal, safe markdown: paragraphs, "- " bullets, **bold**, _italic_ and `code`. No HTML. */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = (k: number) => {
    if (list.length) blocks.push(<ul key={`l${k}`} className="my-1 list-disc space-y-0.5 pl-5">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  text.split("\n").forEach((raw, i) => {
    const line = raw.trimEnd();
    const b = /^\s*(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    if (b) return void list.push(b[1]);
    flush(i);
    if (line.trim()) blocks.push(<p key={i} className="my-1 first:mt-0 last:mb-0">{inline(line.replace(/^#+\s*/, ""))}</p>);
  });
  flush(-1);
  return <>{blocks}</>;
}

function inline(s: string): ReactNode {
  const parts = s.split(/(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_)/g);
  return parts.map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? (
      <strong key={i} className="font-semibold">{p.slice(2, -2)}</strong>
    ) : p.startsWith("`") && p.endsWith("`") ? (
      <code key={i} className="rounded bg-panel-2 px-1 text-[12px]">{p.slice(1, -1)}</code>
    ) : p.length > 2 && p.startsWith("_") && p.endsWith("_") ? (
      <em key={i} className="text-fg-muted">{p.slice(1, -1)}</em>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}
