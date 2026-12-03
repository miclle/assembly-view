import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { navigationCube } from "./navigation-cube.js";
const V = THREE.Vector3;

export function installViewer(root, model, options, signal) {
  const $ = (id) => root.getElementById(id);
  const host = $("canvas-holder");
  const amount = $("explosion");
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

  scene.add(model);
  model.updateMatrixWorld(true);

  const entries = new Map();
  const owner = new Map();
  // Authored part nodes may contain several meshes. Plain GLBs fall back to one part per mesh.
  let usesPartMetadata = false;
  model.traverse(node => {
    if (node.userData.part) usesPartMetadata = true;
    node.visible = node.userData.visible ?? node.visible;
  });
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    let part = mesh;
    if (usesPartMetadata) {
      while (part && !part.userData.part) part = part.parent;
      if (!part) return;
    }
    if (!entries.has(part)) {
      entries.set(part, { base: part.position.clone(), box: new THREE.Box3(),
        center: new V(), shift: new V(), meshes: [] });
    }
    mesh.geometry.computeBoundingBox();
    const entry = entries.get(part);
    entry.box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
    entry.meshes.push(mesh);
    owner.set(mesh, part);
  });
  for (const entry of entries.values()) entry.box.getCenter(entry.center);
  if (!entries.size) throw Error("模型中没有可显示的零件");
  let selected;
  const originals = new Map();
  const highlight = new THREE.MeshPhongMaterial({ color: 0x17a783, side: THREE.DoubleSide });
  signal.addEventListener("abort", () => {
    for (const [mesh, material] of originals) mesh.material = material;
    highlight.dispose();
    cancelAnimationFrame(frame);
  }, { once: true });
  let visible;
  let frame;
  function draw() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      renderer.render(scene, camera);
    });
  }

  function select(node) {
    for (const [mesh, material] of originals) mesh.material = material;
    originals.clear();
    selected = node;
    $("selection").hidden = !node;
    if (node) {
      for (const mesh of entries.get(node).meshes) {
        originals.set(mesh, mesh.material);
        mesh.material = highlight;
      }
      $("selection").textContent = node.userData.label || node.name;
    }
    draw();
  }

  function explode() {
    const ratio = Number(amount.value) / 100;
    for (const [node, entry] of entries)
      node.position.copy(entry.base).addScaledVector(entry.shift, ratio);
    $("amount").value = amount.value + "%";
    draw();
  }

  function planExplosion() {
    visible = [];
    model.traverseVisible((node) => {
      if (entries.has(node)) visible.push(node);
    });
    const bounds = new THREE.Box3();
    for (const node of visible) bounds.union(entries.get(node).box);
    const origin = bounds.getCenter(new V());
    const span = bounds.getSize(new V()).length();
    const clusters = [];
    for (const node of visible) {
      const item = entries.get(node);
      const delta = item.shift.copy(item.center).sub(origin);
      delta.multiplyScalar(
        0.68 + (0.11 * span) / Math.max(delta.length(), 0.025 * span, 1e-9),
      );
      // Give stacked and concentric parts separate space along their narrowest axis.
      const near = clusters.find(
        (group) => group[0].center.distanceTo(item.center) < span * 0.007,
      );
      if (near) near.push(item);
      else clusters.push([item]);
    }
    for (const group of clusters.filter((items) => items.length > 1)) {
      const sum = group.reduce(
        (size, item) => size.add(item.box.getSize(new V())),
        new V(),
      );
      const axis = ["x", "y", "z"].sort((a, b) => sum[a] - sum[b])[0];
      const gap = span * 0.009;
      let start =
        group.reduce((s, item) => s + item.center[axis] + item.shift[axis], 0) /
          group.length -
        (sum[axis] + gap * (group.length - 1)) / 2;
      for (const item of group) {
        const width = item.box.max[axis] - item.box.min[axis];
        item.shift[axis] = start + width / 2 - item.center[axis];
        start += width + gap;
      }
    }
    // Convert world-space translations to parent-local vectors.
    for (const node of visible) {
      const inv = node.parent.matrixWorld.clone().invert();
      entries
        .get(node)
        .shift.applyMatrix3(new THREE.Matrix3().setFromMatrix4(inv));
    }
    amount.disabled = visible.length < 2;
    if (amount.disabled) amount.value = 0;
    if (selected && !visible.includes(selected)) select(null);
    explode();
  }

  function fit(direction, padding = 1.24) {
    if (!visible.length) return;
    const bounds = new THREE.Box3();
    model.updateMatrixWorld(true);
    const visibleMeshes = visible.flatMap(node => entries.get(node).meshes);
    for (const mesh of visibleMeshes)
      bounds.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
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
      projected.union(node.geometry.boundingBox.clone().applyMatrix4(toView));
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

  function treeRow(node) {
    const label = document.createElement("label");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = node.visible;
    label.append(check, node.userData.label || node.name);
    check.addEventListener("change", () => {
      node.visible = check.checked;
      planExplosion();
    });
    if (entries.has(node)) return label;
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
  function showTree(root) {
    tree.replaceChildren(...root.children.map(treeRow));
  }
  showTree(model);
  $("tree-toggle").onclick = () => {
    tree.hidden = !tree.hidden;
    $("tree-toggle").setAttribute("aria-expanded", String(!tree.hidden));
  };
  const homeDirection = new V(...options.home).normalize();
  const worldUp = new V(0, 1, 0);
  // OrbitControls captures its up axis at construction. Rebind when rolling
  // the camera so subsequent drag, pan and zoom keep the new screen frame.
  function setUp(up) {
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
  function canonical(direction) {
    setUp(worldUp);
    if (Math.abs(direction.y) === 1)
      return new V(0, direction.y, 0.000001).normalize();
    return direction;
  }
  function snap(direction) {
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
  function cubeCommand(key) {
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
  const cube = navigationCube($("nav-cube"), snap, cubeCommand, options.front, options.right);
  function cameraChanged() {
    cube.update(camera.quaternion);
    draw();
  }
  controls.addEventListener("change", cameraChanged);
  $("fit").onclick = () => fit();
  amount.addEventListener("input", explode);
  let start;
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
    const meshes = visible.flatMap(node => entries.get(node).meshes);
    select(owner.get(ray.intersectObjects(meshes, false)[0]?.object));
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
