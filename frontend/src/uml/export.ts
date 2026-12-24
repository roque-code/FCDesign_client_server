import { pdfFromJpeg } from "../diagram/pdf"
import { saveDownload } from "../saveFile"
import { frameOf, type View } from "./geometry"
import type { UmlNode } from "./model"
import { serializeDiagram, type UmlProject } from "./store"

function fileBase(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-|-$/g, "")
  return cleaned || "diagrama"
}

function inlineStyles(source: Element, clone: Element) {
  if (source instanceof SVGElement && clone instanceof SVGElement) {
    const computed = window.getComputedStyle(source)
    const keep = [
      "fill",
      "stroke",
      "stroke-width",
      "stroke-dasharray",
      "stroke-linejoin",
      "stroke-linecap",
      "font-family",
      "font-size",
      "font-weight",
      "font-style",
      "opacity",
    ]
    for (const name of keep) {
      const value = computed.getPropertyValue(name)
      if (value) clone.style.setProperty(name, value)
    }
  }
  const left = source.children
  const right = clone.children
  for (let index = 0; index < left.length; index += 1) {
    const next = right[index]
    if (next) inlineStyles(left[index], next)
  }
}

export function diagramSvg(svg: SVGSVGElement, nodes: UmlNode[]): { svg: string; frame: View } {
  const frame = frameOf(nodes)
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  clone.setAttribute("viewBox", `${frame.x} ${frame.y} ${frame.w} ${frame.h}`)
  clone.setAttribute("width", String(Math.max(1, Math.ceil(frame.w))))
  clone.setAttribute("height", String(Math.max(1, Math.ceil(frame.h))))
  clone.removeAttribute("class")
  clone.querySelectorAll(".uml-select, .uml-line-delete, .uml-draft, .uml-empty").forEach((node) => node.remove())
  inlineStyles(svg, clone)
  flattenNotes(clone)
  const board = clone.querySelector(".uml-board")
  if (board) board.setAttribute("fill", "#f7f4ee")
  return {
    svg: `<?xml version="1.0" encoding="UTF-8"?>\n${clone.outerHTML}`,
    frame,
  }
}

function flattenNotes(clone: SVGSVGElement) {
  clone.querySelectorAll("foreignObject").forEach((foreign) => {
    const text = (foreign.textContent ?? "").trim()
    const x = Number(foreign.getAttribute("x") || 0)
    const y = Number(foreign.getAttribute("y") || 0)
    const width = Number(foreign.getAttribute("width") || 140)
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text")
    label.setAttribute("x", String(x))
    label.setAttribute("y", String(y + 12))
    label.setAttribute("fill", "#1c1915")
    label.setAttribute("font-size", "12")
    label.setAttribute("font-family", "ui-sans-serif, system-ui, sans-serif")
    const maxChars = Math.max(12, Math.floor(width / 7))
    const words = text.split(/\s+/).filter(Boolean)
    let line = ""
    let lineIndex = 0
    const flush = (value: string) => {
      const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan")
      tspan.setAttribute("x", String(x))
      tspan.setAttribute("dy", lineIndex === 0 ? "0" : "16")
      tspan.textContent = value
      label.append(tspan)
      lineIndex += 1
    }
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (next.length > maxChars && line) {
        flush(line)
        line = word
      } else line = next
    }
    if (line) flush(line)
    foreign.replaceWith(label)
  })
}

async function raster(svg: string, width: number, height: number): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas")
  const scale = 2
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Sin lienzo.")
  context.scale(scale, scale)
  context.fillStyle = "#fffdf8"
  context.fillRect(0, 0, width, height)
  const image = new Image()
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }))
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error("No se pudo rasterizar el diagrama."))
      image.src = url
    })
    context.drawImage(image, 0, 0, width, height)
  } finally {
    URL.revokeObjectURL(url)
  }
  return canvas
}

export async function downloadDiagram(project: UmlProject): Promise<void> {
  await saveDownload(`${fileBase(project.name)}.json`, serializeDiagram(project))
}

export async function downloadSvg(svg: SVGSVGElement, project: UmlProject): Promise<void> {
  const drawn = diagramSvg(svg, project.nodes)
  await saveDownload(`${fileBase(project.name)}.svg`, new Blob([drawn.svg], { type: "image/svg+xml;charset=utf-8" }))
}

export async function downloadPng(svg: SVGSVGElement, project: UmlProject): Promise<void> {
  const drawn = diagramSvg(svg, project.nodes)
  const canvas = await raster(drawn.svg, drawn.frame.w, drawn.frame.h)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
  if (blob) await saveDownload(`${fileBase(project.name)}.png`, blob)
}

export async function downloadPdf(svg: SVGSVGElement, project: UmlProject): Promise<void> {
  const drawn = diagramSvg(svg, project.nodes)
  const canvas = await raster(drawn.svg, drawn.frame.w, drawn.frame.h)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92))
  if (!blob) return
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const pdf = pdfFromJpeg(bytes, canvas.width, canvas.height)
  const page = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer
  await saveDownload(`${fileBase(project.name)}.pdf`, new Blob([page], { type: "application/octet-stream" }))
}
