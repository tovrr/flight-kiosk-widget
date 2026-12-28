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

/**
 * Reports the height of everything visible in the embed frame to the parent
 * page, each time it changes: the widget block, plus any menu it opens below
 * itself or appends to <body>.
 *
 * The parent resizes the frame to that height, so an element sized from the
 * frame (100vh, bottom: 0…) would make it grow forever. Such an element is
 * recognised when it moves by exactly as much as the frame, then left out; its
 * children still count.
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
  let frameBound = new WeakSet();
  let frameWidth = win.innerWidth;
  let frameHeight = win.innerHeight;

  const measure = () => {
    const previous = bottoms;
    const grownBy = win.innerHeight - frameHeight;
    const sameWidth = win.innerWidth === frameWidth;
    frameWidth = win.innerWidth;
    frameHeight = win.innerHeight;

    bottoms = visibleBottoms(win);
    if (!sameWidth) frameBound = new WeakSet();

    let height = 0;
    for (const [el, bottom] of bottoms) {
      if (sameWidth && Math.abs(grownBy) > 2 && previous.has(el)) {
        const movedBy = bottom - previous.get(el);
        if (Math.abs(movedBy - grownBy) < 1) frameBound.add(el);
      }
      if (!frameBound.has(el)) height = Math.max(height, bottom);
    }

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
