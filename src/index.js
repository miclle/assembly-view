import styles from "./viewer.css";
import panel from "./panel.html";
import { loadModel } from "./load-model.js";
import { installViewer } from "./viewer.js";

function disposeModel(model) {
  const resources = new Set();
  model.traverse(node => {
    if (node.geometry) resources.add(node.geometry);
    for (const material of [].concat(node.material || [])) {
      resources.add(material);
      for (const value of Object.values(material)) {
        if (value?.isTexture) resources.add(value);
      }
    }
  });
  const bitmaps = new Set();
  for (const resource of resources) {
    if (resource.isTexture && resource.image?.close) bitmaps.add(resource.image);
    resource.dispose();
  }
  for (const bitmap of bitmaps) bitmap.close();
}

function readOptions(element) {
  const home = (element.getAttribute("home") ?? "1 1.15 -1.4").trim().split(/[\s,]+/).map(Number);
  if (home.length !== 3 || !home.every(Number.isFinite) || !home.some(Boolean))
    throw Error("home 需要三个有限数值，且至少一个非零");
  function axis(name, positive, negative, fallback) {
    const value = element.getAttribute(name) ?? fallback;
    if (value === positive) return 1;
    if (value === negative) return -1;
    throw Error(`${name} 需要 ${positive} 或 ${negative}`);
  }
  return { home, front: axis("front", "+z", "-z", "-z"), right: axis("right", "+x", "-x", "+x") };
}

export class AssemblyView extends HTMLElement {
  static observedAttributes = ["src", "home", "front", "right"];
  #session;

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }
  connectedCallback() { this.#open(); }
  disconnectedCallback() { this.#close(); }
  attributeChangedCallback(name, previous, next) {
    if (this.#session && this.isConnected && previous !== next) this.#open();
  }
  #close() {
    this.#session?.abort();
    this.#session = undefined;
    this.shadowRoot.replaceChildren();
  }
  async #open() {
    this.#close();
    const root = this.shadowRoot;
    root.innerHTML = `<style>${styles}</style>${panel}`;
    const session = this.#session = new AbortController();
    const { signal } = session;
    let model;
    try {
      const src = this.getAttribute("src");
      if (!src) throw Error("请设置模型地址 src");
      const options = readOptions(this);
      model = await loadModel(src, signal);
      if (signal.aborted) { disposeModel(model); return; }
      installViewer(root, model, options, signal);
      signal.addEventListener("abort", () => disposeModel(model), { once: true });
      this.dispatchEvent(new Event("load"));
    } catch (error) {
      if (signal.aborted) return;
      session.abort();
      if (model) disposeModel(model);
      root.getElementById("loading").textContent = `三维视图加载失败（${error.message}）`;
      this.dispatchEvent(new CustomEvent("error", { detail: error }));
    }
  }
}

if (!customElements.get("assembly-view"))
  customElements.define("assembly-view", AssemblyView);
