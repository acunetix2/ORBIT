import { describe, expect, it, vi } from "vitest";

const fetch = vi.fn();
vi.mock("electron", () => ({ net: { fetch } }));
const { find, okImageUrl, _reset } = await import("./artwork");

describe("artwork", () => {
  it("accepts only Deezer's https image CDN", () => {
    expect(okImageUrl("https://e-cdns-images.dzcdn.net/images/artist/abc/500x500.jpg")).toBe(true);
    expect(okImageUrl("http://e-cdns-images.dzcdn.net/x.jpg")).toBe(false);
    expect(okImageUrl("https://evil.example/dzcdn.net.jpg")).toBe(false);
    expect(okImageUrl("https://dzcdn.net.evil.example/x.jpg")).toBe(false);
    expect(okImageUrl("javascript:alert(1)")).toBe(false);
    expect(okImageUrl(42)).toBe(false);
  });

  it("sends nothing while off", async () => {
    _reset();
    fetch.mockReset();
    const r = await find(false, { title: "Song", artist: "Artist" });
    expect(r.status).toBe("off");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns images as data URLs and refuses non-images", async () => {
    _reset();
    fetch.mockReset();
    const img = (type: string) => ({ ok: true, headers: new Headers({ "content-type": type }), arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
    fetch.mockImplementation(async (url: string) => {
      if (url.includes("/search/track"))
        return { ok: true, json: async () => ({ data: [{ artist: { name: "Artist", picture_big: "https://e-cdns-images.dzcdn.net/images/artist/a1/500x500.jpg" }, album: { cover_big: "https://e-cdns-images.dzcdn.net/images/cover/c1/500x500.jpg" } }] }) };
      if (url.includes("/artist/")) return img("image/jpeg");
      return img("text/html");
    });
    const r = await find(true, { title: "Song", artist: "Artist" });
    expect(r.status).toBe("found");
    expect(r.artistImage).toBe("data:image/jpeg;base64,AQID");
    expect(r.cover).toBeNull();
    expect(String(fetch.mock.calls[0][0])).toContain("api.deezer.com");
  });
});
