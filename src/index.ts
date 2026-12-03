import styles from "./viewer.css";
import panel from "./panel.html";
import { loadModel } from "./load-model.js";
import { installViewer } from "./viewer.js";

import { BufferGeometry, Material, Texture } from "three";
import type { AssemblyModel } from "./load-model.js";
import type { ViewOptions } from "./viewer.js";

export type { AssemblyJsonGroup, AssemblyJsonPart } from "./assembly-json.js";

export interface AssemblyViewEventMap extends Omit<HTMLElementEventMap, "error"> {
  error: CustomEvent<Error>;
}

type Listen<Options> = <K extends keyof AssemblyViewEventMap>(
  type: K, listener: (this: AssemblyView, event: AssemblyViewEventMap[K]) => void,
  options?: boolean | Options
) => void;

declare global {
  interface HTMLElementTagNameMap {
    "assembly-view": AssemblyView;
  }
}

function disposeModel(model: AssemblyModel): void {
  const resources = new Set<BufferGeometry | Material | Texture>();
  model.root.traverse(node => {
    if ("geometry" in node && node.geometry instanceof BufferGeometry) resources.add(node.geometry);
    if (!("material" in node)) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!(material instanceof Material)) continue;
      resources.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof Texture) resources.add(value);
      }
    }
  });
  const bitmaps = new Set<ImageBitmap>();
  for (const resource of resources) {
    if (resource instanceof Texture && typeof ImageBitmap !== "undefined" && resource.image instanceof ImageBitmap) {
      bitmaps.add(resource.image);
    }
    resource.dispose();
  }
  for (const bitmap of bitmaps) bitmap.close();
}

function readOptions(element: Element): ViewOptions {
  const home = (element.getAttribute("home") ?? "1 1.15 -1.4").trim().split(/[\s,]+/).map(Number);
  if (home.length !== 3 || !home.every(Number.isFinite) || !home.some(Boolean))
    throw Error("home 需要三个有限数值，且至少一个非零");
  function axis(name: string, positive: string, negative: string, fallback: string): 1 | -1 {
    const value = element.getAttribute(name) ?? fallback;
    if (value === positive) return 1;
    if (value === negative) return -1;
    throw Error(`${name} 需要 ${positive} 或 ${negative}`);
  }
  return { home: [home[0], home[1], home[2]], front: axis("front", "+z", "-z", "-z"), right: axis("right", "+x", "-x", "+x") };
}

export class AssemblyView extends HTMLElement {
  static observedAttributes = ["src", "home", "front", "right"];
  declare addEventListener: Listen<AddEventListenerOptions> & HTMLElement["addEventListener"];
  declare removeEventListener: Listen<EventListenerOptions> & HTMLElement["removeEventListener"];

  #session?: AbortController;
  readonly #root: ShadowRoot;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: "open" });
  }
  connectedCallback() { this.#open(); }
  disconnectedCallback() { this.#close(); }
  attributeChangedCallback(_name: string, previous: string | null, next: string | null) {
    if (this.#session && this.isConnected && previous !== next) this.#open();
  }
  #close() {
    this.#session?.abort();
    this.#session = undefined;
    this.#root.replaceChildren();
  }
  async #open() {
    this.#close();
    const root = this.#root;
    root.innerHTML = `<style>${styles}</style>${panel}`;
    const session = this.#session = new AbortController();
    const { signal } = session;
    let model: AssemblyModel | undefined;
    try {
      const src = this.getAttribute("src");
      if (!src) throw Error("请设置模型地址 src");
      const options = readOptions(this);
      const loaded = await loadModel(src, signal);
      model = loaded;
      if (signal.aborted) { disposeModel(model); return; }
      installViewer(root, model, options, signal);
      signal.addEventListener("abort", () => disposeModel(loaded), { once: true });
      this.dispatchEvent(new Event("load"));
    } catch (cause) {
      if (signal.aborted) return;
      const error = cause instanceof Error ? cause : new Error(String(cause));
      session.abort();
      if (model) disposeModel(model);
      root.getElementById("loading")!.textContent = `三维视图加载失败（${error.message}）`;
      this.dispatchEvent(new CustomEvent("error", { detail: error }));
    }
  }
}

if (!customElements.get("assembly-view"))
  customElements.define("assembly-view", AssemblyView);
