import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

/** public/embed.js, run as a host page runs it, on a minimal fake document. */

const code = readFileSync(new URL("../public/embed.js", import.meta.url), "utf8");
const APP = "https://kiosk.test";

class Node {
  constructor(name, attributes = {}) {
    Object.assign(this, { name, attributes, children: [], parentNode: null, style: {} });
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  get nextSibling() {
    const siblings = this.parentNode.children;
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  appendChild(node) {
    return this.insertBefore(node, null);
  }
  insertBefore(node, next) {
    const at = next ? this.children.indexOf(next) : this.children.length;
    this.children.splice(at, 0, node);
    node.parentNode = this;
    if (node.name === "iframe") node.contentWindow = {};
    return node;
  }
  contains(node) {
    return node === this || this.children.some((child) => child.contains(node));
  }
}

let head;
let body;
let document;
let listeners;

beforeEach(() => {
  head = new Node("head");
  body = new Node("body");
  listeners = { message: [], DOMContentLoaded: [] };
  const addEventListener = (name, fn) => listeners[name].push(fn);
  const find = (node, id) =>
    node.attributes.id === id
      ? node
      : node.children.reduce((found, child) => found ?? find(child, id), null);
  document = {
    head,
    body,
    readyState: "loading",
    addEventListener,
    createElement: (name) => new Node(name),
    querySelector: (selector) => {
      if (!/^#\w+$/.test(selector)) throw new SyntaxError(`invalid selector ${selector}`);
      return find(head, selector.slice(1)) ?? find(body, selector.slice(1));
    },
  };
});

/** Adds the script tag to `parent` and runs it, as the HTML parser does. */
function load(parent, attributes) {
  const script = parent.appendChild(new Node("script", attributes));
  script.src = `${APP}/embed.js`;
  document.currentScript = script;
  runInNewContext(code, {
    URL,
    document,
    window: { addEventListener: (name, fn) => listeners[name].push(fn) },
  });
}

function finishParsing() {
  document.readyState = "interactive";
  listeners.DOMContentLoaded.forEach((listener) => listener());
}

const names = (node) => node.children.map((child) => child.name);
const frames = () => body.children.filter((node) => node.name === "iframe");
const send = (frame, height, origin = APP) =>
  listeners.message.forEach((listener) =>
    listener({ origin, source: frame.contentWindow, data: { type: "flightkiosk:height", height } })
  );

describe("embed.js height messages", () => {
  it("resizes only the frame that sent the message", () => {
    load(body, { "data-ref": "a" });
    load(body, { "data-ref": "b" });
    const [a, b] = frames();
    send(a, 300);
    send(b, 700);
    expect([a.style.height, b.style.height]).toEqual(["300px", "700px"]);
  });

  it("keeps the height finite, between 200 and 2000 px", () => {
    load(body);
    const [frame] = frames();
    send(frame, 448);
    for (const height of [Infinity, -Infinity, NaN, "900"]) send(frame, height);
    send(frame, 900, "https://other.test");
    expect(frame.style.height).toBe("448px");
    send(frame, 99999);
    expect(frame.style.height).toBe("2000px");
    send(frame, 5);
    expect(frame.style.height).toBe("200px");
  });
});

describe("embed.js mount point", () => {
  it("waits for a data-target that is not parsed yet", () => {
    load(head, { "data-target": "#flights" });
    const target = body.appendChild(new Node("div", { id: "flights" }));
    finishParsing();
    expect(names(head)).toEqual(["script"]);
    expect(names(target)).toEqual(["iframe"]);
  });

  it("falls back to the end of the body, never to <head>", () => {
    head.appendChild(new Node("style", { id: "css" }));
    load(head);
    load(head, { "data-target": "#missing" });
    load(head, { "data-target": "#css" });
    body.appendChild(new Node("p"));
    finishParsing();
    expect(names(head)).toEqual(["style", "script", "script", "script"]);
    expect(names(body)).toEqual(["p", "iframe", "iframe", "iframe"]);
  });

  it("ignores an invalid data-target and mounts after the script", () => {
    load(body, { "data-target": "##!" });
    body.appendChild(new Node("p"));
    finishParsing();
    expect(names(body)).toEqual(["script", "iframe", "p"]);
  });
});
