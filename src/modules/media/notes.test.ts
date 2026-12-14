import { describe, expect, it } from "vitest";
import { backingBeat, DRUM_CH, notesJson, parseMidi, parseNotesJson, writeMidi, type Song } from "./midi";
import { chordFlow, chordOf, NoteRecorder, reportHtml, toBase64 } from "./notes";
import { FIRST_MIDI, KEY_COUNT } from "./keys";
import { lineAt } from "./Lyrics";

const song: Song = {
  name: "Test <song>",
  bpm: 100,
  timeSig: [4, 4],
  duration: 4.8,
  notes: [
    { t: 0, d: 2.4, midi: 60, vel: 100, ch: 0 },
    { t: 0, d: 2.4, midi: 64, vel: 90, ch: 0 },
    { t: 0, d: 2.4, midi: 67, vel: 80, ch: 0 },
    { t: 2.4, d: 2.4, midi: 57, vel: 100, ch: 0 },
    { t: 2.4, d: 2.4, midi: 60, vel: 90, ch: 0 },
    { t: 2.4, d: 2.4, midi: 64, vel: 80, ch: 0 },
    { t: 0, d: 0.1, midi: 36, vel: 110, ch: DRUM_CH },
  ],
};

describe("MIDI files", () => {
  it("round-trips notes, tempo and name", () => {
    const back = parseMidi(writeMidi(song));
    expect(back.bpm).toBe(100);
    expect(back.name).toBe("Test <song>");
    expect(back.notes).toHaveLength(song.notes.length);
    const sorted = [...song.notes].sort((a, b) => a.t - b.t || a.midi - b.midi);
    back.notes.forEach((n, i) => {
      expect(n.midi).toBe(sorted[i].midi);
      expect(n.ch).toBe(sorted[i].ch);
      expect(n.vel).toBe(sorted[i].vel);
      expect(n.t).toBeCloseTo(sorted[i].t, 2);
      expect(n.d).toBeCloseTo(sorted[i].d, 2);
    });
    expect(back.duration).toBeCloseTo(4.8, 2);
  });

  it("handles running status and tempo changes", () => {
    // Format 0, 96 tpq: tempo 120 → note on 60 at 0, off after 96 ticks (running status), tempo 60, note 62 for 96 ticks.
    const trk = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0x90, 60, 100, 0x60, 60, 0, 0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, 0, 0x90, 62, 90, 0x60, 0x80, 62, 0, 0, 0xff, 0x2f, 0];
    const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk.length, ...trk]);
    const s = parseMidi(bytes);
    expect(s.bpm).toBe(120);
    expect(s.notes.map((n) => [n.midi, n.t, n.d])).toEqual([
      [60, 0, 0.5],
      [62, 0.5, 1],
    ]);
  });

  it("rejects other files", () => {
    expect(() => parseMidi(new TextEncoder().encode("hello world, not midi"))).toThrow(/Not a MIDI/);
    expect(() => parseNotesJson('{"notes":[]}')).toThrow(/ORBIT notes/);
  });

  it("round-trips ORBIT notes JSON", () => {
    const back = parseNotesJson(notesJson({ ...song, key: "C major", flow: [{ t: 0, key: "C major", bpm: 100 }] }));
    expect(back.notes).toHaveLength(7);
    expect(back.key).toBe("C major");
    expect(back.bpm).toBe(100);
  });

  it("makes a four-on-the-floor backing beat", () => {
    const b = backingBeat(120, 2);
    expect(b.filter((n) => n.midi === 36).map((n) => n.t)).toEqual([0, 1]);
    expect(b.filter((n) => n.midi === 38).map((n) => n.t)).toEqual([0.5, 1.5]);
    expect(b.every((n) => n.ch === DRUM_CH)).toBe(true);
  });
});

describe("chords and takes", () => {
  it("names triads", () => {
    const w = (pcs: number[]) => Array.from({ length: 12 }, (_, i) => (pcs.includes(i) ? 1 : 0));
    expect(chordOf(w([0, 4, 7]))).toBe("C");
    expect(chordOf(w([9, 0, 4]))).toBe("Am");
    expect(chordOf(w([7, 11, 2]))).toBe("G");
    expect(chordOf(new Array(12).fill(0))).toBeNull();
  });

  it("follows the chord flow bar by bar", () => {
    const bars = chordFlow(song);
    expect(bars).toHaveLength(2);
    expect(bars[0].chords).toEqual(["C", "C", "C", "C"]);
    expect(bars[1].chords).toEqual(["Am", "Am", "Am", "Am"]);
  });

  it("records notes from key levels", () => {
    const r = new NoteRecorder();
    const lv = new Float32Array(KEY_COUNT);
    const i = 60 - FIRST_MIDI;
    r.feed(lv, 0);
    lv[i] = 0.9;
    r.feed(lv, 1000);
    r.note("C major", 120, 1500);
    lv[i] = 0.1;
    r.feed(lv, 1500);
    const t = r.take(2000)!;
    expect(t.notes).toEqual([{ t: 0, d: 0.5, midi: 60, vel: 114, ch: 0 }]);
    expect(t.key).toBe("C major");
    expect(t.bpm).toBe(120);
  });

  it("writes an escaped report", () => {
    const html = reportHtml(song);
    expect(html).toContain("Test &#60;song&#62;");
    expect(html).toContain("Chord flow");
    expect(html).not.toContain("<song>");
  });

  it("base64-encodes bytes", () => {
    expect(toBase64(new Uint8Array([77, 84, 104, 100]))).toBe("TVRoZA==");
  });

  it("finds the current lyric line", () => {
    const lines = [{ t: 1 }, { t: 5 }, { t: 9 }];
    expect(lineAt(lines, 0)).toBe(-1);
    expect(lineAt(lines, 6)).toBe(1);
  });
});
