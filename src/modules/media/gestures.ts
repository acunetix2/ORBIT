// Hand gestures from the webcam, without recognising faces or hands: tiny greyscale frames are
// compared with the previous one, and only where motion happens is used.
//   swipe right / left   a burst of motion travelling across the frame
//   wave                  motion going back and forth three times quickly
// Frames stay in memory; nothing is recorded or sent.

export type Gesture = "swipe-right" | "swipe-left" | "wave";

const W = 64;
const H = 48;

interface Point {
  t: number;
  x: number; // 0..1, already mirrored (your right = right)
  e: number; // share of the frame moving
}

/** Pure part: motion centroids in, gestures out. */
export class GestureDetector {
  private trail: Point[] = [];
  private coolUntil = 0;

  /** x: centroid of motion (mirrored, 0..1) or null when still; energy: moving share of the frame. */
  push(t: number, x: number | null, energy: number): Gesture | null {
    if (t < this.coolUntil) {
      this.trail = [];
      return null;
    }
    if (x == null || energy < 0.02) {
      // A pause ends a stroke; keep the recent trail briefly for waves.
      this.trail = this.trail.filter((p) => t - p.t < 400);
      return null;
    }
    this.trail.push({ t, x, e: energy });
    this.trail = this.trail.filter((p) => t - p.t < 1300);
    const g = this.detect(t);
    if (g) {
      this.coolUntil = t + 1200;
      this.trail = [];
    }
    return g;
  }

  private detect(t: number): Gesture | null {
    const tr = this.trail;
    if (tr.length < 4) return null;
    // Wave: three or more direction changes, each a real move, within 1.3 s.
    let turns = 0;
    let dir = 0;
    let anchor = tr[0].x;
    for (const p of tr) {
      const d = p.x - anchor;
      if (Math.abs(d) > 0.08) {
        const s = Math.sign(d);
        if (dir && s !== dir) turns++;
        dir = s;
        anchor = p.x;
      }
    }
    if (turns >= 3) return "wave";
    // Swipe: within the last 0.7 s, moved more than a third of the frame one way, steadily.
    const recent = tr.filter((p) => t - p.t < 700);
    if (recent.length < 4) return null;
    const dx = recent[recent.length - 1].x - recent[0].x;
    let back = 0;
    for (let i = 1; i < recent.length; i++) if (Math.sign(recent[i].x - recent[i - 1].x) === -Math.sign(dx)) back += Math.abs(recent[i].x - recent[i - 1].x);
    if (Math.abs(dx) > 0.35 && back < Math.abs(dx) * 0.25) return dx > 0 ? "swipe-right" : "swipe-left";
    return null;
  }
}

/** Motion between two greyscale frames: centroid x (mirrored) and the moving share. */
export function motion(prev: Uint8Array, cur: Uint8Array, threshold = 28): { x: number | null; energy: number } {
  let n = 0;
  let sx = 0;
  for (let i = 0; i < cur.length; i++) {
    if (Math.abs(cur[i] - prev[i]) > threshold) {
      n++;
      sx += i % W;
    }
  }
  const energy = n / cur.length;
  return { x: n ? 1 - sx / n / (W - 1) : null, energy };
}

/** Opens the camera at low resolution and calls onGesture; also draws a mirrored preview into `preview`. */
export async function startGestures(onGesture: (g: Gesture) => void, preview?: HTMLCanvasElement | null): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 160, height: 120, frameRate: 15 }, audio: false });
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  const small = document.createElement("canvas");
  small.width = W;
  small.height = H;
  const g = small.getContext("2d", { willReadFrequently: true })!;
  const det = new GestureDetector();
  let prev: Uint8Array | null = null;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    g.drawImage(video, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data;
    const cur = new Uint8Array(W * H);
    for (let i = 0; i < cur.length; i++) cur[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
    if (prev) {
      const m = motion(prev, cur);
      const ges = det.push(performance.now(), m.x, m.energy);
      if (ges) onGesture(ges);
      if (preview) {
        const pg = preview.getContext("2d")!;
        pg.save();
        pg.scale(-1, 1);
        pg.drawImage(video, -preview.width, 0, preview.width, preview.height);
        pg.restore();
        if (m.x != null && m.energy > 0.02) {
          pg.fillStyle = "rgba(52, 211, 153, 0.9)";
          pg.beginPath();
          pg.arc(m.x * preview.width, preview.height / 2, 5, 0, Math.PI * 2);
          pg.fill();
        }
      }
    }
    prev = cur;
    setTimeout(tick, 66);
  };
  tick();
  return () => {
    stopped = true;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
}
