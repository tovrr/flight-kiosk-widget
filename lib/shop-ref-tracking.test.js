import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resolveShopRef } from "@/lib/resolveShopRef";
import { DEFAULT_REF, TRAVELPAYOUTS_MARKER, buildMarker } from "@/lib/config";

/**
 * Tests the real shop-ref resolution logic (`lib/resolveShopRef.js`), the pure
 * core extracted from `useShopRef`. Priority: URL `?ref=` > persisted value >
 * DEFAULT_REF, both sources sanitised. The `sanitizeRef` / `buildMarker`
 * helpers themselves are covered by `config.test.js`.
 */
describe("resolveShopRef — source priority", () => {
  it("uses the URL ref when present and marks it to persist", () => {
    expect(resolveShopRef({ urlRef: "my-shop", storedRef: "old-shop" })).toEqual({
      ref: "my-shop",
      persist: true,
    });
  });

  it("falls back to the stored ref when the URL has none (no persist)", () => {
    expect(resolveShopRef({ urlRef: null, storedRef: "restored-shop" })).toEqual({
      ref: "restored-shop",
      persist: false,
    });
  });

  it("falls back to DEFAULT_REF when neither source is present", () => {
    expect(resolveShopRef({ urlRef: null, storedRef: null })).toEqual({
      ref: DEFAULT_REF,
      persist: false,
    });
    expect(resolveShopRef({})).toEqual({ ref: DEFAULT_REF, persist: false });
  });

  it("treats an empty/whitespace URL ref as absent", () => {
    expect(resolveShopRef({ urlRef: "   ", storedRef: "restored-shop" })).toEqual({
      ref: "restored-shop",
      persist: false,
    });
    expect(resolveShopRef({ urlRef: "", storedRef: null })).toEqual({
      ref: DEFAULT_REF,
      persist: false,
    });
  });
});

describe("resolveShopRef — sanitisation of both sources", () => {
  it("sanitises the URL ref (lowercase, dots → dashes)", () => {
    expect(resolveShopRef({ urlRef: "My.Shop" }).ref).toBe("my-shop");
  });

  it("sanitises the restored stored ref too", () => {
    expect(resolveShopRef({ storedRef: "  Cafe Central!!  " }).ref).toBe("cafe-central");
  });

  it("falls back to DEFAULT_REF when a source sanitises to nothing usable", () => {
    expect(resolveShopRef({ urlRef: "!!!" }).ref).toBe(DEFAULT_REF);
  });
});

describe("resolveShopRef — embed route (?ref= only, no storage)", () => {
  it("warns and normalises a malformed ?ref= with no stored value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(resolveShopRef({ urlRef: "Café.Central" }).ref).toBe("caf-central");
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
  it("is silent for a clean code and falls back to DEFAULT_REF when absent", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(resolveShopRef({ urlRef: "my-shop" }).ref).toBe("my-shop");
    expect(resolveShopRef({ urlRef: null }).ref).toBe(DEFAULT_REF);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("resolveShopRef — a ?ref= that yields no code counts as absent", () => {
  let warn;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  const UNREADABLE = ["!!!", ".", "مقهى"];

  it.each(UNREADABLE)("keeps the stored shop and writes nothing for %j", (urlRef) => {
    const resolved = resolveShopRef({ urlRef, storedRef: "cafe-central" });
    expect(resolved).toEqual({ ref: "cafe-central", persist: false });
    expect(buildMarker(resolved.ref)).toBe(`${TRAVELPAYOUTS_MARKER}.cafe-central`);
  });

  // Also the /embed case: no storage is ever passed there.
  it.each(UNREADABLE)("uses DEFAULT_REF, not persisted, for %j without a stored shop", (urlRef) => {
    for (const sources of [{ urlRef }, { urlRef, storedRef: null }]) {
      const resolved = resolveShopRef(sources);
      expect(resolved).toEqual({ ref: DEFAULT_REF, persist: false });
      expect(buildMarker(resolved.ref)).toBe(`${TRAVELPAYOUTS_MARKER}.direct`);
    }
  });

  it.each(UNREADABLE)("still warns once, naming the ignored value %j", (urlRef) => {
    resolveShopRef({ urlRef, storedRef: "cafe-central" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(`"${urlRef}"`);
  });

  it("still lets a readable code replace the stored shop", () => {
    const resolved = resolveShopRef({ urlRef: "New.Shop", storedRef: "cafe-central" });
    expect(resolved).toEqual({ ref: "new-shop", persist: true });
    expect(buildMarker(resolved.ref)).toBe(`${TRAVELPAYOUTS_MARKER}.new-shop`);
  });

  it("still persists an explicit ?ref=direct over the stored shop", () => {
    expect(resolveShopRef({ urlRef: "direct", storedRef: "cafe-central" })).toEqual({
      ref: "direct",
      persist: true,
    });
    expect(warn).not.toHaveBeenCalled();
  });
});
