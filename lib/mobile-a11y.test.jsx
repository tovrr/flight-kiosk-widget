import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import postcss from "postcss";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import ErrorScreen from "@/app/error";
import AttractScreen from "@/components/AttractScreen";
import { KioskHeader, KioskView } from "@/components/KioskScreen";
import { OfflineFallback } from "@/components/TravelWidget";

// The stylesheet as Tailwind builds it, so tests see the real cascade layers.
let css;
beforeAll(async () => {
  const from = fileURLToPath(new URL("../app/globals.css", import.meta.url));
  const base = fileURLToPath(new URL("..", import.meta.url));
  const out = await postcss([tailwind({ base })]).process(readFileSync(from, "utf8"), { from });
  css = out.root;
}, 30_000);

// Winning value of `prop` for an element with `classes`, following the CSS
// cascade: layer first (unlayered beats all), then specificity, then order.
// Only covers the selectors used here: `.class`, `.class:focus-visible`,
// `:focus-visible`; rules inside @media / @supports are ignored.
function computed(classes, prop, { focusVisible = false } = {}) {
  const layers = [];
  css.walkAtRules("layer", (at) => {
    for (const name of at.params.split(",").map((n) => n.trim())) {
      if (!layers.includes(name)) layers.push(name);
    }
  });

  const specificity = new Map();
  for (const cls of classes) {
    const sel = `.${cls.replace(/[^\w-]/g, "\\$&")}`;
    specificity.set(sel, 1);
    if (focusVisible) specificity.set(`${sel}:focus-visible`, 2);
  }
  if (focusVisible) specificity.set(":focus-visible", 1);

  let best;
  css.walkDecls(prop, (decl) => {
    let selector = "";
    let layer = Infinity;
    for (let node = decl.parent; node.type !== "root"; node = node.parent) {
      if (node.type === "rule") {
        selector = selector ? selector.replaceAll("&", node.selector) : node.selector;
      } else if (node.name === "layer") {
        layer = layers.indexOf(node.params);
      } else {
        return;
      }
    }
    for (const part of selector.split(",").map((s) => s.trim())) {
      const spec = specificity.get(part);
      if (!spec) continue;
      const wins = !best || layer > best.layer || (layer === best.layer && spec >= best.spec);
      if (wins) best = { layer, spec, value: decl.value };
    }
  });
  return best?.value;
}

// Class list of the first rendered element matching the opening-tag pattern.
function classesOf(html, tag) {
  const element = html.match(new RegExp(`<${tag}[^>]*>`))?.[0];
  expect(element, `no element matching <${tag}>`).toBeDefined();
  return element.match(/class="([^"]*)"/)[1].split(" ");
}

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

const view = () =>
  renderToStaticMarkup(
    <KioskView shopRef="shop" isTracked resultsHref="https://example.test/results" sessionKey={0} />
  );
const attract = () => renderToStaticMarkup(<AttractScreen onStart={() => {}} />);
const errorScreen = () => renderToStaticMarkup(<ErrorScreen reset={() => {}} />);

describe("footer contrast (1.4.3)", () => {
  it("uses a footer text opacity that reaches 4.5:1 on #0A0A0A", () => {
    const opacity = classesOf(view(), "footer").find((c) => /^text-white\/\d+$/.test(c));
    const alpha = Number(opacity.split("/")[1]) / 100;
    expect(contrast([255, 255, 255], alpha, [10, 10, 10])).toBeGreaterThanOrEqual(4.5);
    // Computed: white/30 = 2.59:1 (fail) before, white/60 = 7.30:1 after.
  });
});

describe("keyboard focus (2.4.7)", () => {
  const focused = (classes, prop) => computed(classes, prop, { focusVisible: true });

  it("draws the global ring on an ordinary control", () => {
    expect(focused([], "outline")).toContain("3px solid");
    expect(focused([], "outline-offset")).toBe("2px");
    expect(focused([], "box-shadow")).toBe("0 0 0 2px var(--color-flash-black)");
  });

  it.each([
    ["attract", attract],
    ["error", errorScreen],
  ])("keeps the ring inside the viewport on the full-screen %s button", (_, render) => {
    const classes = classesOf(render(), "button");
    expect(classes).toContain("inset-0");
    expect(focused(classes, "outline")).toContain("3px solid");
    expect(focused(classes, "outline-offset")).toBe("-10px");
    expect(focused(classes, "box-shadow")).not.toContain("--color-flash-black");
  });

  it("attract screen takes focus so a keyboard user can start", () => {
    expect(attract()).toMatch(/<button[^>]*\sautofocus=""/i);
  });
});

describe("offline fallback", () => {
  const html = () => renderToStaticMarkup(<OfflineFallback onRetry={() => {}} />);
  it("is announced to assistive tech", () => {
    expect(html()).toContain('role="alert"');
  });
  it("retry button has a 44 px minimum touch target", () => {
    expect(computed(classesOf(html(), "button"), "min-height")).toBe("calc(var(--spacing) * 11)");
  });
});

describe("header at 320-375 px", () => {
  const html = renderToStaticMarkup(
    <KioskHeader shopRef="a-very-long-shop-code-brussels-midi" isTracked />
  );
  it("lets the shop badge shrink and truncate instead of overflowing", () => {
    const badge = classesOf(html, 'span title="a-very-long-shop-code-brussels-midi"');
    expect(computed(badge, "min-width")).toMatch(/^(0|calc\(var\(--spacing\) \* 0\))/);
    const label = classesOf(html, 'span class="truncate"');
    expect(computed(label, "text-overflow")).toBe("ellipsis");
  });
  it("uses a smaller title and padding below sm", () => {
    expect(classesOf(html, "header")).toContain("px-4");
    expect(classesOf(html, "h1")).toContain("text-2xl");
  });
});

describe("attract screen at 320 px", () => {
  it("lets the brand row wrap and uses a smaller title instead of clipping it", () => {
    const html = attract();
    expect(computed(classesOf(html, "div"), "flex-wrap")).toBe("wrap");
    expect(computed(classesOf(html, "h1"), "font-size")).toBe("var(--text-4xl)");
  });
});

describe("touch targets and viewport height", () => {
  // 11 × the 0.25rem Tailwind spacing unit = 44 px.
  const minTarget = "calc(var(--spacing) * 11)";

  it("popular-flights link keeps 44 px minimum", () => {
    const link = classesOf(view(), 'a href="https://example.test/results"');
    expect(computed(link, "min-height")).toBe(minTarget);
  });
  it("main container uses dynamic viewport height (mobile browser bars)", () => {
    expect(computed(classesOf(view(), "main"), "height")).toBe("100dvh");
  });
  it("error screen CTA keeps 44 px minimum", () => {
    const cta = errorScreen().match(/<span class="[^"]*rounded-full[^"]*">/)[0];
    expect(computed(classesOf(cta, "span"), "min-height")).toBe(minTarget);
  });
});
