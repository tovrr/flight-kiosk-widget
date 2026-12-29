import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EmbedWidget from "@/components/EmbedWidget";

/**
 * /embed tells the host page how tall its frame must be. The tests run the real
 * effect of EmbedWidget against a minimal fake page: no browser, no network.
 */

const react = vi.hoisted(() => ({ effects: [], root: null }));
vi.mock("react", async (load) => ({
  ...(await load()),
  useEffect: (run) => react.effects.push(run),
  useRef: () => ({ current: react.root }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/TravelWidget", () => ({ default: () => null }));

const FRAME_WIDTH = 375;
let win;
let messages;
let observers;
let frames;
let stop;

/** Fake element; `top` and `height` may be functions of the frame height. */
function box({ top = 0, height = 0, left = 0, width = 300, ...style }, children = []) {
  const px = (value) => (typeof value === "function" ? value(win.innerHeight) : value);
  return {
    children,
    style: {
      display: "block",
      opacity: "1",
      overflowY: "visible",
      position: "static",
      transform: "none",
      visibility: "visible",
      ...style,
    },
    getBoundingClientRect: () => ({
      top: px(top),
      bottom: px(top) + px(height),
      height: px(height),
      left,
      right: left + width,
      width,
    }),
  };
}

function fakeObserver(kind) {
  return class {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {
      observers[kind].add(this);
    }
    disconnect() {
      observers[kind].delete(this);
    }
  };
}

const notify = (kind) => observers[kind].forEach((observer) => observer.callback([]));

/** Runs the pending frames; the host page then resizes the iframe, and so on. */
function settle() {
  for (let round = 0; round < 50; round++) {
    const height = Math.max(200, messages.at(-1));
    const resized = height !== win.innerHeight;
    win.innerHeight = height;
    if (resized) win.listeners.resize?.forEach((listener) => listener());
    const due = frames.splice(0);
    if (!resized && due.length === 0) return;
    due.forEach((frame) => frame());
  }
  throw new Error(`the frame never settles: ${messages.slice(-5)}`);
}

/** The widget changes its DOM: `change` is applied, then observers are told. */
function mutate(change) {
  change();
  notify("mutation");
  settle();
}

function mount(root) {
  react.root = root;
  win.document.body.children = [root];
  renderToStaticMarkup(<EmbedWidget />);
  stop = react.effects.splice(0).at(-1)();
  notify("resize"); // a ResizeObserver always fires once when it starts
  settle();
}

beforeEach(() => {
  messages = [];
  frames = [];
  observers = { resize: new Set(), mutation: new Set() };
  const listen = (listeners) => ({
    addEventListener: (name, fn) => (listeners[name] ??= new Set()).add(fn),
    removeEventListener: (name, fn) => listeners[name]?.delete(fn),
  });
  const listeners = {};
  win = {
    innerHeight: 260,
    innerWidth: FRAME_WIDTH,
    scrollY: 0,
    listeners,
    ...listen(listeners),
    document: {
      ...listen({}),
      body: { style: {}, children: [] },
      documentElement: { style: {} },
    },
    getComputedStyle: (el) => el.style,
    parent: { postMessage: ({ height }) => messages.push(height) },
    requestAnimationFrame: (fn) => frames.push(fn),
    cancelAnimationFrame: () => frames.splice(0),
    ResizeObserver: fakeObserver("resize"),
    MutationObserver: fakeObserver("mutation"),
  };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  vi.stubGlobal("ResizeObserver", win.ResizeObserver);
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.unstubAllGlobals();
});

describe("/embed height", () => {
  it("covers a menu opened inside the block, then shrinks back when it closes", () => {
    const root = box({ height: 236 });
    mount(root);
    mutate(() => root.children.push(box({ position: "absolute", top: 68, height: 380 })));
    mutate(() => root.children.pop());
    expect(messages).toEqual([236, 448, 236]);
  });

  it("covers a menu appended to <body>", () => {
    mount(box({ height: 236 }));
    const { children } = win.document.body;
    mutate(() => children.push(box({ position: "absolute", top: 70, height: 380 })));
    mutate(() => children.pop());
    expect(messages).toEqual([236, 450, 236]);
  });

  it("sends nothing when the height did not change", () => {
    mount(box({ height: 236 }));
    notify("resize");
    mutate(() => {});
    expect(messages).toEqual([236]);
  });

  it("does not grow forever with a menu sized from the frame itself", () => {
    const root = box({ height: 236 });
    mount(root);
    const days = box({ top: 60, height: 380 });
    mutate(() =>
      root.children.push(box({ position: "absolute", top: 60, height: (frame) => frame }, [days]))
    );
    for (let i = 0; i < 5; i++) mutate(() => {});
    expect(messages.at(-1)).toBe(440);
    expect(Math.max(...messages)).toBeLessThan(600);
  });

  it("counts only what the visitor can see", () => {
    const root = box({ height: 236 });
    mount(root);
    const far = { position: "absolute", top: 0, height: 1500 };
    const escaping = box({ position: "absolute", top: 60, height: 440 });
    mutate(() =>
      root.children.push(
        box({ ...far, display: "none" }),
        box({ ...far, opacity: "0" }),
        box({ ...far, visibility: "hidden" }),
        box({ ...far, left: -9999 }),
        // Scrolling list: its frame counts, not the rows below the fold.
        box({ position: "absolute", top: 60, height: 300, overflowY: "auto" }, [
          box({ top: 60, height: 1500 }),
        ]),
        // A menu escapes an ancestor that clips but is not positioned.
        box({ height: 100, overflowY: "hidden" }, [escaping])
      )
    );
    expect(messages).toEqual([236, 500]);
  });

  it("never asks for more than 2000 px, even from an older embed.js", () => {
    mount(box({ height: 5000 }));
    expect(messages).toEqual([2000]);
  });
});

describe("/embed height while content is moving", () => {
  /**
   * One screen refresh at a time. The host applies each height `lag` refreshes
   * after it was sent, as a real page does. Returns the frame heights seen.
   */
  function play(lag, ticks, change = () => {}) {
    const seen = [];
    const asked = Array(lag).fill(messages.at(-1));
    for (let tick = 0; tick < ticks; tick++) {
      change(tick);
      asked.push(messages.at(-1));
      const height = Math.max(200, asked.shift());
      if (height !== win.innerHeight) {
        win.innerHeight = height;
        win.listeners.resize?.forEach((listener) => listener());
      }
      frames.splice(0).forEach((frame) => frame());
      notify("resize");
      seen.push(win.innerHeight);
    }
    return seen;
  }

  const linear = (t) => t;
  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2);
  const STEPS = 18;

  for (const [name, ease] of Object.entries({ linear, easeInOut })) {
    for (const lag of [1, 2]) {
      it(`follows a block that grows then shrinks (${name}, ${lag} late)`, () => {
        let height = 236;
        mount(box({ height: () => height }));
        const go = (from, to) =>
          play(lag, 60, (tick) => (height = from + (to - from) * ease(Math.min(1, (tick + 1) / STEPS))));

        const growing = go(236, 536);
        expect(growing.at(-1)).toBe(536);
        expect(growing).toEqual([...growing].sort((a, b) => a - b)); // no flicker

        const shrinking = go(536, 236);
        expect(shrinking.at(-1)).toBe(236);
        expect(shrinking).toEqual([...shrinking].sort((a, b) => b - a));
      });
    }
  }

  for (const lag of [1, 2]) {
    // 100vh alone, with a border, and pushed down by a header.
    for (const extra of [0, 1, 60]) {
      it(`leaves out a real 100vh element (+${extra}px, ${lag} late)`, () => {
        const root = box({ height: 236 });
        const overlay = box({ position: "absolute", height: (frame) => frame + extra });
        mount(root);
        const menu = box({ position: "absolute", top: 68, height: 380 });
        play(lag, 60, (tick) => {
          if (tick === 0) {
            root.children.push(menu, overlay);
            notify("mutation");
          }
        });
        expect(win.innerHeight).toBe(448);
        play(lag, 60, (tick) => {
          if (tick === 0) {
            root.children.shift();
            notify("mutation");
          }
        });
        expect(win.innerHeight).toBe(236);
        expect(Math.max(...messages)).toBeLessThanOrEqual(448 + 2 * extra);
        expect(frames).toEqual([]); // and stops measuring
      });
    }
  }
});
