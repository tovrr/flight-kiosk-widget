/*
 * FlightKiosk embed loader — drop one line on any website:
 *
 *   <script src="https://YOUR-APP/embed.js" data-ref="your-shop" async></script>
 *
 * It injects a responsive <iframe> of the flight-search widget, tracked by the
 * `data-ref` shop. Optional `data-target="#css-selector"` mounts it into a
 * specific element instead of right after the script tag.
 */
(function () {
  var script = document.currentScript;
  if (!script) return;

  var origin;
  try {
    origin = new URL(script.src).origin;
  } catch (e) {
    return;
  }

  var ref = script.getAttribute("data-ref") || "";
  var qs = ref ? "?ref=" + encodeURIComponent(ref) : "";

  var iframe = document.createElement("iframe");
  iframe.src = origin + "/embed" + qs;
  iframe.title = "Flight search";
  iframe.loading = "lazy";
  iframe.setAttribute("scrolling", "no");
  iframe.style.cssText =
    "width:100%;border:0;overflow:hidden;display:block;height:260px;max-width:960px;margin:0 auto;";

  var targetSel = script.getAttribute("data-target");

  // The requested element, or null: missing, not parsed yet, invalid selector.
  function findTarget() {
    if (!targetSel) return null;
    try {
      var el = document.querySelector(targetSel);
      return el && !inHead(el) ? el : null;
    } catch (e) {
      return null;
    }
  }

  // Nothing is displayed inside <head>.
  function inHead(el) {
    return !!document.head && document.head.contains(el);
  }

  function mount() {
    var target = findTarget();
    if (target) target.appendChild(iframe);
    else if (script.parentNode && !inHead(script))
      script.parentNode.insertBefore(iframe, script.nextSibling);
    else document.body.appendChild(iframe);
  }

  // The place to mount may still be further down the page.
  var tooEarly = targetSel ? !findTarget() : inHead(script);
  if (tooEarly && document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", mount);
  else mount();

  // Auto-resize from the height messages of this widget's own iframe.
  window.addEventListener("message", function (e) {
    if (e.origin !== origin || e.source !== iframe.contentWindow) return;
    var d = e.data || {};
    if (d.type === "flightkiosk:height" && typeof d.height === "number" && isFinite(d.height)) {
      iframe.style.height = Math.min(2000, Math.max(200, d.height)) + "px";
    }
  });
})();
