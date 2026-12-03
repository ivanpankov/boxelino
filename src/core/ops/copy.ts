import { Matrix3, Matrix4, Vector3 } from 'three';
import type { Curve } from '../Curve';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { Vertex } from '../Vertex';
import { transformCurve } from './transformCurve';
import { verticesOf } from './query';

export interface LooseEdgeGeometry {
  start: Vertex;
  end: Vertex;
  soft: boolean;
  hidden: boolean;
  curveId?: string;
}

export interface LooseFaceGeometry {
  outer: Vertex[];
  inner: Vertex[][];
  normal: Vector3;
  frontMaterial?: string;
  backMaterial?: string;
}

export interface LooseCurveGeometry {
  id: string;
  kind: Curve['kind'];
  center: Vector3;
  normal: Vector3;
  radius: number;
}

export interface LooseGeometry {
  vertices: Vertex[];
  edges: LooseEdgeGeometry[];
  faces: LooseFaceGeometry[];
  curves: LooseCurveGeometry[];
}

/** Creates a transformed, disconnected copy of selected vertices, edges, faces and curves. */
export function copyGeometry(
  entities: Entities,
  edges: Iterable<Edge>,
  faces: Iterable<Face>,
  matrix: Matrix4,
  extraVertices: Iterable<Vertex> = [],
): LooseGeometry {
  const selectedEdges = new Set(edges);
  const selectedFaces = new Set(faces);
  for (const face of selectedFaces) {
    for (const loop of face.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const edge = entities.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        if (edge) selectedEdges.add(edge);
      }
    }
  }

  const sourceVertices = verticesOf(selectedEdges, selectedFaces);
  for (const vertex of extraVertices) sourceVertices.add(vertex);
  const vertexMap = new Map<Vertex, Vertex>();
  const vertices = [...sourceVertices].map((vertex) => {
    const copy = new Vertex(vertex.id, vertex.position.clone().applyMatrix4(matrix));
    vertexMap.set(vertex, copy);
    return copy;
  });
  const determinant = matrix.determinant();
  const normalMatrix = new Matrix3().getNormalMatrix(matrix);
  const curveIds = new Set([...selectedEdges].flatMap((edge) => (edge.curveId ? [edge.curveId] : [])));
  const curveMap = new Map<string, LooseCurveGeometry>();
  const curves: LooseCurveGeometry[] = [...curveIds].flatMap((id) => {
    const curve = entities.curves.get(id);
    if (!curve) return [];
    const transformed = transformCurve(curve, matrix);
    if (!transformed) return [];
    const loose: LooseCurveGeometry = {
      id,
      kind: curve.kind,
      ...transformed,
    };
    curveMap.set(id, loose);
    return [loose];
  });

  return {
    vertices,
    edges: [...selectedEdges].map((edge) => ({
      start: vertexMap.get(edge.start)!,
      end: vertexMap.get(edge.end)!,
      soft: edge.soft,
      hidden: edge.hidden,
      ...(edge.curveId && curveMap.has(edge.curveId) && { curveId: edge.curveId }),
    })),
    faces: [...selectedFaces].map((face) => ({
      outer: mapLoop(face.outer, vertexMap, determinant < 0),
      inner: face.inner.map((loop) => mapLoop(loop, vertexMap, determinant < 0)),
      normal: face.normal.clone().applyMatrix3(normalMatrix).normalize(),
      frontMaterial: face.frontMaterial,
      backMaterial: face.backMaterial,
    })),
    curves,
  };
}

function mapLoop(loop: Vertex[], map: Map<Vertex, Vertex>, reverse: boolean): Vertex[] {
  const mapped = loop.map((vertex) => map.get(vertex)!);
  return reverse ? mapped.reverse() : mapped;
}
