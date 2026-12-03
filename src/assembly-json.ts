export interface AssemblyJsonPart {
  label: string;
  color: number;
  lineColor: number;
  xyz: number[];
  indices: number[];
  edges: number[][];
}

export interface AssemblyJsonGroup {
  label: string;
  parts: AssemblyJsonPart[];
}
