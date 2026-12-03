import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import type { AssemblyJsonGroup, AssemblyJsonPart } from "./assembly-json.js";

export interface AssemblyPart {
  node: THREE.Object3D;
  meshes: THREE.Mesh[];
  base: THREE.Vector3;
  box: THREE.Box3;
  center: THREE.Vector3;
  shift: THREE.Vector3;
}

export interface AssemblyModel {
  format: "json" | "glb";
  root: THREE.Group;
  parts: Map<THREE.Object3D, AssemblyPart>;
  owners: Map<THREE.Object3D, AssemblyPart>;
}

function indexParts(root: THREE.Group, format: AssemblyModel["format"]): AssemblyModel {
  const parts = new Map<THREE.Object3D, AssemblyPart>();
  const owners = new Map<THREE.Object3D, AssemblyPart>();
  let usesPartMetadata = false;
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (node.userData.part) usesPartMetadata = true;
    node.visible = node.userData.visible ?? node.visible;
  });
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    // GLB part nodes can own several meshes. Without metadata each mesh is a part.
    let node: THREE.Object3D | null = mesh;
    if (usesPartMetadata) {
      while (node && !node.userData.part) node = node.parent;
      if (!node) return;
    }
    let part = parts.get(node);
    if (!part) {
      part = { node, meshes: [], base: node.position.clone(), box: new THREE.Box3(),
        center: new THREE.Vector3(), shift: new THREE.Vector3() };
      parts.set(node, part);
    }
    mesh.geometry.computeBoundingBox();
    part.box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
    part.meshes.push(mesh);
    owners.set(mesh, part);
  });
  for (const part of parts.values()) part.box.getCenter(part.center);
  return { format, root, parts, owners };
}

export async function loadModel(src: string, signal: AbortSignal): Promise<AssemblyModel> {
  const response = await fetch(src, { signal });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  let bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  signal.throwIfAborted();
  if (new TextDecoder().decode(bytes.subarray(0, 4)) === "glTF") {
    const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, new URL(".", response.url).href);
    return indexParts(scene, "glb");
  }
  const groups: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(groups) || !groups.every(isGroup)) throw Error("装配 JSON 中的分组或零件格式无效");
  return indexParts(fromGroups(groups), "json");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function isNumbers(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(Number.isFinite);
}

function isPart(value: unknown): value is AssemblyJsonPart {
  return isRecord(value) && typeof value.label === "string" &&
    typeof value.color === "number" && typeof value.lineColor === "number" &&
    isNumbers(value.xyz) && isNumbers(value.indices) &&
    Array.isArray(value.edges) && value.edges.every(isNumbers);
}

function isGroup(value: unknown): value is AssemblyJsonGroup {
  return isRecord(value) && typeof value.label === "string" &&
    Array.isArray(value.parts) && value.parts.every(isPart);
}

// Keep CAD outlines visible over shaded faces, including when the part is selected.
export function cadFaceMaterial(color: number): THREE.MeshPhongMaterial {
  return new THREE.MeshPhongMaterial({
    color, emissive: 0x1c1c1c, specular: 0x242424, shininess: 32,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
}

function fromGroups(groups: AssemblyJsonGroup[]): THREE.Group {
  const model = new THREE.Group();
  for (const {label, parts} of groups) {
    const group = new THREE.Group();
    group.name = label;
    model.add(group);
    for (const {label, color, lineColor, xyz, indices, edges} of parts) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(xyz, 3));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const part = new THREE.Mesh(geometry, cadFaceMaterial(color));
      part.name = label;
      part.userData.part = true;
      const segments = [];
      for (const line of edges) {
        for (let i = 3; i < line.length; i += 3)
          segments.push(line[i-3], line[i-2], line[i-1], line[i], line[i+1], line[i+2]);
      }
      const outline = new THREE.BufferGeometry();
      outline.setAttribute("position", new THREE.Float32BufferAttribute(segments, 3));
      part.add(new THREE.LineSegments(outline, new THREE.LineBasicMaterial({ color: lineColor })));
      group.add(part);
    }
  }
  return model;
}
