// Camera test: live preview, the real resolution and frame rate, and an image check for
// sharpness and brightness (a smudged or dusty lens shows up as low sharpness). Frames are
// analysed in memory and never saved.
import { Camera, CameraOff, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Callout, Card, CardHeader, Select, cx } from "@/shared/ui";

export interface Quality {
  sharpness: number;
  brightness: number;
  contrast: number;
}

/** Variance of a Laplacian over a grey image: high for crisp edges, low for blur. */
export function analyse(data: Uint8ClampedArray, w: number, h: number): Quality {
  const g = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < w * h; i++) {
    const v = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    g[i] = v;
    sum += v;
  }
  const mean = sum / (w * h);
  let sq = 0;
  for (let i = 0; i < w * h; i++) sq += (g[i] - mean) ** 2;
  let lsum = 0;
  let lsq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      lsum += l;
      lsq += l * l;
      n++;
    }
  const lmean = lsum / n;
  return { sharpness: lsq / n - lmean * lmean, brightness: mean, contrast: Math.sqrt(sq / (w * h)) };
}

export function verdict(q: Quality): { tone: "accent" | "medium" | "critical"; text: string }[] {
  const out: { tone: "accent" | "medium" | "critical"; text: string }[] = [];
  if (q.brightness < 45) out.push({ tone: "medium", text: "Very dark picture. Add light, or check for a privacy shutter or something covering the lens." });
  else if (q.brightness > 215) out.push({ tone: "medium", text: "Over-exposed. Move away from a bright window or light behind you." });
  if (q.contrast < 18 && q.brightness >= 45) out.push({ tone: "medium", text: "Low contrast, like a haze. A fingerprint or dust on the lens often causes this: wipe it with a soft dry cloth." });
  if (q.sharpness < 40 && q.brightness >= 45) out.push({ tone: "critical", text: "The image looks blurry. Clean the lens, and make sure you're at least 30 cm away (closer than that, many webcams can't focus)." });
  else if (q.sharpness < 110 && q.brightness >= 45) out.push({ tone: "medium", text: "Slightly soft focus. A quick wipe of the lens may sharpen it." });
  if (!out.length) out.push({ tone: "accent", text: "Sharp, well-exposed picture. The camera and lens look fine." });
  return out;
}

export function CameraTest() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState<Quality | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const [mirror, setMirror] = useState(true);
  const video = useRef<HTMLVideoElement>(null);

  const list = async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    const cams = all.filter((d) => d.kind === "videoinput");
    setDevices(cams);
    if (!deviceId && cams[0]) setDeviceId(cams[0].deviceId);
  };
  useEffect(() => {
    void list();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stop = () => {
    stream?.getTracks().forEach((t) => t.stop());
    setStream(null);
    setQ(null);
    setFps(null);
  };
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);

  const start = async (id = deviceId) => {
    stop();
    setError(null);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: id ? { exact: id } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      setStream(s);
      await list(); // labels appear once permission is granted
    } catch (e) {
      const n = (e as DOMException).name;
      setError(
        n === "NotAllowedError"
          ? "Windows blocked camera access. Turn on Settings › Privacy & security › Camera › Let desktop apps access your camera, then try again."
          : n === "NotReadableError"
            ? "The camera is in use by another app (for example a video call), or its privacy shutter/switch is closed."
            : n === "NotFoundError"
              ? "No camera found."
              : (e as Error).message,
      );
    }
  };

  useEffect(() => {
    if (!stream || !video.current) return;
    video.current.srcObject = stream;
    void video.current.play().catch(() => {});
    const canvas = document.createElement("canvas");
    const W = 320;
    let frames = 0;
    let t0 = performance.now();
    let raf = 0;
    const onFrame = () => {
      frames++;
      const now = performance.now();
      if (now - t0 > 1000) {
        setFps(Math.round((frames * 1000) / (now - t0)));
        frames = 0;
        t0 = now;
      }
      raf = (video.current as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number })?.requestVideoFrameCallback?.(onFrame) ?? requestAnimationFrame(onFrame);
    };
    onFrame();
    const timer = window.setInterval(() => {
      const v = video.current;
      if (!v || !v.videoWidth) return;
      canvas.width = W;
      canvas.height = Math.round((W * v.videoHeight) / v.videoWidth);
      const c = canvas.getContext("2d", { willReadFrequently: true })!;
      c.drawImage(v, 0, 0, canvas.width, canvas.height);
      setQ(analyse(c.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height));
    }, 700);
    return () => {
      window.clearInterval(timer);
      cancelAnimationFrame(raf);
    };
  }, [stream]);

  const settings = stream?.getVideoTracks()[0]?.getSettings();
  const v = q ? verdict(q) : [];

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Card className="overflow-hidden">
        <div className="relative aspect-video bg-black">
          {stream ? (
            <video ref={video} muted playsInline className={cx("size-full object-contain", mirror && "-scale-x-100")} />
          ) : (
            <div className="grid size-full place-items-center text-center text-fg-subtle">
              <div>
                <CameraOff className="mx-auto mb-2 size-10" aria-hidden />
                <div className="text-[13px]">Camera is off</div>
              </div>
            </div>
          )}
          {stream && (
            <div className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[11px] text-white">
              <span className="size-2 animate-pulse rounded-full bg-critical" /> Preview only · nothing is recorded
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 p-4">
          <div className="min-w-[220px] flex-1">
            <Select
              label="Camera"
              hideLabel
              value={deviceId}
              onChange={(e) => {
                setDeviceId(e.target.value);
                if (stream) void start(e.target.value);
              }}
            >
              {devices.length === 0 && <option value="">Default camera</option>}
              {devices.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Camera ${i + 1}`}
                </option>
              ))}
            </Select>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setMirror((m) => !m)}>
            {mirror ? "Mirrored" : "Not mirrored"}
          </Button>
          {stream ? (
            <Button size="sm" variant="danger" icon={CameraOff} onClick={stop}>
              Stop camera
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon={Play} onClick={() => void start()}>
              Start camera
            </Button>
          )}
        </div>
      </Card>
      <div className="space-y-4">
        {error && <Callout tone="critical" title="Camera unavailable.">{error}</Callout>}
        <Card>
          <CardHeader icon={Camera} title="What the camera delivers" />
          <div className="grid grid-cols-2 gap-4 px-5 pb-5 text-[13px]">
            <Metric label="Resolution" value={settings?.width ? `${settings.width} × ${settings.height}` : "-"} sub={settings?.height ? (settings.height >= 1080 ? "Full HD" : settings.height >= 720 ? "HD" : "Low resolution") : ""} />
            <Metric label="Frame rate" value={fps ? `${fps} fps` : "-"} sub={fps ? (fps >= 25 ? "Smooth" : fps >= 15 ? "Low light slows it" : "Choppy") : ""} />
            <Metric label="Sharpness" value={q ? Math.round(q.sharpness).toString() : "-"} sub={q ? (q.sharpness >= 110 ? "Crisp" : q.sharpness >= 40 ? "Soft" : "Blurry") : ""} bar={q ? Math.min(100, q.sharpness / 3) : null} />
            <Metric label="Brightness" value={q ? `${Math.round((q.brightness / 255) * 100)}%` : "-"} sub={q ? `contrast ${Math.round(q.contrast)}` : ""} bar={q ? (q.brightness / 255) * 100 : null} />
          </div>
        </Card>
        {v.length > 0 && (
          <Card className="space-y-2 p-4">
            <div className="text-[13px] font-semibold">Lens and picture check</div>
            {v.map((x, i) => (
              <div key={i} className="flex items-start gap-2 text-[13px]">
                <Badge tone={x.tone}>{x.tone === "accent" ? "Good" : x.tone === "medium" ? "Check" : "Clean"}</Badge>
                <span className="text-fg-muted">{x.text}</span>
              </div>
            ))}
          </Card>
        )}
      </div>
    </div>
  );
}

export function Metric({ label, value, sub, bar }: { label: string; value: string; sub?: string; bar?: number | null }) {
  return (
    <div>
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="tabular font-display text-lg font-semibold">{value}</div>
      {bar != null && (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.max(2, Math.min(100, bar))}%` }} />
        </div>
      )}
      {sub && <div className="mt-0.5 text-[11px] text-fg-subtle">{sub}</div>}
    </div>
  );
}
