/** Upper bound of a reported height, in px. Same limit as `public/embed.js`. */
export const MAX_EMBED_HEIGHT = 2000;

const clips = (style) => style.overflowY !== "visible";
const holdsAbsolute = (style) => style.position !== "static" || holdsFixed(style);
const holdsFixed = (style) => style.transform !== "none";

/**
 * Bottom edge of every element the visitor can see, open menus included.
 * An absolute menu escapes a scrolling ancestor unless that ancestor (or one
 * inside it) is positioned, so each kind of positioning carries its own clip.
 *
 * @param {Window} win
 * @returns {Map<Element, number>} element → bottom, in document px
 */
function visibleBottoms(win) {
  const bottoms = new Map();

  const walk = (el, clip) => {
    const style = win.getComputedStyle(el);
    if (style.display === "none" || Number(style.opacity) === 0) return;

    const rect = el.getBoundingClientRect();
    const ownClip =
      style.position === "fixed"
        ? clip.fixed
        : style.position === "absolute"
          ? clip.absolute
          : clip.flow;
    const bottom = Math.min(rect.bottom + win.scrollY, ownClip);

    // Ignore 1px trackers / screen-reader text and menus parked off to the side.
    const seen =
      style.visibility === "visible" &&
      rect.width > 1 &&
      rect.height > 1 &&
      rect.right > 0 &&
      rect.left < win.innerWidth;
    if (seen) bottoms.set(el, bottom);

    const inner = clips(style) ? bottom : ownClip;
    const childClip = {
      flow: inner,
      absolute: holdsAbsolute(style) ? inner : clip.absolute,
      fixed: holdsFixed(style) ? inner : clip.fixed,
    };
    for (const child of el.children) walk(child, childClip);
  };

  const none = { flow: Infinity, absolute: Infinity, fixed: Infinity };
  for (const child of win.document.body.children) walk(child, none);
  return bottoms;
}

/** Measurements without any movement before an element counts as at rest. */
const REST = 3;
const near = (a, b) => Math.abs(a - b) < 0.5;

/**
 * Tells apart elements sized from the frame (100vh, bottom: 0…) from ordinary
 * content. Moving once together with the frame proves nothing: the frame follows
 * animated content a few refreshes late, so both move at the same pace. Such an
 * element is only a suspect. It is held until it rests, then the frame is moved:
 * content stays put and is cleared, an element that follows again is bound.
 */
function createFrameBound() {
  // element → { bound, proven, rest }; absent for ordinary content.
  let states = new WeakMap();

  return {
    reset: () => (states = new WeakMap()),

    /** @returns {boolean} whether the element still has to come to rest */
    observe(el, movedBy, grownBy) {
      const state = states.get(el);
      const still = near(movedBy, 0);

      if (grownBy !== 0 && near(movedBy, grownBy)) {
        if (!state) states.set(el, { bound: false, proven: false, rest: 0 });
        else {
          if (state.rest >= REST) state.bound = state.proven = true;
          state.rest = 0;
        }
      } else if (state && grownBy === 0 && still) {
        state.rest++;
      } else if (state?.proven && !still) {
        // Bound so far, but it now moves by itself: check again once at rest.
        state.bound = false;
        state.rest = 0;
      } else if (state) {
        states.delete(el);
      }

      const now = states.get(el);
      return !!now && !now.bound && now.rest < REST;
    },

    /** Height the element may ask for, given the last one sent. */
    height(el, bottom, sent, frameHeight) {
      const state = states.get(el);
      if (!state) return bottom;
      if (state.bound) return 0;
      if (state.rest < REST) return Math.min(bottom, sent);
      // At rest: move the frame to find out. Asking for its current height would
      // not move it, so leave the element out instead.
      return Math.ceil(bottom) === frameHeight ? 0 : bottom;
    },
  };
}

/**
 * Reports the height of everything visible in the embed frame to the parent
 * page, each time it changes: the widget block, plus any menu it opens below
 * itself or appends to <body>.
 *
 * The parent resizes the frame to that height, so an element sized from the
 * frame (100vh, bottom: 0…) would make it grow forever. Such an element is
 * recognised by the way it follows the frame (see createFrameBound), then left
 * out; its children still count.
 *
 * @param {Element} root the widget block
 * @param {Window} [win]
 * @returns {() => void} stop reporting
 */
export function reportEmbedHeight(root, win = window) {
  const { document } = win;
  let sent;
  let pending = 0;
  let bottoms = new Map();
  const frameBound = createFrameBound();
  let frameWidth = win.innerWidth;
  let frameHeight = win.innerHeight;

  const measure = () => {
    const previous = bottoms;
    const grownBy = win.innerHeight - frameHeight;
    const sameWidth = win.innerWidth === frameWidth;
    frameWidth = win.innerWidth;
    frameHeight = win.innerHeight;

    bottoms = visibleBottoms(win);
    if (!sameWidth) frameBound.reset();

    let height = 0;
    let unsettled = false;
    for (const [el, bottom] of bottoms) {
      if (sameWidth && previous.has(el)) {
        if (frameBound.observe(el, bottom - previous.get(el), grownBy)) unsettled = true;
      }
      height = Math.max(height, frameBound.height(el, bottom, sent, frameHeight));
    }
    if (unsettled) schedule();

    height = Math.min(Math.ceil(height), MAX_EMBED_HEIGHT);
    if (height === sent) return;
    sent = height;
    win.parent?.postMessage({ type: "flightkiosk:height", height }, "*");
  };

  // One measurement per frame, however many changes the widget makes.
  const schedule = () => {
    if (pending) return;
    pending = win.requestAnimationFrame(() => {
      pending = 0;
      measure();
    });
  };

  measure();
  const resizes = new win.ResizeObserver(measure);
  resizes.observe(root);
  const mutations = new win.MutationObserver(schedule);
  mutations.observe(document.body, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  // Changes that leave the DOM untouched: animations, late styles and images,
  // menus opened by CSS alone (:focus-within, :checked).
  const events = [
    "transitionend",
    "animationend",
    "load",
    "click",
    "focusin",
    "focusout",
  ];
  for (const name of events) document.addEventListener(name, schedule, true);
  win.addEventListener("resize", schedule);

  return () => {
    if (pending) win.cancelAnimationFrame(pending);
    resizes.disconnect();
    mutations.disconnect();
    for (const name of events) document.removeEventListener(name, schedule, true);
    win.removeEventListener("resize", schedule);
  };
}
