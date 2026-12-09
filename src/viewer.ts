import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { navigationCube } from "./navigation-cube.js";
import { planExplosion as planShifts } from "./explode.js";
import { setupSectionView } from "./section-view.js";
import { sectionReference } from "./section-reference.js";
import { cadFaceMaterial, type AssemblyModel, type AssemblyPart } from "./load-model.js";
import type { CubeCommand } from "./navigation-cube.js";

export interface ViewOptions {
  home: [number, number, number];
  front: 1 | -1;
  right: 1 | -1;
}

const V = THREE.Vector3;

export function installViewer(root: ShadowRoot, model: AssemblyModel, options: ViewOptions, signal: AbortSignal): void {
  const $ = (id: string) => root.getElementById(id)!;
  const host = $("canvas-holder");
  const amount = root.querySelector<HTMLInputElement>("#explosion")!;
  const tree = $("part-tree");
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  signal.addEventListener("abort", () => {
    renderer.dispose();
    renderer.forceContextLoss();
  }, { once: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.setAttribute(
    "aria-label",
    "三维 CAD 模型，拖动旋转、滚轮缩放、右键平移",
  );
  host.append(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.0001, 100);
  function orbitControls() {
    const orbit = new OrbitControls(camera, canvas);
    orbit.minZoom = 0.02;
    orbit.maxZoom = 200;
    return orbit;
  }
  let controls = orbitControls();
  signal.addEventListener("abort", () => controls.dispose(), { once: true });
  // Camera-relative lighting keeps the same faces readable as the CAD headlight.
  scene.add(new THREE.AmbientLight(0xffffff, 1.32), camera);
  const headlight = new THREE.DirectionalLight(0xffffff, 1.60);
  headlight.position.set(-0.28, 0.19, 1);
  camera.add(headlight, headlight.target);

  const { root: assembly, parts, owners } = model;
  scene.add(assembly);
  if (!parts.size) throw Error("模型中没有可显示的零件");
  let selected: AssemblyPart | undefined;
  const originals = new Map<THREE.Mesh, THREE.Mesh["material"]>();
  const highlightColor = 0x17a783;
  const highlight = model.format === "json"
    ? cadFaceMaterial(highlightColor)
    : new THREE.MeshPhongMaterial({ color: highlightColor, side: THREE.DoubleSide });
  signal.addEventListener("abort", () => {
    for (const [mesh, material] of originals) mesh.material = material;
    highlight.dispose();
    if (frame !== undefined) cancelAnimationFrame(frame);
  }, { once: true });
  let visible: AssemblyPart[] = [];
  let frame: number | undefined;
  function draw() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      renderer.render(scene, camera);
      drawSectionReference(scene, camera);
    });
  }

  const section = setupSectionView(root, options.right, draw);
  renderer.clippingPlanes = section.planes;
  const drawSectionReference = sectionReference(renderer, section.planes, signal);

  function select(part?: AssemblyPart) {
    for (const [mesh, material] of originals) mesh.material = material;
    originals.clear();
    selected = part;
    $("selection").hidden = !part;
    if (part) {
      for (const mesh of part.meshes) {
        originals.set(mesh, mesh.material);
        mesh.material = highlight;
      }
      $("selection").textContent = part.node.userData.label || part.node.name;
    }
    draw();
  }

  function explode() {
    const ratio = Number(amount.value) / 100;
    for (const part of parts.values())
      part.node.position.copy(part.base).addScaledVector(part.shift, ratio);
    assembly.updateMatrixWorld(true);
    const bounds = new THREE.Box3();
    for (const part of parts.values()) {
      for (const mesh of part.meshes)
        bounds.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
    }
    section.updateBounds(bounds);
    $("amount").textContent = amount.value + "%";
    draw();
  }

  // Zoom out (never in) while exploding so separated parts stay inside the viewport.
  function keepInView(padding = 1.08) {
    if (!visible.length) return;
    assembly.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const projected = new THREE.Box3();
    for (const mesh of visible.flatMap(part => part.meshes)) {
      const toView = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
      projected.union(mesh.geometry.boundingBox!.clone().applyMatrix4(toView));
    }
    const reach = (limit: number, a: number, b: number) =>
      limit / Math.max(Math.abs(a), Math.abs(b), 1e-9);
    const zoom = Math.min(
      reach(camera.right, projected.min.x, projected.max.x),
      reach(camera.top, projected.min.y, projected.max.y),
    ) / padding;
    if (camera.zoom <= zoom) return;
    camera.zoom = Math.max(zoom, controls.minZoom);
    camera.updateProjectionMatrix();
    controls.update();
    draw();
  }

  function planExplosion() {
    visible = [];
    assembly.traverseVisible(node => {
      const part = parts.get(node);
      if (part) visible.push(part);
    });
    planShifts(visible);
    // Convert world-space translations to parent-local vectors.
    for (const part of visible) {
      const parent = part.node.parent;
      if (!parent) continue;
      const inv = parent.matrixWorld.clone().invert();
      part.shift.applyMatrix3(new THREE.Matrix3().setFromMatrix4(inv));
    }
    amount.disabled = visible.length < 2;
    if (amount.disabled) amount.value = "0";
    if (selected && !visible.includes(selected)) select();
    explode();
  }

  function fit(direction?: THREE.Vector3, padding = 1.24) {
    if (!visible.length) return;
    const bounds = new THREE.Box3();
    assembly.updateMatrixWorld(true);
    const visibleMeshes = visible.flatMap(part => part.meshes);
    for (const mesh of visibleMeshes)
      bounds.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
    const center = bounds.getCenter(new V());
    const distance = Math.max(bounds.getSize(new V()).length(), 0.001);
    const axis =
      direction ?? camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(axis, distance * 2);
    // Limit depth range to assembly scale so coplanar edge overlays stay continuous.
    camera.near = distance * 0.001;
    camera.far = distance * 12;
    camera.lookAt(center);
    camera.updateMatrixWorld();
    // Fit using projected part bounds, including the current exploded positions.
    const projected = new THREE.Box3();
    for (const node of visibleMeshes) {
      const toView = new THREE.Matrix4().multiplyMatrices(
        camera.matrixWorldInverse,
        node.matrixWorld,
      );
      projected.union(node.geometry.boundingBox!.clone().applyMatrix4(toView));
    }
    const aspect = Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight);
    const half =
      padding *
      Math.max(
        Math.abs(projected.max.x) / aspect,
        Math.abs(projected.min.x) / aspect,
        Math.abs(projected.max.y),
        Math.abs(projected.min.y),
        0.0001,
      );
    camera.top = half;
    camera.bottom = -half;
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.update();
    draw();
  }

  function treeRow(node: THREE.Object3D): HTMLElement {
    const label = document.createElement("label");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = node.visible;
    label.append(check, node.userData.label || node.name);
    check.addEventListener("change", () => {
      node.visible = check.checked;
      planExplosion();
    });
    if (parts.has(node)) return label;
    const branch = document.createElement("details");
    const summary = document.createElement("summary");
    summary.append(label);
    branch.append(summary);
    // Materialize a large bay only when opened, retaining the individual eye states.
    branch.addEventListener("toggle", () => {
      if (branch.open && branch.childElementCount === 1)
        branch.append(...node.children.map(treeRow));
    });
    return branch;
  }
  tree.replaceChildren(...assembly.children.map(treeRow));
  $("tree-toggle").onclick = () => {
    tree.hidden = !tree.hidden;
    $("tree-toggle").setAttribute("aria-expanded", String(!tree.hidden));
  };
  const homeDirection = new V(...options.home).normalize();
  const worldUp = new V(0, 1, 0);
  // OrbitControls captures its up axis at construction. Rebind when rolling
  // the camera so subsequent drag, pan and zoom keep the new screen frame.
  function setUp(up: THREE.Vector3) {
    if (camera.up.distanceToSquared(up) < 1e-12) return;
    const target = controls.target.clone();
    const position = camera.position.clone();
    controls.dispose();
    camera.up.copy(up);
    controls = orbitControls();
    controls.target.copy(target);
    camera.position.copy(position);
    controls.addEventListener("change", cameraChanged);
  }
  function canonical(direction: THREE.Vector3) {
    setUp(worldUp);
    if (Math.abs(direction.y) === 1)
      return new V(0, direction.y, 0.000001).normalize();
    return direction;
  }
  function snap(direction: THREE.Vector3) {
    const radius = camera.position.distanceTo(controls.target);
    const axis = canonical(direction);
    camera.position.copy(controls.target).addScaledVector(axis, radius);
    controls.update();
    cameraChanged();
  }
  function homeView() {
    fit(canonical(homeDirection));
    cameraChanged();
  }
  function cubeCommand(key: CubeCommand) {
    if (key === "home") return homeView();
    const offset = camera.position.clone().sub(controls.target);
    const up = new V(0, 1, 0).applyQuaternion(camera.quaternion);
    const right = new V(1, 0, 0).applyQuaternion(camera.quaternion);
    const axis = key === "cw" || key === "ccw" ? offset.clone().normalize()
      : key === "left" || key === "right" ? up : right;
    const angle = Math.PI / 4 * (["left", "up", "ccw"].includes(key) ? -1 : 1);
    const rotation = new THREE.Quaternion().setFromAxisAngle(axis, angle);
    setUp(up.applyQuaternion(rotation));
    camera.position.copy(controls.target).add(offset.applyQuaternion(rotation));
    controls.update();
    cameraChanged();
  }
  const cube = navigationCube(root.querySelector<SVGSVGElement>("#nav-cube")!, snap, cubeCommand, options.front, options.right);
  function cameraChanged() {
    cube.update(camera.quaternion);
    draw();
  }
  controls.addEventListener("change", cameraChanged);
  $("fit").onclick = () => fit();
  amount.addEventListener("input", () => {
    explode();
    keepInView();
  });
  let start: [number, number] | undefined;
  canvas.addEventListener("pointerdown", (event) => {
    start = [event.clientX, event.clientY];
  });
  canvas.addEventListener("pointerup", (event) => {
    if (
      event.button !== 0 ||
      !start ||
      Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 4
    )
      return;
    const rect = canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.params.Line.threshold = 0.001;
    ray.setFromCamera(
      new THREE.Vector2(
        (2 * (event.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (event.clientY - rect.top)) / rect.height,
      ),
      camera,
    );
    scene.updateMatrixWorld(true);
    const meshes = visible.flatMap(part => part.meshes);
    const hit = ray.intersectObjects(meshes, false).find(hit => section.contains(hit.point));
    select(hit && owners.get(hit.object));
  });
  planExplosion();
  renderer.setSize(host.clientWidth, host.clientHeight, false);
  homeView();
  const observer = new ResizeObserver(() => {
    if (!host.clientWidth || !host.clientHeight) return;
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    camera.right = (camera.top * host.clientWidth) / host.clientHeight;
    camera.left = -camera.right;
    camera.updateProjectionMatrix();
    draw();
  });
  observer.observe(host);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  $("loading").hidden = true;
}
