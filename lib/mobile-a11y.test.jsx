import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AttractScreen from "@/components/AttractScreen";
import { KioskHeader } from "@/components/KioskScreen";
import { OfflineFallback } from "@/components/TravelWidget";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// WCAG relative-luminance contrast of `fg` (with alpha) over opaque `bg`.
function lum([r, g, b]) {
  const f = (c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(fg, alpha, bg) {
  const mix = fg.map((c, i) => c * alpha + bg[i] * (1 - alpha));
  const [a, b] = [lum(mix), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

describe("footer contrast (1.4.3)", () => {
  it("uses a footer text opacity that reaches 4.5:1 on #0A0A0A", () => {
    const src = read("components/KioskScreen.js");
    const footer = src.match(/<footer className="([^"]+)"/)[1];
    const alpha = Number(footer.match(/text-white\/(\d+)/)[1]) / 100;
    expect(contrast([255, 255, 255], alpha, [10, 10, 10])).toBeGreaterThanOrEqual(4.5);
    // Measured: white/30 = 2.6:1 (fail) before, white/60 = 7.6:1 after.
  });
});

describe("keyboard focus (2.4.7)", () => {
  it("defines a global :focus-visible ring", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid/);
  });
  it("attract screen takes focus so a keyboard user can start", () => {
    const html = renderToStaticMarkup(<AttractScreen onStart={() => {}} />);
    // React renders autoFocus as an effect, so assert the prop is in the source.
    expect(read("components/AttractScreen.js")).toMatch(/autoFocus/);
    expect(html).toContain("<button");
  });
});

describe("offline fallback", () => {
  const html = renderToStaticMarkup(<OfflineFallback onRetry={() => {}} />);
  it("is announced to assistive tech", () => {
    expect(html).toContain('role="alert"');
  });
  it("retry button has a 44 px minimum touch target", () => {
    expect(html).toMatch(/<button[^>]*class="[^"]*min-h-11/);
  });
  it("decorative icons are hidden from assistive tech", () => {
    expect(html).toContain('aria-hidden="true"');
  });
});

describe("header at 320-375 px", () => {
  const html = renderToStaticMarkup(
    <KioskHeader shopRef="a-very-long-shop-code-brussels-midi" isTracked />
  );
  it("truncates the shop badge instead of overflowing", () => {
    expect(html).toMatch(/class="[^"]*min-w-0[^"]*"/);
    expect(html).toContain('class="truncate"');
    expect(html).toContain('title="a-very-long-shop-code-brussels-midi"');
  });
  it("uses a smaller title and padding below sm", () => {
    expect(html).toContain("px-4");
    expect(html).toContain("text-2xl");
  });
});

describe("touch targets and viewport height", () => {
  const src = read("components/KioskScreen.js");
  it("popular-flights link keeps 44 px minimum", () => {
    expect(src).toMatch(/<a[\s\S]*?className="[^"]*min-h-11/);
  });
  it("main container uses dynamic viewport height (mobile browser bars)", () => {
    expect(src).toContain("h-dvh");
    expect(src).not.toContain("h-screen");
  });
  it("error screen CTA keeps 44 px minimum", () => {
    expect(read("app/error.js")).toContain("min-h-11");
  });
});
