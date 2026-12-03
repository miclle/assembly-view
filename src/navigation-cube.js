import { Vector3, Quaternion } from "three";

const NS = "http://www.w3.org/2000/svg";
const v = (x, y, z) => new Vector3(x, y, z);
const axes = ["x", "y", "z"];
const svg = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, val] of Object.entries(attrs)) el.setAttribute(k, val);
  return el;
};

// Permuting three half-widths gives octagonal faces, rectangular bevels and hexagonal corners.
function cubeSurfaces(names) {
  const vertices = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    for (const a of axes) for (const b of axes.filter(k => k !== a)) {
      const vertex = v(0.60, 0.60, 0.60);
      vertex[a] = 1;
      vertex[b] = 0.80;
      vertices.push(vertex.multiply(v(x, y, z)));
    }
  }
  const surfaces = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    if (!x && !y && !z) continue;
    const direction = v(x, y, z);
    const label = ["y", "z", "x"].filter(k => direction[k])
      .map(k => names[k][Number(direction[k] > 0)]).join("");
    const normal = direction.clone().normalize();
    const support = Math.max(...vertices.map(p => p.dot(normal)));
    const points = vertices.filter(p => Math.abs(p.dot(normal) - support) < 1e-6);
    const center = normal.clone().multiplyScalar(support);
    const up = Math.abs(y) === direction.length() ? v(0, 0, -y) : v(0, 1, 0);
    const right = up.clone().cross(normal).normalize();
    up.crossVectors(normal, right);
    const angle = p => Math.atan2(p.dot(up), p.dot(right));
    points.sort((a, b) => angle(a) - angle(b));
    surfaces.push({ normal, center, right, up, points, label: label + "视图", face: direction.length() === 1 });
  }
  return surfaces;
}

function control(label, action) {
  const g = svg("g", { role: "button", tabindex: 0, "aria-label": label });
  const title = svg("title");
  title.textContent = label;
  g.append(title);
  g.addEventListener("click", action);
  g.addEventListener("keydown", e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    action();
  });
  return g;
}

const arrow = "M -6,2 L 0,-5 L 6,2";
const commands = [
  ["向上转动", "up", 80, 12, arrow, 0], ["向下转动", "down", 80, 148, arrow, 180],
  ["向左转动", "left", 12, 80, arrow, -90], ["向右转动", "right", 148, 80, arrow, 90],
  ["逆时针旋转", "ccw", 33, 24, "M 9,-5 Q -2,-4 -7,6 M -7,0 L -7,6 L -1,5", 0],
  ["顺时针旋转", "cw", 127, 24, "M -9,-5 Q 2,-4 7,6 M 7,0 L 7,6 L 1,5", 0],
  ["恢复默认视角", "home", 133, 137, "M -8,-4 L 0,-8 L 8,-4 L 8,5 L 0,9 L -8,5 Z M -8,-4 L 0,0 L 8,-4 M 0,0 V 9", 0],
];

export function navigationCube(root, snap, command, frontSign, rightSign) {
  const names = {
    x: rightSign > 0 ? ["左", "右"] : ["右", "左"],
    y: ["下", "上"],
    z: frontSign > 0 ? ["后", "前"] : ["前", "后"],
  };
  const surfaces = cubeSurfaces(names).map(s => {
    const group = control(s.label, () => snap(s.normal));
    group.classList.add("cube-surface");
    const polygon = svg("polygon");
    const text = svg("text", { "text-anchor": "middle", "dominant-baseline": "central" });
    text.textContent = s.label;
    group.append(polygon);
    if (s.face) group.append(text);
    root.append(group);
    return { ...s, group, polygon, text };
  });
  for (const [label, key, x, y, d, degrees] of commands) {
    const g = control(label, () => command(key));
    g.classList.add("cube-command");
    g.setAttribute("transform", `translate(${x} ${y}) rotate(${degrees})`);
    g.append(svg("rect", { x: -11, y: -11, width: 22, height: 22, rx: 4 }), svg("path", { d }));
    root.append(g);
  }
  // CAD axes point forward, left and up in the configured model frame.
  const triad = [[v(0,0,frontSign), "#bc5357"], [v(-rightSign,0,0), "#478950"], [v(0,1,0), "#5069b2"]]
    .map(([axis, stroke]) => {
      const line = svg("line", { x1: 29, y1: 130, stroke, "pointer-events": "none" });
      root.prepend(line);
      return [axis, line];
    });
  const inv = new Quaternion();
  const project = p => p.clone().applyQuaternion(inv);
  function update(q) {
    inv.copy(q).invert();
    const scale = 36;
    for (const {normal, center, right, up, points, face, group, polygon, text} of surfaces) {
      const n = project(normal);
      group.style.display = n.z > 0.001 ? "" : "none";
      if (n.z <= 0.001) continue;
      polygon.setAttribute("points", points.map(p => {
        const {x,y} = project(p);
        return `${80+scale*x},${80-scale*y}`;
      }).join(" "));
      polygon.setAttribute("fill", `hsl(158 12% ${(face ? 88 : 83) + 8*n.y}%)`);
      if (face) {
        const r = project(right), u = project(up), c = project(center);
        // Keep the face name readable when its local baseline turns upside down.
        if (r.x < 0) { r.negate(); u.negate(); }
        text.setAttribute("transform", `matrix(${r.x} ${-r.y} ${-u.x} ${u.y} ${80+scale*c.x} ${80-scale*c.y})`);
      }
    }
    for (const [axis,line] of triad) {
      const p = project(axis);
      line.setAttribute("x2", 29 + 17*p.x);
      line.setAttribute("y2", 130 - 17*p.y);
    }
    root.style.visibility = "visible";
  }
  return { update };
}
