import type { Translation } from "../api"
import { LANGUAGE_LABELS, type ForeignLanguage } from "../foreign/keywords"
import type { UmlAttribute, UmlEdge, UmlMethod, UmlNode, Visibility } from "./model"

export const UML_LANGUAGES = ["python", "javascript", "typescript", "java", "cpp", "csharp"] as const

export type UmlLanguage = (typeof UML_LANGUAGES)[number]

const EXTENSIONS: Record<UmlLanguage, string> = {
  python: "py",
  javascript: "js",
  typescript: "ts",
  java: "java",
  cpp: "cpp",
  csharp: "cs",
}

type Field = {
  visibility: Visibility
  name: string
  type: string
  many: boolean
  defaultValue: string
  static: boolean
  readonly: boolean
}

type Unit = {
  node: UmlNode
  name: string
  bases: string[]
  interfaces: string[]
  fields: Field[]
}

function ident(name: string, fallback: string): string {
  const trimmed = name.trim()
  if (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(trimmed)) return trimmed
  const cleaned = trimmed
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}_]+/gu, "_")
    .replace(/^_+|_+$/g, "")
  if (!cleaned) return fallback
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned
}

function manyOf(value: string): boolean {
  const text = value.trim()
  return text === "*" || text.endsWith("*") || text.includes("..*") || text === "n" || text.endsWith("..n")
}

function mappedType(language: UmlLanguage, type: string, many: boolean): string {
  const raw = type.trim() || "Entero"
  const scalar = scalarType(language, raw)
  if (!many) return scalar
  if (language === "python") return `list[${scalar}]`
  if (language === "javascript") return scalar
  if (language === "typescript") return `${scalar}[]`
  if (language === "java") return `java.util.List<${box(scalar)}>`
  if (language === "cpp") return `std::vector<${scalar}>`
  return `System.Collections.Generic.List<${scalar}>`
}

function box(type: string): string {
  if (type === "int") return "Integer"
  if (type === "double") return "Double"
  if (type === "boolean") return "Boolean"
  if (type === "char") return "Character"
  return type
}

function scalarType(language: UmlLanguage, type: string): string {
  const key = type.trim()
  const table: Record<string, Record<UmlLanguage, string>> = {
    Entero: { python: "int", javascript: "number", typescript: "number", java: "int", cpp: "int", csharp: "int" },
    Real: { python: "float", javascript: "number", typescript: "number", java: "double", cpp: "double", csharp: "double" },
    Cadena: { python: "str", javascript: "string", typescript: "string", java: "String", cpp: "std::string", csharp: "string" },
    Logico: { python: "bool", javascript: "boolean", typescript: "boolean", java: "boolean", cpp: "bool", csharp: "bool" },
    Caracter: { python: "str", javascript: "string", typescript: "string", java: "char", cpp: "char", csharp: "char" },
    Vacio: { python: "None", javascript: "void", typescript: "void", java: "void", cpp: "void", csharp: "void" },
  }
  if (table[key]) return table[key][language]
  return ident(key, "Object")
}

function defaultOf(language: UmlLanguage, type: string, many: boolean, value: string): string {
  if (many) {
    if (language === "python") return "[]"
    if (language === "javascript" || language === "typescript") return "[]"
    if (language === "java") return "new java.util.ArrayList<>()"
    if (language === "cpp") return "{}"
    return "new System.Collections.Generic.List<" + mappedType(language, type, false) + ">()"
  }
  if (value.trim()) {
    if ((type === "Cadena" || type === "Caracter") && language !== "python") {
      const quote = language === "cpp" || language === "java" || language === "csharp" ? '"' : '"'
      return `${quote}${value.replaceAll('"', '\\"')}${quote}`
    }
    if (type === "Logico") {
      if (language === "python") return value === "true" || value === "Verdadero" || value === "1" ? "True" : "False"
      return value === "true" || value === "Verdadero" || value === "1" ? "true" : "false"
    }
    return value.trim()
  }
  const scalar = scalarType(language, type)
  if (language === "python") {
    if (scalar === "int") return "0"
    if (scalar === "float") return "0.0"
    if (scalar === "bool") return "False"
    if (scalar === "str") return '""'
    return "None"
  }
  if (language === "javascript" || language === "typescript") {
    if (scalar === "number") return "0"
    if (scalar === "boolean") return "false"
    if (scalar === "string") return '""'
    return "null"
  }
  if (language === "java") {
    if (scalar === "int" || scalar === "double") return "0"
    if (scalar === "boolean") return "false"
    if (scalar === "char") return "'\\0'"
    if (scalar === "String") return '""'
    return "null"
  }
  if (language === "cpp") {
    if (scalar === "int" || scalar === "double") return "0"
    if (scalar === "bool") return "false"
    if (scalar === "char") return "'\\0'"
    if (scalar === "std::string") return '""'
    return "{}"
  }
  if (scalar === "int" || scalar === "double") return "0"
  if (scalar === "bool") return "false"
  if (scalar === "char") return "'\\0'"
  if (scalar === "string") return '""'
  return "null"
}

function visWord(language: UmlLanguage, visibility: Visibility): string {
  if (language === "python" || language === "javascript") return ""
  if (visibility === "public") return "public"
  if (visibility === "private") return "private"
  if (visibility === "protected") return "protected"
  if (language === "csharp") return "internal"
  if (language === "java") return ""
  if (language === "cpp") return "public"
  return ""
}

function fieldName(language: UmlLanguage, name: string, visibility: Visibility): string {
  const base = ident(name, "dato")
  if (language === "python" && visibility !== "public") return `_${base}`
  if (language === "javascript" && visibility === "private") return `#${base}`
  return base
}

function collect(nodes: UmlNode[], edges: UmlEdge[]): { units: Unit[]; notes: string[] } {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const notes = nodes.filter((node) => node.kind === "note").map((node) => node.note || node.name).filter(Boolean)
  const units: Unit[] = []
  for (const node of nodes) {
    if (node.kind === "note") continue
    const name = ident(node.name, node.kind === "enum" ? "Enumeracion" : "Tipo")
    const bases: string[] = []
    const interfaces: string[] = []
    const fields: Field[] = node.attributes.map((attr) => fromAttribute(attr))
    for (const edge of edges) {
      if (edge.source !== node.id && edge.target !== node.id) continue
      const other = byId.get(edge.source === node.id ? edge.target : edge.source)
      if (!other || other.kind === "note") continue
      if (edge.kind === "generalization" && edge.source === node.id) bases.push(ident(other.name, "Base"))
      if (edge.kind === "realization" && edge.source === node.id) interfaces.push(ident(other.name, "Contrato"))
      if (
        (edge.kind === "association" || edge.kind === "directed" || edge.kind === "aggregation" || edge.kind === "composition") &&
        edge.source === node.id
      ) {
        const fieldNameGuess = edge.targetRole.trim() || other.name
        const already = fields.some(
          (field) => field.name === fieldNameGuess || field.type === other.name || field.type === ident(other.name, "Tipo"),
        )
        if (!already) {
          fields.push({
            visibility: "private",
            name: fieldNameGuess,
            type: other.name,
            many: manyOf(edge.targetMultiplicity),
            defaultValue: "",
            static: false,
            readonly: edge.kind === "composition",
          })
        }
      }
    }
    units.push({ node, name, bases, interfaces, fields })
  }
  return { units, notes }
}

function fromAttribute(attr: UmlAttribute): Field {
  return {
    visibility: attr.visibility,
    name: attr.name,
    type: attr.type,
    many: manyOf(attr.multiplicity),
    defaultValue: attr.defaultValue,
    static: attr.static,
    readonly: attr.readonly,
  }
}

function methodParams(language: UmlLanguage, method: UmlMethod): string {
  return method.params
    .map((param) => {
      const name = ident(param.name, "dato")
      const type = mappedType(language, param.type, false)
      if (language === "python") return `${name}: ${type}`
      if (language === "javascript") return name
      if (language === "typescript") return `${name}: ${type}`
      if (language === "cpp") return `${type} ${name}`
      return `${type} ${name}`
    })
    .join(", ")
}

function comment(language: UmlLanguage, text: string): string {
  if (language === "python") return `# ${text}`
  return `// ${text}`
}

function isCtor(unit: Unit, method: UmlMethod): boolean {
  if (method.ctor) return true
  return ident(method.name, "") === unit.name && !method.returnType.trim()
}

function ctorOf(unit: Unit): UmlMethod | undefined {
  return unit.node.methods.find((method) => isCtor(unit, method))
}

function compact(line: string): string {
  const indent = line.match(/^ */)?.[0] ?? ""
  return `${indent}${line.trim().replace(/[ \t]+/g, " ")}`
}

function pythonCode(units: Unit[], notes: string[]): string {
  const lines = ["from __future__ import annotations", "", "from abc import ABC, abstractmethod", "from enum import Enum", ""]
  for (const note of notes) lines.push(comment("python", note))
  if (notes.length) lines.push("")
  for (const unit of units) {
    if (unit.node.kind === "enum") {
      lines.push(`class ${unit.name}(Enum):`)
      const literals = unit.node.literals.length ? unit.node.literals : ["VALOR"]
      for (const literal of literals) {
        const key = ident(literal, "VALOR").toUpperCase()
        lines.push(`    ${key} = "${literal.trim() || key}"`)
      }
      lines.push("")
      continue
    }
    const parents = [...unit.bases, ...unit.interfaces]
    if (unit.node.kind === "abstract" && !parents.includes("ABC")) parents.unshift("ABC")
    const heritage = parents.length ? `(${parents.join(", ")})` : ""
    lines.push(`class ${unit.name}${heritage}:`)
    const ctor = ctorOf(unit)
    const fields = unit.fields
    lines.push("    def __init__(self" + (ctor ? `, ${methodParams("python", ctor)}` : "") + ") -> None:")
    if (unit.bases[0]) lines.push(`        super().__init__()`)
    if (fields.length === 0 && !unit.bases[0]) lines.push("        pass")
    for (const field of fields) {
      const name = fieldName("python", field.name, field.visibility)
      lines.push(`        self.${name}: ${mappedType("python", field.type, field.many)} = ${defaultOf("python", field.type, field.many, field.defaultValue)}`)
    }
    if (ctor) {
      for (const param of ctor.params) {
        const match = fields.find((field) => ident(field.name, "") === ident(param.name, "dato"))
        if (match) lines.push(`        self.${fieldName("python", match.name, match.visibility)} = ${ident(param.name, "dato")}`)
      }
    }
    lines.push("")
    for (const method of unit.node.methods) {
      if (isCtor(unit, method)) continue
      if (method.static) lines.push("    @staticmethod")
      if (method.abstract || unit.node.kind === "interface") lines.push("    @abstractmethod")
      const ret = mappedType("python", method.returnType || "Vacio", false)
      const args = method.static ? methodParams("python", method) : ["self", methodParams("python", method)].filter(Boolean).join(", ")
      lines.push(`    def ${ident(method.name, "operacion")}(${args}) -> ${ret === "None" ? "None" : ret}:`)
      if (method.abstract || unit.node.kind === "interface") {
        lines.push("        raise NotImplementedError")
      } else if (ret === "None") {
        lines.push("        pass")
      } else {
        lines.push(`        return ${defaultOf("python", method.returnType || "Entero", false, "")}`)
      }
      lines.push("")
    }
    if (unit.node.methods.every((method) => isCtor(unit, method)) && fields.length === 0) lines.push("    pass")
    lines.push("")
  }
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`
}

function javaLike(language: "java" | "csharp", units: Unit[], notes: string[]): string {
  const lines: string[] = []
  if (language === "csharp") lines.push("using System;", "using System.Collections.Generic;", "")
  for (const note of notes) lines.push(comment(language, note))
  if (notes.length) lines.push("")
  let publicUsed = false
  for (const unit of units) {
    const pub = language === "csharp" || !publicUsed ? "public " : ""
    publicUsed = true
    if (unit.node.kind === "enum") {
      lines.push(`${pub}enum ${unit.name} {`)
      const literals = unit.node.literals.length ? unit.node.literals : ["VALOR"]
      lines.push(`    ${literals.map((item) => ident(item, "VALOR").toUpperCase()).join(", ")}`)
      lines.push("}", "")
      continue
    }
    const kind = unit.node.kind === "interface" ? "interface" : unit.node.kind === "abstract" ? "abstract class" : "class"
    const heritage: string[] = []
    if (language === "java") {
      if (unit.node.kind === "interface") heritage.push(...unit.bases, ...unit.interfaces)
      else {
        if (unit.bases[0]) heritage.push(`extends ${unit.bases[0]}`)
        if (unit.interfaces.length) heritage.push(`implements ${unit.interfaces.join(", ")}`)
      }
    } else {
      heritage.push(...unit.bases, ...unit.interfaces)
    }
    const clause =
      language === "java"
        ? heritage.length
          ? ` ${heritage.join(" ")}`
          : ""
        : heritage.length
          ? ` : ${heritage.join(", ")}`
          : ""
    lines.push(`${pub}${kind} ${unit.name}${clause} {`)
    if (unit.node.kind !== "interface") {
      for (const field of unit.fields) {
        const vis = visWord(language, field.visibility) || (language === "java" ? "" : "private")
        const mods = [vis, field.static ? "static" : "", field.readonly ? (language === "java" ? "final" : "readonly") : ""]
          .filter(Boolean)
          .join(" ")
        const type = mappedType(language, field.type, field.many)
        const name = ident(field.name, "dato")
        lines.push(compact(`    ${mods} ${type} ${name};`))
      }
      const ctor = ctorOf(unit)
      const ctorName = unit.name
      lines.push("")
      lines.push(`    public ${ctorName}(${ctor ? methodParams(language, ctor) : ""}) {`)
      if (unit.bases[0] && language === "java") lines.push("        super();")
      if (unit.bases[0] && language === "csharp") lines.push("        // hereda de " + unit.bases[0])
      for (const field of unit.fields) {
        const name = ident(field.name, "dato")
        const fromParam = ctor?.params.find((param) => ident(param.name, "") === name)
        lines.push(`        this.${name} = ${fromParam ? name : defaultOf(language, field.type, field.many, field.defaultValue)};`)
      }
      lines.push("    }")
    }
    for (const method of unit.node.methods) {
      if (isCtor(unit, method)) continue
      const vis = unit.node.kind === "interface" ? "" : visWord(language, method.visibility) || "public"
      const abs = method.abstract || unit.node.kind === "interface"
      const mods = [vis, method.static ? "static" : "", abs && unit.node.kind !== "interface" ? "abstract" : ""].filter(Boolean).join(" ")
      const ret = mappedType(language, method.returnType || "Vacio", false)
      const signature = compact(`    ${mods} ${ret} ${ident(method.name, "operacion")}(${methodParams(language, method)})`)
      if (abs) {
        lines.push(`${signature};`)
      } else {
        lines.push(`${signature} {`)
        if (ret !== "void") lines.push(`        return ${defaultOf(language, method.returnType || "Entero", false, "")};`)
        lines.push("    }")
      }
    }
    lines.push("}", "")
  }
  return `${lines.join("\n").trim()}\n`
}

function cppCode(units: Unit[], notes: string[]): string {
  const lines = ["#include <string>", "#include <vector>", ""]
  for (const note of notes) lines.push(comment("cpp", note))
  if (notes.length) lines.push("")
  for (const unit of units) {
    if (unit.node.kind === "enum") {
      lines.push(`enum class ${unit.name} {`)
      const literals = unit.node.literals.length ? unit.node.literals : ["VALOR"]
      lines.push(`    ${literals.map((item) => ident(item, "VALOR").toUpperCase()).join(", ")}`)
      lines.push("};", "")
      continue
    }
    const parents = [...unit.bases, ...unit.interfaces]
    const heritage = parents.length ? ` : public ${parents.join(", public ")}` : ""
    lines.push(`class ${unit.name}${heritage} {`)
    if (unit.node.kind !== "interface") {
      let current: Visibility | "" = ""
      for (const field of unit.fields) {
        if (field.visibility !== current) {
          current = field.visibility
          const word = field.visibility === "package" ? "public" : field.visibility
          lines.push(`${word}:`)
        }
        const type = mappedType("cpp", field.type, field.many)
        const prefix = `${field.static ? "static " : ""}${field.readonly ? "const " : ""}`
        lines.push(`    ${prefix}${type} ${ident(field.name, "dato")};`)
      }
    }
    lines.push("public:")
    if (unit.node.kind !== "interface") {
      const ctor = ctorOf(unit)
      lines.push(`    ${unit.name}(${ctor ? methodParams("cpp", ctor) : ""}) {}`)
    }
    for (const method of unit.node.methods) {
      if (isCtor(unit, method)) continue
      const abs = method.abstract || unit.node.kind === "interface"
      const ret = mappedType("cpp", method.returnType || "Vacio", false)
      const virt = abs || unit.interfaces.length || unit.bases.length ? "virtual " : ""
      const signature = `    ${method.static ? "static " : virt}${ret} ${ident(method.name, "operacion")}(${methodParams("cpp", method)})`
      if (abs) lines.push(`${signature} = 0;`)
      else {
        lines.push(`${signature} {`)
        if (ret !== "void") lines.push(`        return ${defaultOf("cpp", method.returnType || "Entero", false, "")};`)
        lines.push("    }")
      }
    }
    if (unit.node.kind === "abstract" || unit.node.kind === "interface" || unit.bases.length) {
      lines.push(`    virtual ~${unit.name}() = default;`)
    }
    lines.push("};", "")
  }
  lines.push("int main() {", "    return 0;", "}")
  return `${lines.join("\n").trim()}\n`
}

function scriptCode(language: "javascript" | "typescript", units: Unit[], notes: string[]): string {
  const lines: string[] = []
  for (const note of notes) lines.push(comment(language, note))
  if (notes.length) lines.push("")
  for (const unit of units) {
    if (unit.node.kind === "enum") {
      if (language === "typescript") {
        lines.push(`enum ${unit.name} {`)
        const literals = unit.node.literals.length ? unit.node.literals : ["VALOR"]
        lines.push(`    ${literals.map((item) => ident(item, "VALOR").toUpperCase()).join(", ")}`)
        lines.push("}", "")
      } else {
        lines.push(`const ${unit.name} = Object.freeze({`)
        const literals = unit.node.literals.length ? unit.node.literals : ["VALOR"]
        for (const literal of literals) {
          const key = ident(literal, "VALOR").toUpperCase()
          lines.push(`    ${key}: "${literal.trim() || key}",`)
        }
        lines.push("})", "")
      }
      continue
    }
    if (unit.node.kind === "interface" && language === "typescript") {
      const heritage = unit.bases.length ? ` extends ${unit.bases.join(", ")}` : ""
      lines.push(`interface ${unit.name}${heritage} {`)
      for (const method of unit.node.methods) {
        if (isCtor(unit, method)) continue
        const ret = mappedType("typescript", method.returnType || "Vacio", false)
        lines.push(`    ${ident(method.name, "operacion")}(${methodParams("typescript", method)}): ${ret}`)
      }
      lines.push("}", "")
      continue
    }
    if (unit.node.kind === "interface") {
      lines.push(comment("javascript", `Interfaz ${unit.name}`))
    }
    const abs = unit.node.kind === "abstract" || unit.node.kind === "interface" ? (language === "typescript" ? "abstract " : "") : ""
    const heritage = unit.bases[0] ? ` extends ${unit.bases[0]}` : ""
    const impl = language === "typescript" && unit.interfaces.length ? ` implements ${unit.interfaces.join(", ")}` : ""
    lines.push(`${abs}class ${unit.name}${heritage}${impl} {`)
    if (unit.node.kind !== "interface" || language === "javascript") {
      for (const field of unit.fields) {
        const name = fieldName(language, field.name, field.visibility)
        const typed = language === "typescript" ? `: ${mappedType("typescript", field.type, field.many)}` : ""
        lines.push(`    ${field.static ? "static " : ""}${name}${typed} = ${defaultOf(language, field.type, field.many, field.defaultValue)}`)
      }
      const ctor = ctorOf(unit)
      lines.push(`    constructor(${ctor ? methodParams(language, ctor) : ""}) {`)
      if (unit.bases[0]) lines.push("        super()")
      if (ctor) {
        for (const param of ctor.params) {
          const match = unit.fields.find((field) => ident(field.name, "") === ident(param.name, "dato"))
          if (match) lines.push(`        this.${fieldName(language, match.name, match.visibility)} = ${ident(param.name, "dato")}`)
        }
      }
      lines.push("    }")
    }
    for (const method of unit.node.methods) {
      if (isCtor(unit, method)) continue
      const ret = language === "typescript" ? `: ${mappedType("typescript", method.returnType || "Vacio", false)}` : ""
      const absMethod = method.abstract || unit.node.kind === "interface"
      if (language === "typescript" && absMethod) {
        lines.push(`    abstract ${ident(method.name, "operacion")}(${methodParams(language, method)})${ret}`)
        continue
      }
      lines.push(`    ${method.static ? "static " : ""}${ident(method.name, "operacion")}(${methodParams(language, method)})${ret} {`)
      if (absMethod) lines.push('        throw new Error("Método abstracto")')
      else if ((method.returnType || "Vacio") !== "Vacio") {
        lines.push(`        return ${defaultOf(language, method.returnType || "Entero", false, "")}`)
      }
      lines.push("    }")
    }
    lines.push("}", "")
  }
  return `${lines.join("\n").trim()}\n`
}

export function translateDiagram(nodes: UmlNode[], edges: UmlEdge[]): Translation[] {
  const { units, notes } = collect(nodes, edges)
  return UML_LANGUAGES.map((language) => {
    let code = ""
    if (units.length === 0) code = comment(language, "El diagrama no tiene clases.") + "\n"
    else if (language === "python") code = pythonCode(units, notes)
    else if (language === "javascript" || language === "typescript") code = scriptCode(language, units, notes)
    else if (language === "java" || language === "csharp") code = javaLike(language, units, notes)
    else code = cppCode(units, notes)
    return {
      language,
      label: LANGUAGE_LABELS[language as ForeignLanguage],
      extension: EXTENSIONS[language],
      code,
    }
  })
}
