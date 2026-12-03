import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export async function loadModel(src, signal) {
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
    return scene;
  }
  const groups = JSON.parse(new TextDecoder().decode(bytes));
  return fromGroups(groups);
}

function fromGroups(groups) {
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
      const part = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({
        color, emissive: 0x1c1c1c, specular: 0x242424, shininess: 32,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      }));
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
