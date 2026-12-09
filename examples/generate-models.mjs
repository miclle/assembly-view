// Generates the sample models used by examples/index.html.
// Run with `npm run example:models`; the output is committed so the example works out of the box.
import { mkdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const out = new URL("./models/", import.meta.url);
mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------------------
// Geometry helpers. Each shape is { xyz, normals, indices, edges }, where edges
// are polylines of consecutive XYZ coordinates (CAD outlines).

const round = v => Math.round(v * 1e4) / 1e4;

function shape() {
  return { xyz: [], normals: [], indices: [], edges: [] };
}

function merge(...shapes) {
  const result = shape();
  for (const s of shapes) {
    const offset = result.xyz.length / 3;
    result.xyz.push(...s.xyz);
    result.normals.push(...s.normals);
    result.indices.push(...s.indices.map(i => i + offset));
    result.edges.push(...s.edges);
  }
  return result;
}

// Axis-aligned box with its center at [cx, cy, cz].
function box([w, h, d], [cx, cy, cz] = [0, 0, 0]) {
  const s = shape();
  const x = [cx - w / 2, cx + w / 2], y = [cy - h / 2, cy + h / 2], z = [cz - d / 2, cz + d / 2];
  const faces = [
    { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
    { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
    { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
    { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
    { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
    { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
  ];
  for (const { n, c } of faces) {
    const base = s.xyz.length / 3;
    for (const [i, j, k] of c) { s.xyz.push(x[i], y[j], z[k]); s.normals.push(...n); }
    s.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const p = (i, j, k) => [x[i], y[j], z[k]];
  for (const j of [0, 1])
    s.edges.push([...p(0, j, 0), ...p(1, j, 0), ...p(1, j, 1), ...p(0, j, 1), ...p(0, j, 0)]);
  for (const [i, k] of [[0, 0], [1, 0], [1, 1], [0, 1]]) s.edges.push([...p(i, 0, k), ...p(i, 1, k)]);
  return s;
}

// Tube (or solid cylinder when inner = 0) along `axis` ("x" | "y" | "z").
function tube({ outer, inner = 0, length, axis = "y", center = [0, 0, 0], segments = 48 }) {
  const s = shape();
  // Build along local Y, then permute coordinates for the requested axis.
  const map = {
    x: ([a, b, c]) => [b, c, a],
    y: ([a, b, c]) => [a, b, c],
    z: ([a, b, c]) => [c, a, b],
  }[axis];
  const put = (p, n) => {
    const q = map(p);
    s.xyz.push(round(q[0] + center[0]), round(q[1] + center[1]), round(q[2] + center[2]));
    s.normals.push(...map(n));
  };
  const half = length / 2;
  const angle = i => (i / segments) * Math.PI * 2;
  const ring = (r, y) => {
    const line = [];
    for (let i = 0; i <= segments; i++) {
      const q = map([Math.cos(angle(i)) * r, y, Math.sin(angle(i)) * r]);
      line.push(round(q[0] + center[0]), round(q[1] + center[1]), round(q[2] + center[2]));
    }
    return line;
  };
  // Side walls: outer facing out, inner (if any) facing in.
  for (const [r, sign] of inner > 0 ? [[outer, 1], [inner, -1]] : [[outer, 1]]) {
    const base = s.xyz.length / 3;
    for (let i = 0; i <= segments; i++) {
      const cx = Math.cos(angle(i)), cz = Math.sin(angle(i));
      put([cx * r, -half, cz * r], [cx * sign, 0, cz * sign]);
      put([cx * r, half, cz * r], [cx * sign, 0, cz * sign]);
    }
    for (let i = 0; i < segments; i++) {
      const a = base + i * 2, b = a + 2;
      if (sign > 0) s.indices.push(a, a + 1, b + 1, a, b + 1, b);
      else s.indices.push(a, b + 1, a + 1, a, b, b + 1);
    }
  }
  // End caps (discs or annuli).
  for (const sign of [-1, 1]) {
    const base = s.xyz.length / 3;
    for (let i = 0; i <= segments; i++) {
      const cx = Math.cos(angle(i)), cz = Math.sin(angle(i));
      put([cx * outer, sign * half, cz * outer], [0, sign, 0]);
      put([cx * inner, sign * half, cz * inner], [0, sign, 0]);
    }
    for (let i = 0; i < segments; i++) {
      const a = base + i * 2, b = a + 2;
      if (sign > 0) s.indices.push(a, a + 1, b + 1, a, b + 1, b);
      else s.indices.push(a, b + 1, a + 1, a, b, b + 1);
    }
  }
  for (const y of [-half, half]) {
    s.edges.push(ring(outer, y));
    if (inner > 0) s.edges.push(ring(inner, y));
  }
  return s;
}

// Hex bolt standing on +Y: hexagonal head with a shank pointing down.
function bolt([x, y, z], { head = 7, height = 6, shank = 4, length = 22 } = {}) {
  return merge(
    tube({ outer: head, length: height, center: [x, y + height / 2, z], segments: 6 }),
    tube({ outer: shank, length, center: [x, y - length / 2, z], segments: 24 }),
  );
}

// ---------------------------------------------------------------------------
// Example 1: pillow block bearing assembly, exported as gzip-compressed assembly JSON.

const rgb = hex => hex;
const steel = rgb(0xb8c2c8), cast = rgb(0x5f7f95), brass = rgb(0xd2a24c), dark = rgb(0x2d3a40);
const edge = 0x1d2a30;

function part(label, color, s, lineColor = edge) {
  return { label, color, lineColor, xyz: s.xyz.map(round), indices: s.indices, edges: s.edges };
}

const shaftY = 62;
const bearingBlock = [
  {
    label: "底座",
    parts: [
      part("底板", dark, box([240, 12, 130], [0, 6, 0])),
      ...[["左轴承座", -60], ["右轴承座", 60]].map(([label, x]) => part(label, cast, merge(
        box([44, 34, 100], [x, 12 + 17, 0]),
        tube({ outer: 34, inner: 20, length: 40, axis: "x", center: [x, shaftY, 0] }),
      ))),
    ],
  },
  {
    label: "传动",
    parts: [
      part("主轴", steel, tube({ outer: 12, length: 260, axis: "x", center: [0, shaftY, 0] })),
      part("左轴承", brass, tube({ outer: 20, inner: 12, length: 30, axis: "x", center: [-60, shaftY, 0] })),
      part("右轴承", brass, tube({ outer: 20, inner: 12, length: 30, axis: "x", center: [60, shaftY, 0] })),
      part("皮带轮", rgb(0xe07a3f), merge(
        tube({ outer: 44, inner: 36, length: 24, axis: "x", center: [118, shaftY, 0], segments: 64 }),
        tube({ outer: 36, inner: 12, length: 8, axis: "x", center: [118, shaftY, 0], segments: 64 }),
      )),
      part("挡圈", steel, tube({ outer: 18, inner: 12, length: 8, axis: "x", center: [-104, shaftY, 0] })),
    ],
  },
  {
    label: "紧固件",
    parts: [
      [-72, -42], [-48, -42], [-72, 42], [-48, 42],
      [48, -42], [72, -42], [48, 42], [72, 42],
    ].map(([x, z], i) => part(`螺栓 M8-${i + 1}`, steel, bolt([x, 46, z]))),
  },
];

const json = JSON.stringify(bearingBlock);
writeFileSync(new URL("bearing-block.json.gz", out), gzipSync(json, { level: 9 }));

// ---------------------------------------------------------------------------
// Example 2: small robot arm, exported as a self-contained GLB with node hierarchy,
// multi-mesh parts (extras.part) and an initially hidden cover (extras.visible).

class GlbBuilder {
  chunks = [];
  byteLength = 0;
  gltf = {
    asset: { version: "2.0", generator: "assembly-view examples" },
    scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [],
    accessors: [], bufferViews: [], buffers: [],
  };

  #view(typed, target) {
    const pad = (4 - (this.byteLength % 4)) % 4;
    if (pad) { this.chunks.push(new Uint8Array(pad)); this.byteLength += pad; }
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    this.gltf.bufferViews.push({ buffer: 0, byteOffset: this.byteLength, byteLength: bytes.byteLength, target });
    this.chunks.push(bytes);
    this.byteLength += bytes.byteLength;
    return this.gltf.bufferViews.length - 1;
  }

  #accessor(typed, type, componentType, target, minmax = false) {
    const accessor = { bufferView: this.#view(typed, target), componentType, count: typed.length / (type === "VEC3" ? 3 : 1), type };
    if (minmax) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < typed.length; i++) {
        min[i % 3] = Math.min(min[i % 3], typed[i]);
        max[i % 3] = Math.max(max[i % 3], typed[i]);
      }
      Object.assign(accessor, { min, max });
    }
    this.gltf.accessors.push(accessor);
    return this.gltf.accessors.length - 1;
  }

  material(name, color, { metallic = 0.1, roughness = 0.6 } = {}) {
    const c = [(color >> 16) & 255, (color >> 8) & 255, color & 255].map(v => Math.pow(v / 255, 2.2));
    this.gltf.materials.push({ name, pbrMetallicRoughness: { baseColorFactor: [...c, 1], metallicFactor: metallic, roughnessFactor: roughness } });
    return this.gltf.materials.length - 1;
  }

  // A mesh with a triangle primitive plus a LINES primitive for the CAD outline.
  mesh(name, s, material, lineMaterial) {
    const position = this.#accessor(new Float32Array(s.xyz), "VEC3", 5126, 34962, true);
    const normal = this.#accessor(new Float32Array(s.normals), "VEC3", 5126, 34962);
    const indices = this.#accessor(new Uint32Array(s.indices), "SCALAR", 5125, 34963);
    const primitives = [{ attributes: { POSITION: position, NORMAL: normal }, indices, material, mode: 4 }];
    const segments = [];
    for (const line of s.edges)
      for (let i = 3; i < line.length; i += 3) segments.push(...line.slice(i - 3, i + 3));
    if (segments.length && lineMaterial !== undefined) {
      const lines = this.#accessor(new Float32Array(segments), "VEC3", 5126, 34962, true);
      primitives.push({ attributes: { POSITION: lines }, material: lineMaterial, mode: 1 });
    }
    this.gltf.meshes.push({ name, primitives });
    return this.gltf.meshes.length - 1;
  }

  node(def, parent) {
    const index = this.gltf.nodes.length;
    this.gltf.nodes.push(def);
    if (parent === undefined) this.gltf.scenes[0].nodes.push(index);
    else (this.gltf.nodes[parent].children ??= []).push(index);
    return index;
  }

  toGlb() {
    const bin = new Uint8Array(Math.ceil(this.byteLength / 4) * 4);
    let offset = 0;
    for (const chunk of this.chunks) { bin.set(chunk, offset); offset += chunk.byteLength; }
    this.gltf.buffers = [{ byteLength: bin.byteLength }];
    let json = new TextEncoder().encode(JSON.stringify(this.gltf));
    const jsonPadded = new Uint8Array(Math.ceil(json.byteLength / 4) * 4).fill(0x20);
    jsonPadded.set(json);
    json = jsonPadded;
    const total = 12 + 8 + json.byteLength + 8 + bin.byteLength;
    const glb = new Uint8Array(total);
    const view = new DataView(glb.buffer);
    view.setUint32(0, 0x46546c67, true); // "glTF"
    view.setUint32(4, 2, true);
    view.setUint32(8, total, true);
    view.setUint32(12, json.byteLength, true);
    view.setUint32(16, 0x4e4f534a, true); // "JSON"
    glb.set(json, 20);
    const binStart = 20 + json.byteLength;
    view.setUint32(binStart, bin.byteLength, true);
    view.setUint32(binStart + 4, 0x004e4942, true); // "BIN\0"
    glb.set(bin, binStart + 8);
    return glb;
  }
}

const g = new GlbBuilder();
const mBase = g.material("基座漆", 0x34495e, { metallic: 0.2, roughness: 0.5 });
const mArm = g.material("臂漆", 0xf2a541, { metallic: 0.1, roughness: 0.45 });
const mJoint = g.material("关节", 0x9aa5ad, { metallic: 0.8, roughness: 0.3 });
const mGrip = g.material("夹爪", 0x2e86ab, { metallic: 0.3, roughness: 0.4 });
const mCover = g.material("防护罩", 0xd9e4ea, { metallic: 0, roughness: 0.8 });
const mLine = g.material("轮廓线", 0x1b2730);

const meshNode = (name, s, material, extras) =>
  ({ name, mesh: g.mesh(name, s, material, mLine), ...(extras && { extras }) });

// The part tree lists group nodes down to the first part node, so parts are leaves under
// plain group nodes. Part transforms are baked from the arm's kinematic chain (rotations about Z).
const zRotation = angle => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
const along = ([x, y], angle, [dx, dy]) =>
  [x + dx * Math.cos(angle) - dy * Math.sin(angle), y + dx * Math.sin(angle) + dy * Math.cos(angle)];
const partNode = (label, parent, { at = [0, 0], angle = 0, visible } = {}) => g.node({
  name: label, translation: [at[0], at[1], 0], ...(angle && { rotation: zRotation(angle) }),
  extras: { part: true, label, ...(visible === false && { visible }) },
}, parent);

const baseGroup = g.node({ name: "底座" });
const armGroup = g.node({ name: "臂" });
const toolGroup = g.node({ name: "末端执行器" });

const shoulderAt = [0, 90], lowerAngle = -0.25, upperAngle = lowerAngle - 1.2;
const elbowAt = along(shoulderAt, lowerAngle, [0, 130]);
const wristAt = along(elbowAt, upperAngle, [0, 100]);

// A part node may own several meshes; they are selected and exploded together.
const base = partNode("基座", baseGroup);
g.node(meshNode("底盘", tube({ outer: 60, length: 16, center: [0, 8, 0], segments: 64 }), mBase), base);
g.node(meshNode("立柱", tube({ outer: 34, length: 40, center: [0, 36, 0], segments: 48 }), mBase), base);

// Initially hidden; readers can switch it on from the part tree.
const cover = partNode("防护罩（默认隐藏）", baseGroup, { visible: false });
g.node(meshNode("罩壳", tube({ outer: 64, inner: 61, length: 50, center: [0, 25, 0], segments: 64 }), mCover), cover);

const shoulder = partNode("肩关节", armGroup, { at: [0, 64] });
g.node(meshNode("转台", tube({ outer: 38, length: 12, segments: 48 }), mJoint), shoulder);
g.node(meshNode("肩轴", tube({ outer: 18, length: 64, axis: "x", center: [0, 26, 0] }), mJoint), shoulder);

const lower = partNode("大臂", armGroup, { at: shoulderAt, angle: lowerAngle });
g.node(meshNode("大臂杆", box([22, 130, 26], [0, 65, 0]), mArm), lower);

const elbow = partNode("肘关节", armGroup, { at: elbowAt, angle: lowerAngle });
g.node(meshNode("肘轴", tube({ outer: 16, length: 48, axis: "x" }), mJoint), elbow);

const upper = partNode("小臂", armGroup, { at: elbowAt, angle: upperAngle });
g.node(meshNode("小臂杆", box([18, 100, 20], [0, 50, 0]), mArm), upper);

const wrist = partNode("腕部", toolGroup, { at: wristAt, angle: upperAngle });
g.node(meshNode("腕座", tube({ outer: 14, length: 16, center: [0, 8, 0] }), mJoint), wrist);
g.node(meshNode("掌板", box([46, 8, 18], [0, 20, 0]), mGrip), wrist);

for (const [label, x] of [["左夹爪", -17], ["右夹爪", 17]]) {
  const finger = partNode(label, toolGroup, { at: along(wristAt, upperAngle, [x, 24]), angle: upperAngle });
  g.node(meshNode(`${label}指`, box([6, 30, 14], [0, 15, 0]), mGrip), finger);
}

writeFileSync(new URL("robot-arm.glb", out), g.toGlb());

console.log("Generated examples/models/bearing-block.json.gz and examples/models/robot-arm.glb");
