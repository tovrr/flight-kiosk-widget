"use client";

import { useEffect, useRef, useState } from "react";
import { WifiOff, RotateCw } from "lucide-react";
import { buildWidgetScript } from "@/lib/bookingLinks";
import { t } from "@/lib/i18n";

// Travelpayouts "Flights Search Form" widget. Script URL and marker
// (buildMarker: every booking traced to its shop) come from lib/bookingLinks.

// If the widget hasn't rendered within this delay, assume the service is
// unavailable (flaky in-store wifi) and show the fallback.
const LOAD_TIMEOUT_MS = 8000;

/**
 * Loads the Travelpayouts flight-search widget, injecting the `shmarker`
 * derived from the shop ref. Shows a skeleton while it loads and a fallback
 * message if the service fails to load (no network), instead of an empty frame.
 *
 * @param {{ shopRef: string }} props
 */
export default function TravelWidget({ shopRef }) {
  const containerRef = useRef(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  // Bumped by "Retry" to reload the widget.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    setFailed(false);
    setLoading(true);
    const { src, marker } = buildWidgetScript(shopRef);
    container.innerHTML = "";

    // Flip out of the loading state as soon as the widget injects real DOM
    // (any non-SCRIPT node), which is more responsive than a fixed delay.
    const observer = new MutationObserver((mutations) => {
      const rendered = mutations.some((m) =>
        Array.from(m.addedNodes).some((n) => n.nodeName !== "SCRIPT")
      );
      if (rendered) {
        setLoading(false);
        observer.disconnect();
      }
    });
    observer.observe(container, { childList: true, subtree: true });

    const script = document.createElement("script");
    script.async = true;
    script.charset = "utf-8";
    script.src = src;
    script.setAttribute("data-marker", marker);
    // Direct network failure (offline, host unreachable).
    script.onerror = () => {
      setFailed(true);
      setLoading(false);
    };
    container.appendChild(script);

    // Safety net: if nothing rendered in time, switch to the fallback message.
    const timer = setTimeout(() => {
      const rendered = Array.from(container.children).some(
        (el) => el.tagName !== "SCRIPT"
      );
      if (!rendered) {
        setFailed(true);
        setLoading(false);
      }
    }, LOAD_TIMEOUT_MS);

    return () => {
      clearTimeout(timer);
      observer.disconnect();
      container.innerHTML = "";
    };
  }, [shopRef, attempt]);

  return (
    <div className="relative w-full max-w-5xl">
      <div
        ref={containerRef}
        data-testid="travel-widget"
        className={`min-h-[220px] items-center justify-center ${
          failed ? "hidden" : "flex"
        }`}
      />

      {/* Skeleton placeholder while the third-party widget boots. */}
      {loading && !failed && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-start"
        >
          <div className="w-full animate-pulse rounded-2xl bg-white/95 p-4">
            <div className="flex flex-wrap gap-3">
              <div className="h-16 flex-1 min-w-[150px] rounded-lg bg-black/10" />
              <div className="h-16 flex-1 min-w-[150px] rounded-lg bg-black/10" />
              <div className="h-16 flex-1 min-w-[120px] rounded-lg bg-black/10" />
              <div className="h-16 flex-1 min-w-[120px] rounded-lg bg-black/10" />
              <div className="h-16 w-32 rounded-lg bg-black/20" />
            </div>
          </div>
        </div>
      )}

      {failed && <OfflineFallback onRetry={() => setAttempt((n) => n + 1)} />}
    </div>
  );
}

/**
 * Fallback shown when the widget cannot load. `role="alert"` makes assistive
 * tech announce it (the failure is otherwise only visible); the retry button
 * keeps a 44 px minimum touch target.
 *
 * @param {{ onRetry: () => void }} props
 */
export function OfflineFallback({ onRetry }) {
  return (
    <div
      role="alert"
      className="mx-auto flex w-full max-w-md flex-col items-center gap-3 rounded-2xl bg-white/95 p-8 text-center text-flash-black"
    >
      <WifiOff className="h-9 w-9" strokeWidth={2} />
      <p className="text-lg font-black">{t("offline.title")}</p>
      <p className="text-sm text-black/60">{t("offline.body")}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-1 flex min-h-11 min-w-11 items-center gap-2 rounded-full bg-flash-black px-6 py-3 text-sm font-black uppercase tracking-wide text-white transition active:scale-95"
      >
        <RotateCw className="h-4 w-4" />
        {t("offline.retry")}
      </button>
    </div>
  );
}
