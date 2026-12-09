import { Box3, Plane, Vector3 } from "three";

export function setupSectionView(root: ShadowRoot, right: 1 | -1, changed: () => void) {
  const toggle = root.querySelector<HTMLButtonElement>("#section-toggle")!;
  const controls = root.getElementById("section-controls")!;
  const horizontal = root.querySelector<HTMLInputElement>("#section-horizontal")!;
  const vertical = root.querySelector<HTMLInputElement>("#section-vertical")!;
  const planes: Plane[] = [];
  const bounds = new Box3();
  const topPlane = new Plane(new Vector3(0, -1, 0));
  const leftPlane = new Plane(new Vector3(right, 0, 0));
  let enabled = false;

  function update() {
    planes.length = 0;
    const left = right === 1 ? bounds.min.x : -bounds.max.x;
    const width = bounds.max.x - bounds.min.x;
    const height = bounds.max.y - bounds.min.y;
    const axes = [
      { input: horizontal, plane: leftPlane, start: -left, span: width },
      { input: vertical, plane: topPlane, start: bounds.max.y, span: height },
    ];
    for (const { input, plane, start, span } of axes) {
      const fraction = input.valueAsNumber / 100;
      input.disabled = bounds.isEmpty() || span <= 0;
      root.getElementById(`${input.id}-value`)!.textContent = `${input.value}%`;
      input.setAttribute("aria-valuetext", `已切除 ${input.value}%`);
      // Leave the full model untouched at 0%; move beyond the last face at 100%.
      plane.constant = start - span * fraction - (fraction === 1 ? span * 1e-6 : 0);
      if (enabled && fraction > 0 && !input.disabled) planes.push(plane);
    }
    toggle.disabled = bounds.isEmpty();
    toggle.setAttribute("aria-pressed", String(enabled));
    controls.hidden = !enabled;
  }

  toggle.addEventListener("click", () => {
    enabled = !enabled;
    update();
    changed();
  });
  for (const input of [horizontal, vertical]) {
    input.addEventListener("input", () => {
      update();
      changed();
    });
  }
  return {
    planes,
    contains(point: Vector3) { return planes.every(plane => plane.distanceToPoint(point) >= 0); },
    updateBounds(box: Box3) {
      bounds.copy(box);
      update();
    },
  };
}
