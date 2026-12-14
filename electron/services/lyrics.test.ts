import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ net: { fetch: vi.fn() } }));
const { cleanQuery, currentLine, find, parseLrc } = await import("./lyrics");

describe("lyrics", () => {
  it("cleans video-style titles", () => {
    expect(cleanQuery("Queen - Bohemian Rhapsody (Official Video Remastered)", "Queen Official")).toEqual({ title: "Bohemian Rhapsody", artist: "Queen" });
    expect(cleanQuery("Blinding Lights [Lyrics]", "The Weeknd - Topic")).toEqual({ title: "Blinding Lights", artist: "The Weeknd" });
    expect(cleanQuery("Song ft. Someone", "Artist & Other")).toEqual({ title: "Song", artist: "Artist" });
    // Non-noise brackets stay.
    expect(cleanQuery("Song (Acoustic)", "A").title).toBe("Song (Acoustic)");
  });

  it("parses LRC with repeated stamps and skips tags", () => {
    const lines = parseLrc("[ar:Someone]\n[00:12.50]Hello\n[01:02.00][00:05.10]Chorus\n[00:20.00]\n");
    expect(lines.map((l) => [l.t, l.text])).toEqual([
      [5.1, "Chorus"],
      [12.5, "Hello"],
      [20, ""],
      [62, "Chorus"],
    ]);
    expect(currentLine(lines, 0)).toBe(-1);
    expect(currentLine(lines, 13)).toBe(1);
    expect(currentLine(lines, 999)).toBe(3);
  });

  it("sends nothing while off", async () => {
    const { net } = await import("electron");
    const r = await find(false, { title: "x", artist: "y", album: "", duration: null });
    expect(r.status).toBe("off");
    expect(net.fetch).not.toHaveBeenCalled();
  });
});
