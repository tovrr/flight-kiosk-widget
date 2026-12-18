import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import EmbedWidget from "@/components/EmbedWidget";

/** /embed reads ?ref= the same way as the kiosk: resolved, and never silently. */

let query = "";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(query),
}));
vi.mock("@/components/TravelWidget", () => ({
  default: ({ shopRef }) => <p data-shop={shopRef} />,
}));

const render = (search) => {
  query = search;
  return renderToStaticMarkup(<EmbedWidget />);
};

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("/embed ?ref=", () => {
  it("passes a clean code through without a warning", () => {
    expect(render("ref=cafe-central")).toContain('data-shop="cafe-central"');
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("warns on a malformed code, naming the raw and the used value", () => {
    expect(render("ref=Caf%C3%A9.Central")).toContain('data-shop="caf-central"');
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringMatching(/"Café\.Central".*"caf-central"/)
    );
  });

  it("uses 'direct' without a warning when ?ref= is absent or blank", () => {
    for (const search of ["", "ref=", "ref=%20%20"]) {
      expect(render(search)).toContain('data-shop="direct"');
    }
    expect(console.warn).not.toHaveBeenCalled();
  });
});
