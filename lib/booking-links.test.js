import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Every outgoing booking link must carry the right marker and shop:
 * widget script (shmarker + data-marker), "Popular flights" (sub_id) and the
 * mobile QR (?ref=). Config is read from env at import time, so each case
 * stubs the env and re-imports the modules. No network, no personal data.
 */

async function load(env = {}) {
  vi.resetModules();
  for (const k of [
    "NEXT_PUBLIC_TRAVELPAYOUTS_MARKER",
    "NEXT_PUBLIC_TP_TRS",
    "NEXT_PUBLIC_TP_SEARCH_URL",
    "NEXT_PUBLIC_RESULTS_URL",
    "NEXT_PUBLIC_SITE_URL",
  ]) {
    vi.stubEnv(k, undefined);
  }
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const links = await import("@/lib/bookingLinks");
  const { resolveShopRef } = await import("@/lib/resolveShopRef");
  return { ...links, resolveShopRef };
}

const widget = (links, ref) => {
  const { src, marker } = links.buildWidgetScript(ref);
  return { url: new URL(src), marker };
};

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("widget script — marker and shop", () => {
  it("carries <marker>.<shop> in shmarker and data-marker, on the TP host", async () => {
    const l = await load({
      NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "123456",
      NEXT_PUBLIC_TP_TRS: "999",
    });
    const { url, marker } = widget(l, "cafe-central");
    expect(url.origin + url.pathname).toBe("https://tpwidg.com/content");
    expect(url.searchParams.get("shmarker")).toBe("123456.cafe-central");
    expect(marker).toBe("123456.cafe-central");
    expect(url.searchParams.get("trs")).toBe("999");
  });

  it("uses the 'direct' shop when there is no ?ref=", async () => {
    const l = await load({ NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "123456" });
    const { ref } = l.resolveShopRef({ urlRef: null, storedRef: null });
    expect(widget(l, ref).marker).toBe("123456.direct");
    expect(widget(l, undefined).marker).toBe("123456.direct");
  });

  it("falls back to 'direct' for an invalid ?ref=", async () => {
    const l = await load({ NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "123456" });
    for (const bad of ["!!!", "...", "   ", "///"]) {
      const { ref } = l.resolveShopRef({ urlRef: bad });
      expect(widget(l, ref).marker).toBe("123456.direct");
    }
  });

  it("warns visibly on a malformed ?ref=, and not on a clean one", async () => {
    const l = await load({ NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "123456" });
    const warn = vi.mocked(console.warn);
    warn.mockClear();
    l.resolveShopRef({ urlRef: "cafe-central" });
    expect(warn).not.toHaveBeenCalled();
    const { ref } = l.resolveShopRef({ urlRef: "Café.Central" });
    expect(ref).toBe("caf-central");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("Café.Central");
    expect(warn.mock.calls[0][0]).toContain("caf-central");
    l.resolveShopRef({ urlRef: null, storedRef: "Shop.One" });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("neutralises separators and injection attempts in ?ref=", async () => {
    const l = await load({ NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "123456" });
    const { ref } = l.resolveShopRef({ urlRef: "a.b&shmarker=evil#x" });
    const { url, marker } = widget(l, ref);
    expect(marker).toBe("123456.a-b-shmarker-evil-x");
    expect(url.searchParams.getAll("shmarker")).toEqual([marker]);
    // exactly one dot: the marker/shop separator
    expect(marker.split(".")).toHaveLength(2);
  });

  it("keeps the shop of a long ?ref= within the cap", async () => {
    const l = await load({ NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "123456" });
    const { ref } = l.resolveShopRef({ urlRef: "x".repeat(500) });
    expect(widget(l, ref).marker).toBe(`123456.${"x".repeat(40)}`);
  });

  it("uses the stored ref when the URL has none", async () => {
    const l = await load({ NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "123456" });
    const { ref } = l.resolveShopRef({ urlRef: null, storedRef: "Shop.One" });
    expect(widget(l, ref).marker).toBe("123456.shop-one");
  });
});

describe("widget script — missing or empty environment", () => {
  it("without any env variable: placeholder marker, nobody is credited, no crash", async () => {
    const l = await load();
    const { url, marker } = widget(l, "shop-a");
    expect(marker).toBe("000000.shop-a");
    expect(url.searchParams.get("shmarker")).toBe("000000.shop-a");
    expect(url.searchParams.get("trs")).toBe("");
    expect(url.searchParams.has("searchUrl")).toBe(false);
  });

  it("an empty marker variable behaves like an unset one", async () => {
    const l = await load({ NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "" });
    expect(widget(l, "shop-a").marker).toBe("000000.shop-a");
  });

  it("passes searchUrl only when a results host is configured", async () => {
    const l = await load({ NEXT_PUBLIC_TP_SEARCH_URL: "flights.example.com" });
    expect(widget(l, "s").url.searchParams.get("searchUrl")).toBe(
      "flights.example.com"
    );
  });

  it("a malformed marker (dot) must not produce an ambiguous marker", async () => {
    const l = await load({ NEXT_PUBLIC_TRAVELPAYOUTS_MARKER: "12.34" });
    const { marker } = widget(l, "shop");
    expect(marker.split(".")).toHaveLength(2);
    expect(marker).toBe("12-34.shop");
  });
});

describe("'Popular flights' link — sub_id", () => {
  it("is hidden (null) when RESULTS_URL is not configured", async () => {
    const l = await load();
    expect(l.buildResultsHref("shop-a")).toBeNull();
  });

  it("appends sub_id with '?' or '&' depending on the base URL", async () => {
    let l = await load({ NEXT_PUBLIC_RESULTS_URL: "https://r.example.com/p" });
    expect(l.buildResultsHref("shop-a")).toBe(
      "https://r.example.com/p?sub_id=shop-a"
    );
    l = await load({ NEXT_PUBLIC_RESULTS_URL: "https://r.example.com/p?x=1" });
    expect(l.buildResultsHref("shop-a")).toBe(
      "https://r.example.com/p?x=1&sub_id=shop-a"
    );
  });

  it("keeps sub_id before a #fragment in RESULTS_URL", async () => {
    let l = await load({ NEXT_PUBLIC_RESULTS_URL: "https://r.example.com/p#top" });
    expect(l.buildResultsHref("shop-a")).toBe(
      "https://r.example.com/p?sub_id=shop-a#top"
    );
    l = await load({ NEXT_PUBLIC_RESULTS_URL: "https://r.example.com/p?x=1#a?b" });
    expect(l.buildResultsHref("shop-a")).toBe(
      "https://r.example.com/p?x=1&sub_id=shop-a#a?b"
    );
  });

  it("uses 'direct' when the shop is missing, and encodes odd values", async () => {
    const l = await load({ NEXT_PUBLIC_RESULTS_URL: "https://r.example.com/p" });
    expect(l.buildResultsHref("")).toBe("https://r.example.com/p?sub_id=direct");
    expect(l.buildResultsHref(undefined)).toBe(
      "https://r.example.com/p?sub_id=direct"
    );
    expect(l.buildResultsHref("a&b=c")).toBe(
      "https://r.example.com/p?sub_id=a%26b%3Dc"
    );
  });
});

describe("mobile QR link — ?ref=", () => {
  it("treats a SITE_URL without http(s) as invalid", async () => {
    for (const bad of ["kiosk.example.com", "kiosk.example.com:8080", "ftp://x.example.com", "javascript:alert(1)"]) {
      const l = await load({ NEXT_PUBLIC_SITE_URL: bad });
      expect(l.buildQrUrl("shop-a", "http://localhost:3000")).toBe(
        "http://localhost:3000/?ref=shop-a"
      );
      expect(console.warn).toHaveBeenLastCalledWith(expect.stringContaining(`"${bad}"`));
    }
    expect(console.warn).toHaveBeenCalledTimes(4);
  });

  it("keeps the shop on the canonical site URL", async () => {
    const l = await load({ NEXT_PUBLIC_SITE_URL: "https://kiosk.example.com/old?x=1" });
    const u = new URL(l.buildQrUrl("shop-a", "http://localhost:3000"));
    expect(u.origin).toBe("https://kiosk.example.com");
    expect(u.pathname).toBe("/");
    expect(u.searchParams.get("ref")).toBe("shop-a");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("falls back to the current origin when SITE_URL is unset", async () => {
    const l = await load();
    expect(l.buildQrUrl("shop-a", "http://localhost:3000")).toBe(
      "http://localhost:3000/?ref=shop-a"
    );
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("uses 'direct' when there is no shop", async () => {
    const l = await load();
    expect(l.buildQrUrl("", "http://localhost:3000")).toBe(
      "http://localhost:3000/?ref=direct"
    );
  });

  it("an invalid SITE_URL falls back to the current origin, no throw", async () => {
    const l = await load({ NEXT_PUBLIC_SITE_URL: "not a url" });
    expect(l.buildQrUrl("shop-a", "http://localhost:3000")).toBe(
      "http://localhost:3000/?ref=shop-a"
    );
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('"not a url"'));
  });
});
