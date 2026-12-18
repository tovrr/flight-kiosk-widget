import {
  buildMarker,
  DEFAULT_REF,
  RESULTS_URL,
  SITE_URL,
  TP_TRS,
  TP_SEARCH_URL,
  SHOW_HOTELS,
  COLOR_PRIMARY,
  COLOR_ACCENT,
  LOCALE,
  CURRENCY,
} from "./config.js";

// Pure builders for every outgoing booking link, extracted from the components
// so the tracking (marker + shop) can be unit-tested without a renderer.
// Shop refs are resolved by the caller: the kiosk (useShopRef) and /embed
// (EmbedWidget) both go through resolveShopRef, which warns on a malformed code.
// SITE_URL must be an absolute http(s) URL, otherwise buildQrUrl warns and the
// QR uses the current origin.

export const WIDGET_ENDPOINT = "https://tpwidg.com/content";

// promo_id / campaign_id identify the *type* of widget (Flights Search Form).
const WIDGET_TYPE = { promo_id: "7879", campaign_id: "100" };

function widgetParams() {
  return {
    currency: CURRENCY,
    trs: TP_TRS,
    show_hotels: SHOW_HOTELS,
    powered_by: "false",
    locale: LOCALE,
    primary_override: COLOR_PRIMARY,
    color_button: COLOR_PRIMARY,
    color_icons: COLOR_PRIMARY,
    dark: "#262626",
    light: "#FFFFFF",
    secondary: "#FFFFFF",
    special: "#C4C4C4",
    color_focused: COLOR_ACCENT,
    border_radius: "8",
    no_labels: "",
    plain: "true",
    ...WIDGET_TYPE,
    // Only set searchUrl when a results host is configured; otherwise the
    // widget opens the Travelpayouts/Aviasales default page (still tracked).
    ...(TP_SEARCH_URL ? { searchUrl: TP_SEARCH_URL } : {}),
  };
}

/** Script URL + data-marker of the Travelpayouts search widget for a shop. */
export function buildWidgetScript(shopRef) {
  const marker = buildMarker(shopRef);
  const params = new URLSearchParams({ ...widgetParams(), shmarker: marker });
  return { src: `${WIDGET_ENDPOINT}?${params.toString()}`, marker };
}

/** "Popular flights" link carrying the shop as sub_id; null if not configured. */
export function buildResultsHref(shopRef) {
  if (!RESULTS_URL) return null;
  // Keep any #fragment last: sub_id must go before it, or it would be ignored.
  const hashAt = RESULTS_URL.indexOf("#");
  const base = hashAt === -1 ? RESULTS_URL : RESULTS_URL.slice(0, hashAt);
  const fragment = hashAt === -1 ? "" : RESULTS_URL.slice(hashAt);
  return `${base}${base.includes("?") ? "&" : "?"}sub_id=${encodeURIComponent(
    shopRef || DEFAULT_REF
  )}${fragment}`;
}

/** "Continue on mobile" QR target, keeping the shop `?ref=`. */
export function buildQrUrl(shopRef, origin) {
  let target;
  try {
    target = new URL(SITE_URL || origin);
    // A SITE_URL without http(s) (e.g. "kiosk.example.com:8080" parses with a
    // "kiosk.example.com:" scheme) is invalid for a scannable QR.
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      throw new TypeError("SITE_URL must start with http:// or https://");
    }
  } catch {
    // Invalid SITE_URL (unparsable or not http/https): warn, then fall back to
    // the current origin rather than crash. An unset SITE_URL is not an error.
    if (SITE_URL) {
      console.warn(
        `[flight-kiosk] Invalid SITE_URL "${SITE_URL}" (expected http:// or https://): the QR code uses the current origin.`
      );
    }
    target = new URL(origin);
  }
  target.pathname = "/";
  target.searchParams.set("ref", shopRef || DEFAULT_REF);
  return target.toString();
}
