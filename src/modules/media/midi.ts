// Standard MIDI files (.mid) and ORBIT's own notes files (.json), read and written in the
// renderer. Pure code: no audio here (see synth.ts).

export interface Note {
  /** Start, seconds. */
  t: number;
  /** Length, seconds. */
  d: number;
  midi: number;
  /** 1..127 */
  vel: number;
  /** MIDI channel 0..15; 9 is drums. */
  ch: number;
}

export interface Song {
  name: string | null;
  bpm: number;
  timeSig: [number, number];
  duration: number;
  notes: Note[];
  /** Key and tempo over time, when the file came from ORBIT's recorder. */
  key?: string | null;
  flow?: { t: number; key: string | null; bpm: number | null }[];
}

export const DRUM_CH = 9;

class Reader {
  o = 0;
  constructor(public b: Uint8Array) {}
  u8() {
    if (this.o >= this.b.length) throw new Error("MIDI file ends early");
    return this.b[this.o++];
  }
  u16() {
    return (this.u8() << 8) | this.u8();
  }
  u32() {
    return ((this.u8() << 24) >>> 0) + (this.u8() << 16) + (this.u8() << 8) + this.u8();
  }
  str(n: number) {
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8());
    return s;
  }
  vlq() {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const c = this.u8();
      v = (v << 7) | (c & 0x7f);
      if (!(c & 0x80)) return v;
    }
    throw new Error("bad MIDI length");
  }
}

/** Parse a Standard MIDI File (format 0 or 1). */
export function parseMidi(data: ArrayBuffer | Uint8Array): Song {
  const r = new Reader(data instanceof Uint8Array ? data : new Uint8Array(data));
  if (r.str(4) !== "MThd") throw new Error("Not a MIDI file.");
  const hlen = r.u32();
  r.u16(); // format
  const ntrks = r.u16();
  const division = r.u16();
  r.o = 8 + hlen;
  const smpte = (division & 0x8000) !== 0;
  const tpq = smpte ? 0 : division;
  const tps = smpte ? -((division >> 8) << 24 >> 24) * (division & 0xff) : 0;

  const tempos: { tick: number; uspq: number }[] = [];
  const evs: { tick: number; on: boolean; ch: number; key: number; vel: number }[] = [];
  let name: string | null = null;
  let timeSig: [number, number] = [4, 4];

  for (let t = 0; t < ntrks && r.o < r.b.length; t++) {
    const id = r.str(4);
    const len = r.u32();
    const end = r.o + len;
    if (id !== "MTrk") {
      r.o = end;
      continue;
    }
    let tick = 0;
    let status = 0;
    while (r.o < end) {
      tick += r.vlq();
      let b = r.u8();
      if (b < 0x80) {
        // Running status: reuse the last status byte.
        r.o--;
        b = status;
      } else if (b < 0xf0) status = b;
      if (b === 0xff) {
        const type = r.u8();
        const l = r.vlq();
        const start = r.o;
        if (type === 0x51 && l === 3) tempos.push({ tick, uspq: (r.u8() << 16) | (r.u8() << 8) | r.u8() });
        else if (type === 0x58 && l >= 2) timeSig = [r.u8(), 2 ** r.u8()];
        else if ((type === 0x03 || type === 0x01) && !name) name = r.str(l).trim() || null;
        r.o = start + l;
        if (type === 0x2f) break;
      } else if (b === 0xf0 || b === 0xf7) r.o += r.vlq();
      else {
        const kind = b & 0xf0;
        const ch = b & 0x0f;
        if (kind === 0x80 || kind === 0x90) {
          const key = r.u8();
          const vel = r.u8();
          evs.push({ tick, on: kind === 0x90 && vel > 0, ch, key, vel });
        } else if (kind === 0xc0 || kind === 0xd0) r.u8();
        else {
          r.u8();
          r.u8();
        }
      }
    }
    r.o = end;
  }

  // Ticks to seconds through the tempo map.
  tempos.sort((a, b) => a.tick - b.tick);
  const map = tempos.length && tempos[0].tick === 0 ? tempos : [{ tick: 0, uspq: 500000 }, ...tempos];
  const secAt = (tick: number) => {
    if (smpte) return tick / tps;
    let s = 0;
    for (let i = 0; i < map.length; i++) {
      const next = map[i + 1]?.tick ?? Infinity;
      if (tick <= map[i].tick) break;
      s += ((Math.min(tick, next) - map[i].tick) * map[i].uspq) / 1e6 / tpq;
      if (tick < next) break;
    }
    return s;
  };

  evs.sort((a, b) => a.tick - b.tick || Number(a.on) - Number(b.on));
  const open = new Map<number, { t: number; vel: number }[]>();
  const notes: Note[] = [];
  for (const e of evs) {
    const k = e.ch * 128 + e.key;
    const at = secAt(e.tick);
    if (e.on) {
      const list = open.get(k) ?? [];
      list.push({ t: at, vel: e.vel });
      open.set(k, list);
    } else {
      const s = open.get(k)?.shift();
      if (s) notes.push({ t: s.t, d: Math.max(0.03, at - s.t), midi: e.key, vel: s.vel, ch: e.ch });
    }
  }
  // Notes never switched off end a beat later.
  for (const [k, list] of open) for (const s of list) notes.push({ t: s.t, d: 0.5, midi: k % 128, vel: s.vel, ch: Math.floor(k / 128) });
  notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
  const bpm = Math.round((60e6 / map[0].uspq) * 10) / 10;
  return { name, bpm, timeSig, duration: notes.reduce((m, n) => Math.max(m, n.t + n.d), 0), notes };
}

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}

/** Write a format-0 MIDI file (480 ticks per beat). */
export function writeMidi(song: Pick<Song, "notes" | "bpm" | "name">): Uint8Array {
  const tpq = 480;
  const bpm = song.bpm > 0 ? song.bpm : 120;
  const toTick = (s: number) => Math.max(0, Math.round((s * bpm * tpq) / 60));
  const ev: { tick: number; bytes: number[]; order: number }[] = [];
  const uspq = Math.round(60e6 / bpm);
  ev.push({ tick: 0, order: 0, bytes: [0xff, 0x51, 0x03, (uspq >> 16) & 0xff, (uspq >> 8) & 0xff, uspq & 0xff] });
  if (song.name) {
    const nm = [...new TextEncoder().encode(song.name.slice(0, 120))];
    ev.push({ tick: 0, order: 0, bytes: [0xff, 0x03, ...vlq(nm.length), ...nm] });
  }
  for (const n of song.notes) {
    const ch = n.ch & 0x0f;
    const key = Math.max(0, Math.min(127, Math.round(n.midi)));
    const vel = Math.max(1, Math.min(127, Math.round(n.vel)));
    const on = toTick(n.t);
    ev.push({ tick: on, order: 2, bytes: [0x90 | ch, key, vel] });
    ev.push({ tick: Math.max(on + 1, toTick(n.t + n.d)), order: 1, bytes: [0x80 | ch, key, 0] });
  }
  ev.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const body: number[] = [];
  let last = 0;
  for (const e of ev) {
    body.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  body.push(0, 0xff, 0x2f, 0);
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, tpq >> 8, tpq & 0xff];
  const len = body.length;
  return new Uint8Array([...head, 0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff, ...body]);
}

/** ORBIT notes file (what the recorder exports as JSON). */
export function parseNotesJson(text: string): Song {
  const j = JSON.parse(text) as Partial<Song> & { format?: string };
  if (j.format !== "orbit-notes" || !Array.isArray(j.notes)) throw new Error("Not an ORBIT notes file.");
  const notes = j.notes
    .filter((n): n is Note => !!n && Number.isFinite(n.t) && Number.isFinite(n.d) && Number.isFinite(n.midi))
    .map((n) => ({ t: Math.max(0, n.t), d: Math.max(0.03, n.d), midi: Math.max(0, Math.min(127, Math.round(n.midi))), vel: Math.max(1, Math.min(127, Math.round(n.vel ?? 90))), ch: Math.max(0, Math.min(15, Math.round(n.ch ?? 0))) }))
    .slice(0, 200_000)
    .sort((a, b) => a.t - b.t);
  return {
    name: typeof j.name === "string" ? j.name.slice(0, 200) : null,
    bpm: Number.isFinite(j.bpm) && j.bpm! > 20 && j.bpm! < 400 ? j.bpm! : 120,
    timeSig: [4, 4],
    duration: notes.reduce((m, n) => Math.max(m, n.t + n.d), 0),
    notes,
    key: typeof j.key === "string" ? j.key : null,
    flow: Array.isArray(j.flow) ? j.flow.slice(0, 20_000) : [],
  };
}

export function notesJson(song: Song): string {
  return JSON.stringify({ format: "orbit-notes", version: 1, name: song.name, bpm: song.bpm, key: song.key ?? null, duration: song.duration, flow: song.flow ?? [], notes: song.notes.map((n) => ({ t: +n.t.toFixed(3), d: +n.d.toFixed(3), midi: n.midi, vel: n.vel, ch: n.ch })) });
}

/** A simple rock beat (kick 1 & 3, snare 2 & 4, eighth-note hats) for songs without drums. */
export function backingBeat(bpm: number, duration: number, beatsPerBar = 4): Note[] {
  const beat = 60 / (bpm > 0 ? bpm : 120);
  const out: Note[] = [];
  for (let i = 0, t = 0; t < duration; i++, t = i * beat) {
    const inBar = i % beatsPerBar;
    if (inBar === 0 || inBar === 2) out.push({ t, d: 0.1, midi: 36, vel: inBar === 0 ? 110 : 95, ch: DRUM_CH });
    if (inBar === 1 || inBar === 3) out.push({ t, d: 0.1, midi: 38, vel: 100, ch: DRUM_CH });
    out.push({ t, d: 0.05, midi: 42, vel: 70, ch: DRUM_CH }, { t: t + beat / 2, d: 0.05, midi: 42, vel: 50, ch: DRUM_CH });
  }
  return out;
}
