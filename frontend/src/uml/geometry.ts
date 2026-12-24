import { memberLines, stereotypeOf, type NodeKind, type UmlNode } from "./model"

export type Point = { x: number; y: number }
export type Box = { x: number; y: number; w: number; h: number }
export type View = { x: number; y: number; w: number; h: number }
export type Camera = { cx: number; cy: number; scale: number }

const ROW = 18
const HEADER = 30
const STEREO = 16
const PAD = 10
const MIN_W = 168
const NOTE = { w: 168, h: 88 }

export function textWidth(text: string, size: number): number {
  let width = 0
  for (const char of text) {
    if (char === " ") width += size * 0.33
    else if ("ilIj".includes(char)) width += size * 0.28
    else if ("mwMW".includes(char)) width += size * 0.85
    else width += size * 0.62
  }
  return width
}

export function headerHeight(node: UmlNode): number {
  return stereotypeOf(node) ? HEADER + STEREO : HEADER
}

export function nodeBox(node: UmlNode): Box {
  if (node.kind === "note") {
    const lines = Math.max(2, Math.ceil((node.note || node.name).length / 22))
    return { x: node.x, y: node.y, w: NOTE.w, h: Math.max(NOTE.h, 28 + lines * 16) }
  }
  const members = memberLines(node)
  const stereo = stereotypeOf(node)
  const title = node.name || "?"
  const widest = Math.max(
    textWidth(title, 14),
    stereo ? textWidth(`«${stereo}»`, 11) : 0,
    ...members.attributes.map((line) => textWidth(line, 12)),
    ...members.methods.map((line) => textWidth(line, 12)),
    MIN_W - PAD * 2,
  )
  const attrRows = Math.max(1, members.attributes.length)
  const methodRows = node.kind === "enum" && members.methods.length === 0 ? 0 : Math.max(1, members.methods.length)
  const h = headerHeight(node) + attrRows * ROW + PAD + (methodRows > 0 ? methodRows * ROW + PAD : 0)
  return { x: node.x, y: node.y, w: Math.max(MIN_W, widest + PAD * 2), h }
}

export function centerOf(node: UmlNode): Point {
  const box = nodeBox(node)
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 }
}

export function snap(value: number, step = 8): number {
  return Math.round(value / step) * step
}

export function clampScale(scale: number): number {
  return Math.min(2.6, Math.max(0.3, scale))
}

export function viewFrom(camera: Camera, width: number, height: number): View {
  const w = width / camera.scale
  const h = height / camera.scale
  return { x: camera.cx - w / 2, y: camera.cy - h / 2, w, h }
}

export function clientToWorld(
  rect: { left: number; top: number; width: number; height: number },
  view: View,
  clientX: number,
  clientY: number,
): Point {
  return {
    x: view.x + ((clientX - rect.left) / rect.width) * view.w,
    y: view.y + ((clientY - rect.top) / rect.height) * view.h,
  }
}

export function zoomAt(
  camera: Camera,
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
  factor: number,
): Camera {
  const scale = clampScale(camera.scale * factor)
  const current = viewFrom(camera, rect.width, rect.height)
  const vx = (clientX - rect.left) / rect.width
  const vy = (clientY - rect.top) / rect.height
  const worldX = current.x + vx * current.w
  const worldY = current.y + vy * current.h
  const next = viewFrom({ cx: camera.cx, cy: camera.cy, scale }, rect.width, rect.height)
  return {
    scale,
    cx: worldX - (vx - 0.5) * next.w,
    cy: worldY - (vy - 0.5) * next.h,
  }
}

export function frameOf(nodes: UmlNode[]): View {
  if (nodes.length === 0) return { x: -80, y: -80, w: 1120, h: 760 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const box = nodeBox(node)
    minX = Math.min(minX, box.x)
    minY = Math.min(minY, box.y)
    maxX = Math.max(maxX, box.x + box.w)
    maxY = Math.max(maxY, box.y + box.h)
  }
  const pad = 72
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
}

export function cameraToFit(nodes: UmlNode[], width: number, height: number, minScale = 0.3): Camera {
  const frame = frameOf(nodes)
  const scale = Math.min(width / frame.w, height / frame.h)
  return {
    cx: frame.x + frame.w / 2,
    cy: frame.y + frame.h / 2,
    scale: Math.min(2.6, Math.max(minScale, scale)),
  }
}

export function labelNear(from: Point, to: Point, distance: number, side = 1): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const travel = Math.min(distance, len * 0.42)
  return {
    x: from.x + (dx / len) * travel - (dy / len) * side * 16,
    y: from.y + (dy / len) * travel + (dx / len) * side * 16,
  }
}

export function boundaryPoint(node: UmlNode, toward: Point): Point {
  const box = nodeBox(node)
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  const dx = toward.x - cx
  const dy = toward.y - cy
  if (Math.hypot(dx, dy) < 1e-6) return { x: cx, y: cy }
  const hx = box.w / 2 - 1
  const hy = box.h / 2 - 1
  const sx = dx === 0 ? Infinity : hx / Math.abs(dx)
  const sy = dy === 0 ? Infinity : hy / Math.abs(dy)
  const t = Math.min(sx, sy)
  return { x: cx + dx * t, y: cy + dy * t }
}

export function edgeEnds(source: UmlNode, target: UmlNode): { a: Point; b: Point } {
  return {
    a: boundaryPoint(source, centerOf(target)),
    b: boundaryPoint(target, centerOf(source)),
  }
}

export function defaultSize(kind: NodeKind): { w: number; h: number } {
  return nodeBox({
    id: "tmp",
    kind,
    name: "Nombre",
    stereotype: "",
    x: 0,
    y: 0,
    attributes: [],
    methods: [],
    literals: kind === "enum" ? ["VALOR"] : [],
    note: "",
  })
}

export const ROW_H = ROW
export const PAD_X = PAD
