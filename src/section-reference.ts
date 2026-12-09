import { Line, Mesh, Points, type Camera, type Material, type Plane, type Scene, type WebGLRenderer } from "three";

// Render the removed region using the same objects so hierarchy, visibility and
// exploded positions stay identical to the solid pass, without copying geometry.
export function sectionReference(renderer: WebGLRenderer, planes: Plane[], signal: AbortSignal) {
  const materials = new Map<Material, Material>();
  const removedRegion: Plane[] = [];
  signal.addEventListener("abort", () => {
    for (const material of materials.values()) material.dispose();
  }, { once: true });

  function referenceMaterial(source: Material): Material {
    let material = materials.get(source);
    if (!material) {
      material = source.clone();
      material.transparent = true;
      material.opacity = source.opacity * 0.14;
      // Alpha testing happens after opacity is applied. Scale the cutoff too
      // so masked GLB surfaces retain their original texture silhouette.
      material.alphaTest = source.alphaTest * 0.14;
      material.depthWrite = false;
      material.forceSinglePass = true;
      material.clippingPlanes = removedRegion;
      // The removed region is the union of the negative half-spaces. Inverting
      // the planes and intersecting their cuts leaves precisely that union.
      material.clipIntersection = true;
      materials.set(source, material);
    }
    return material;
  }

  return (scene: Scene, camera: Camera): void => {
    if (!planes.length) return;
    removedRegion.length = planes.length;
    for (const [index, plane] of planes.entries())
      removedRegion[index] = plane.clone().negate();
    const originals = new Map<Mesh | Line | Points, Material | Material[]>();
    const autoClear = renderer.autoClear;
    const clippingPlanes = renderer.clippingPlanes;
    const localClippingEnabled = renderer.localClippingEnabled;
    try {
      scene.traverseVisible(node => {
        if (!(node instanceof Mesh || node instanceof Line || node instanceof Points)) return;
        originals.set(node, node.material);
        node.material = Array.isArray(node.material)
          ? node.material.map(referenceMaterial)
          : referenceMaterial(node.material);
      });
      renderer.autoClear = false;
      renderer.clippingPlanes = [];
      renderer.localClippingEnabled = true;
      renderer.render(scene, camera);
    } finally {
      for (const [node, material] of originals) node.material = material;
      renderer.autoClear = autoClear;
      renderer.clippingPlanes = clippingPlanes;
      renderer.localClippingEnabled = localClippingEnabled;
    }
  };
}
