import * as THREE from "three";

export interface ExplodeItem {
  box: THREE.Box3;
  center: THREE.Vector3;
  shift: THREE.Vector3;
}

const AXES = ["x", "y", "z"] as const;
// Above this size the quadratic overlap pass is skipped and only the radial spread applies.
const MAX_RESOLVED_PARTS = 400;

/**
 * Plans world-space explosion offsets (written to `item.shift`).
 *
 * Every part moves away from the assembly center along its own direction. Parts are then
 * placed from the inside out, and each one slides further along its direction until its
 * bounds clear every part placed before it by a uniform gap. Inner parts therefore stay
 * close to their position while outer parts slide off, e.g. bearings off the ends of a shaft,
 * and parts sharing a direction end up evenly spaced instead of overlapping.
 *
 * The amount of spread adapts to the model: gaps scale with the median part size, and a
 * spread factor is searched so the exploded envelope grows by a target that increases with
 * the part count (about 1.9x for a handful of parts, up to 2.8x for large assemblies).
 */
export function planExplosion(items: ExplodeItem[]): void {
  if (!items.length) return;
  const bounds = new THREE.Box3();
  for (const item of items) bounds.union(item.box);
  const origin = bounds.getCenter(new THREE.Vector3());
  const extent = bounds.getSize(new THREE.Vector3());
  const span = Math.max(extent.length(), 1e-9);
  const epsilon = span * 1e-6;
  // Gaps follow the typical part size, so small fasteners get small gaps and big castings big ones.
  const sizes = items.map(item => item.box.getSize(new THREE.Vector3()).length()).sort((a, b) => a - b);
  const typical = Math.max(sizes[Math.floor(sizes.length / 2)], span * 0.05);
  // Busier assemblies need more room: the exploded envelope grows with the part count.
  const target = Math.min(Math.max(1.6 + 0.12 * Math.sqrt(items.length), 1.9), 2.8);

  const directions = new Map<ExplodeItem, THREE.Vector3>();
  const distance = (item: ExplodeItem) => item.center.distanceTo(origin);
  let alternate = 1;
  for (const item of items) {
    const direction = item.center.clone().sub(origin);
    if (direction.length() < span * 0.02) {
      // Concentric parts (washers, rings, sleeves) slide along their thinnest axis,
      // alternating sides so a stack spreads both ways.
      const size = item.box.getSize(new THREE.Vector3());
      const axis = AXES.reduce((a, b) => (size[b] < size[a] ? b : a));
      direction.set(0, 0, 0)[axis] = alternate;
      alternate = -alternate;
    }
    directions.set(item, direction.normalize());
  }

  // Inside-out order: the innermost part anchors the explosion.
  const ordered = [...items].sort((a, b) => distance(a) - distance(b));
  const resolve = items.length <= MAX_RESOLVED_PARTS;
  const moved = new THREE.Box3();
  const envelope = new THREE.Box3();
  // Lays the parts out for a spread factor and returns how much the envelope has grown.
  function layout(factor: number): number {
    const gap = typical * 0.3 * factor;
    const placed: THREE.Box3[] = [];
    envelope.makeEmpty();
    for (const item of ordered) {
      const direction = directions.get(item)!;
      // Baseline radial spread, proportional to the distance from the center.
      let travel = (distance(item) * 0.3 + typical * 0.25) * factor;
      if (resolve) {
        for (let attempt = 0; attempt < 4 * placed.length + 8; attempt++) {
          moved.copy(item.box).translate(direction.clone().multiplyScalar(travel));
          const blocker = placed.find(other => overlaps(moved, other, gap));
          if (!blocker) break;
          travel += clearance(moved, blocker, direction, gap) + epsilon;
        }
      }
      item.shift.copy(direction).multiplyScalar(travel);
      const box = item.box.clone().translate(item.shift);
      placed.push(box);
      envelope.union(box);
    }
    // Geometric mean of the per-axis growth, so a model that only stretches along its long
    // axis still spreads out across the others. Flat axes are floored to avoid huge ratios.
    const grown = envelope.getSize(new THREE.Vector3());
    const floor = span * 0.2;
    return Math.cbrt(AXES.reduce((product, k) =>
      product * Math.max(grown[k], floor) / Math.max(extent[k], floor), 1));
  }

  // Find the spread factor whose exploded envelope reaches the target size.
  let low = 0.25, high = 12;
  if (layout(high) > target) {
    for (let i = 0; i < 10; i++) {
      const mid = (low + high) / 2;
      if (layout(mid) < target) low = mid;
      else high = mid;
    }
    layout(high);
  }
}

function overlaps(a: THREE.Box3, b: THREE.Box3, gap: number): boolean {
  return AXES.every(k => a.min[k] < b.max[k] + gap && a.max[k] > b.min[k] - gap);
}

// The shortest extra travel along `direction` that separates `box` from `blocker` on some axis.
function clearance(box: THREE.Box3, blocker: THREE.Box3, direction: THREE.Vector3, gap: number): number {
  let best = Infinity;
  for (const k of AXES) {
    const d = direction[k];
    if (Math.abs(d) < 1e-6) continue;
    const needed = d > 0
      ? (blocker.max[k] + gap - box.min[k]) / d
      : (box.max[k] - blocker.min[k] + gap) / -d;
    if (needed >= 0) best = Math.min(best, needed);
  }
  return Number.isFinite(best) ? best : 0;
}
