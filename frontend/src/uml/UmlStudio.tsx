import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from "react"

import { accessOf, api, ApiError, type Account, type ClassroomStudent, type Translation } from "../api"
import { translate, translatedMessage, useLocale, useT, type MessageKey } from "../i18n"
import { browserStorage, clamp, followPointer, readLayout, writeLayout } from "../panes"
import { TranslateDialog } from "../workbench/TranslateDialog"
import { groupNames, studentLabel, studentsIn } from "../workbench/studentGroups"
import { AccountIdentity } from "../shell/Identity"
import { Logo } from "../shell/Logo"
import { Splitter } from "../shell/Splitter"
import { LeaveSubjectButton } from "../subjects/leave"
import { downloadDiagram, downloadPdf, downloadPng, downloadSvg } from "./export"
import { vehicleExample } from "./example"
import {
  cameraToFit,
  clampScale,
  clientToWorld,
  defaultSize,
  nodeBox,
  snap,
  viewFrom,
  zoomAt,
  type Camera,
  type Point,
  type View,
} from "./geometry"
import {
  classNames,
  connectPair,
  DATA_TYPES,
  emptyAttribute,
  emptyMethod,
  emptyParam,
  placeNode,
  removeNode,
  showsMultiplicity,
  VISIBILITIES,
  type ConnectReason,
  type LinkKind,
  type NodeKind,
  type Selection,
  type UmlAttribute,
  type UmlEdge,
  type UmlMethod,
  type UmlNode,
  type Visibility,
} from "./model"
import { Glyph, LineIcon } from "./shapes"
import { createEmpty, parseDiagramFile, projectFromApi, readStore, writeStore, type UmlProject, type UmlStore } from "./store"
import { translateDiagram } from "./translate"
import { UmlCanvas } from "./UmlCanvas"
import "./uml.css"

type Tool = "move" | LinkKind
type Gesture =
  | { type: "pan"; pointerId: number; x: number; y: number; cx: number; cy: number; scale: number }
  | { type: "node"; pointerId: number; id: string; ox: number; oy: number; moved: boolean; startX: number; startY: number }

const FIGURES: NodeKind[] = ["class", "abstract", "interface", "enum", "note"]
const TOOLS: Tool[] = [
  "move",
  "association",
  "directed",
  "aggregation",
  "composition",
  "generalization",
  "realization",
  "dependency",
  "note",
]
const MULTIPLICITIES = ["1", "0..1", "0..*", "1..*", "*"] as const
const LAYOUT_KEY = "traza.uml.panes"
const DEFAULT_LAYOUT = { projects: 256, palette: 336, projectsOpen: true, paletteOpen: true }
const SAVE_MS = 800

const REASONS: Record<ConnectReason, MessageKey> = {
  same: "umlSame",
  exists: "umlExists",
  kind: "umlKind",
  generalization: "umlNeedGeneralization",
  realization: "umlNeedRealization",
  note: "umlNeedNote",
}

function figureLabel(kind: NodeKind): MessageKey {
  switch (kind) {
    case "class":
      return "umlClass"
    case "abstract":
      return "umlAbstract"
    case "interface":
      return "umlInterface"
    case "enum":
      return "umlEnum"
    case "note":
      return "umlNote"
  }
}

function toolLabel(tool: Tool): MessageKey {
  switch (tool) {
    case "move":
      return "umlMove"
    case "association":
      return "umlAssociation"
    case "directed":
      return "umlDirected"
    case "aggregation":
      return "umlAggregation"
    case "composition":
      return "umlComposition"
    case "generalization":
      return "umlGeneralization"
    case "realization":
      return "umlRealization"
    case "dependency":
      return "umlDependency"
    case "note":
      return "umlNoteLink"
  }
}

function visibilityLabel(value: Visibility): MessageKey {
  switch (value) {
    case "public":
      return "umlPublic"
    case "private":
      return "umlPrivate"
    case "protected":
      return "umlProtected"
    case "package":
      return "umlPackage"
  }
}

function emptyStore(name: string): UmlStore {
  const created = createEmpty(name)
  return { activeId: created.id, projects: [created] }
}

function storeFromApi(results: unknown[]): UmlStore | null {
  const projects = results.map(projectFromApi).filter((item): item is UmlProject => item !== null)
  if (projects.length === 0) return null
  return { activeId: projects[0].id, projects }
}

function nextName(projects: UmlProject[], base: string): string {
  const names = new Set(projects.map((project) => project.name))
  if (!names.has(base)) return base
  let index = 2
  while (names.has(`${base} ${index}`)) index += 1
  return `${base} ${index}`
}

function otherEnd(edge: UmlEdge, nodeId: string, nodes: UmlNode[]): string {
  const other = nodes.find((item) => item.id === (edge.source === nodeId ? edge.target : edge.source))
  return other?.name ?? ""
}

function TypeField({
  value,
  types,
  onChange,
}: {
  value: string
  types: string[]
  onChange: (value: string) => void
}) {
  const options = value && !types.includes(value) ? [value, ...types] : types
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((item) => (
        <option key={item} value={item}>
          {item}
        </option>
      ))}
    </select>
  )
}

function Inspector({
  node,
  edge,
  nodes,
  edges,
  types,
  nameRef,
  readOnly,
  onNode,
  onEdge,
  onDelete,
  onDeleteEdge,
}: {
  node: UmlNode | null
  edge: UmlEdge | null
  nodes: UmlNode[]
  edges: UmlEdge[]
  types: string[]
  nameRef: RefObject<HTMLInputElement | null>
  readOnly: boolean
  onNode: (id: string, patch: Partial<UmlNode>) => void
  onEdge: (id: string, patch: Partial<UmlEdge>) => void
  onDelete: () => void
  onDeleteEdge: (id: string) => void
}) {
  const t = useT()
  const links = node ? edges.filter((item) => item.source === node.id || item.target === node.id) : []
  if (readOnly && !node && !edge) {
    return (
      <div className="uml-inspector">
        <p className="note">{t("readOnlyCode")}</p>
      </div>
    )
  }

  function patchAttr(index: number, patch: Partial<UmlAttribute>) {
    if (!node) return
    onNode(node.id, { attributes: node.attributes.map((item, at) => (at === index ? { ...item, ...patch } : item)) })
  }

  function patchMethod(index: number, patch: Partial<UmlMethod>) {
    if (!node) return
    onNode(node.id, { methods: node.methods.map((item, at) => (at === index ? { ...item, ...patch } : item)) })
  }

  return (
    <fieldset className="uml-inspector" disabled={readOnly}>
      {node ? (
        <>
          <h2>{t(figureLabel(node.kind))}</h2>
          {node.kind === "note" ? (
            <label>
              {t("umlNoteText")}
              <textarea
                value={node.note}
                maxLength={240}
                onChange={(event) => onNode(node.id, { note: event.target.value, name: event.target.value.slice(0, 80) })}
              />
            </label>
          ) : (
            <>
              <label>
                {t("umlName")}
                <input
                  ref={nameRef}
                  value={node.name}
                  maxLength={80}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => onNode(node.id, { name: event.target.value })}
                />
              </label>
              <label>
                {t("umlStereotype")}
                <input
                  value={node.stereotype}
                  maxLength={40}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => onNode(node.id, { stereotype: event.target.value })}
                />
              </label>
            </>
          )}
          {node.kind === "enum" ? (
            <>
              <h2>{t("umlLiterals")}</h2>
              {node.literals.map((literal, index) => (
                <div className="uml-member" key={`${node.id}-lit-${index}`}>
                  <div className="uml-member-head">
                    <input
                      value={literal}
                      maxLength={40}
                      spellCheck={false}
                      onChange={(event) =>
                        onNode(node.id, { literals: node.literals.map((item, at) => (at === index ? event.target.value : item)) })
                      }
                    />
                    <button
                      type="button"
                      onClick={() => onNode(node.id, { literals: node.literals.filter((_, at) => at !== index) })}
                    >
                      {t("umlRemove")}
                    </button>
                  </div>
                </div>
              ))}
              <button className="uml-add" type="button" onClick={() => onNode(node.id, { literals: [...node.literals, "VALOR"] })}>
                {t("umlAddLiteral")}
              </button>
            </>
          ) : null}
          {node.kind === "class" || node.kind === "abstract" ? (
            <>
              <h2>{t("umlAttributes")}</h2>
              {node.attributes.map((attr, index) => (
                <div className="uml-member" key={attr.id}>
                  <div className="uml-member-head">
                    <strong>{attr.name || t("umlAttribute")}</strong>
                    <button type="button" onClick={() => onNode(node.id, { attributes: node.attributes.filter((item) => item.id !== attr.id) })}>
                      {t("umlRemove")}
                    </button>
                  </div>
                  <div className="uml-pair">
                    <label>
                      {t("umlVisibility")}
                      <select value={attr.visibility} onChange={(event) => patchAttr(index, { visibility: event.target.value as Visibility })}>
                        {VISIBILITIES.map((item) => (
                          <option key={item} value={item}>
                            {t(visibilityLabel(item))}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("umlName")}
                      <input value={attr.name} maxLength={40} spellCheck={false} onChange={(event) => patchAttr(index, { name: event.target.value })} />
                    </label>
                  </div>
                  <div className="uml-pair">
                    <label>
                      {t("umlType")}
                      <TypeField value={attr.type} types={types} onChange={(type) => patchAttr(index, { type })} />
                    </label>
                    <label>
                      {t("umlMultiplicity")}
                      <input
                        value={attr.multiplicity}
                        maxLength={12}
                        spellCheck={false}
                        onChange={(event) => patchAttr(index, { multiplicity: event.target.value })}
                      />
                    </label>
                  </div>
                  <label>
                    {t("umlDefault")}
                    <input
                      value={attr.defaultValue}
                      maxLength={40}
                      spellCheck={false}
                      onChange={(event) => patchAttr(index, { defaultValue: event.target.value })}
                    />
                  </label>
                  <label className="uml-check">
                    <input type="checkbox" checked={attr.static} onChange={(event) => patchAttr(index, { static: event.target.checked })} />
                    {t("umlStatic")}
                  </label>
                  <label className="uml-check">
                    <input type="checkbox" checked={attr.readonly} onChange={(event) => patchAttr(index, { readonly: event.target.checked })} />
                    {t("umlReadonly")}
                  </label>
                  <label className="uml-check">
                    <input type="checkbox" checked={attr.derived} onChange={(event) => patchAttr(index, { derived: event.target.checked })} />
                    {t("umlDerived")}
                  </label>
                </div>
              ))}
              <button className="uml-add" type="button" onClick={() => onNode(node.id, { attributes: [...node.attributes, emptyAttribute()] })}>
                {t("umlAddAttribute")}
              </button>
            </>
          ) : null}
          {node.kind !== "note" && node.kind !== "enum" ? (
            <>
              <h2>{t("umlMethods")}</h2>
              {node.methods.map((method, index) => (
                <div className="uml-member" key={method.id}>
                  <div className="uml-member-head">
                    <strong>{method.name || t("umlMethod")}</strong>
                    <button type="button" onClick={() => onNode(node.id, { methods: node.methods.filter((item) => item.id !== method.id) })}>
                      {t("umlRemove")}
                    </button>
                  </div>
                  <div className="uml-pair">
                    <label>
                      {t("umlVisibility")}
                      <select
                        value={method.visibility}
                        onChange={(event) => patchMethod(index, { visibility: event.target.value as Visibility })}
                      >
                        {VISIBILITIES.map((item) => (
                          <option key={item} value={item}>
                            {t(visibilityLabel(item))}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("umlName")}
                      <input
                        value={method.name}
                        maxLength={40}
                        spellCheck={false}
                        onChange={(event) => patchMethod(index, { name: event.target.value })}
                      />
                    </label>
                  </div>
                  {method.ctor ? null : (
                    <label>
                      {t("umlReturn")}
                      <TypeField value={method.returnType} types={types} onChange={(returnType) => patchMethod(index, { returnType })} />
                    </label>
                  )}
                  <label className="uml-check">
                    <input
                      type="checkbox"
                      checked={method.ctor}
                      onChange={(event) => patchMethod(index, { ctor: event.target.checked, abstract: event.target.checked ? false : method.abstract })}
                    />
                    {t("umlConstructor")}
                  </label>
                  <label className="uml-check">
                    <input type="checkbox" checked={method.static} onChange={(event) => patchMethod(index, { static: event.target.checked })} />
                    {t("umlStatic")}
                  </label>
                  <label className="uml-check">
                    <input
                      type="checkbox"
                      checked={method.abstract}
                      onChange={(event) => patchMethod(index, { abstract: event.target.checked, ctor: event.target.checked ? false : method.ctor })}
                    />
                    {t("umlAbstractMethod")}
                  </label>
                  <h2>{t("umlParams")}</h2>
                  {method.params.map((param, paramIndex) => (
                    <div className="uml-pair" key={param.id}>
                      <label>
                        {t("umlName")}
                        <input
                          value={param.name}
                          maxLength={40}
                          spellCheck={false}
                          onChange={(event) =>
                            patchMethod(index, {
                              params: method.params.map((item, at) => (at === paramIndex ? { ...item, name: event.target.value } : item)),
                            })
                          }
                        />
                      </label>
                      <label>
                        {t("umlType")}
                        <TypeField
                          value={param.type}
                          types={types}
                          onChange={(type) =>
                            patchMethod(index, {
                              params: method.params.map((item, at) => (at === paramIndex ? { ...item, type } : item)),
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => patchMethod(index, { params: method.params.filter((item) => item.id !== param.id) })}
                      >
                        {t("umlRemove")}
                      </button>
                    </div>
                  ))}
                  <button className="uml-add" type="button" onClick={() => patchMethod(index, { params: [...method.params, emptyParam()] })}>
                    {t("umlAddParam")}
                  </button>
                </div>
              ))}
              <button className="uml-add" type="button" onClick={() => onNode(node.id, { methods: [...node.methods, emptyMethod()] })}>
                {t("umlAddMethod")}
              </button>
            </>
          ) : null}
          {links.length > 0 ? (
            <>
              <h2>{t("umlGroupLines")}</h2>
              <ul className="uml-lines">
                {links.map((item) => (
                  <li key={item.id}>
                    <span>{otherEnd(item, node.id, nodes)}</span>
                    <button type="button" onClick={() => onDeleteEdge(item.id)}>
                      {t("umlDeleteLine")}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : null}
      {edge ? (
        <>
          <h2>{t(toolLabel(edge.kind))}</h2>
          {showsMultiplicity(edge.kind) ? (
            <>
              <div className="uml-presets">
                {MULTIPLICITIES.map((preset) => (
                  <button key={`s-${preset}`} type="button" onClick={() => onEdge(edge.id, { sourceMultiplicity: preset })}>
                    {t("umlSource")}: {preset}
                  </button>
                ))}
              </div>
              <div className="uml-pair">
                <label>
                  {t("umlSourceMultiplicity")}
                  <input
                    value={edge.sourceMultiplicity}
                    maxLength={12}
                    spellCheck={false}
                    onChange={(event) => onEdge(edge.id, { sourceMultiplicity: event.target.value.slice(0, 12) })}
                  />
                </label>
                <label>
                  {t("umlTargetMultiplicity")}
                  <input
                    value={edge.targetMultiplicity}
                    maxLength={12}
                    spellCheck={false}
                    onChange={(event) => onEdge(edge.id, { targetMultiplicity: event.target.value.slice(0, 12) })}
                  />
                </label>
              </div>
              <div className="uml-pair">
                <label>
                  {t("umlSourceRole")}
                  <input
                    value={edge.sourceRole}
                    maxLength={40}
                    spellCheck={false}
                    onChange={(event) => onEdge(edge.id, { sourceRole: event.target.value })}
                  />
                </label>
                <label>
                  {t("umlTargetRole")}
                  <input
                    value={edge.targetRole}
                    maxLength={40}
                    spellCheck={false}
                    onChange={(event) => onEdge(edge.id, { targetRole: event.target.value })}
                  />
                </label>
              </div>
            </>
          ) : null}
          {edge.kind === "association" || edge.kind === "directed" ? (
            <label>
              {t("umlLinkName")}
              <input value={edge.name} maxLength={40} spellCheck={false} onChange={(event) => onEdge(edge.id, { name: event.target.value })} />
            </label>
          ) : null}
        </>
      ) : null}
      {readOnly ? (
        <p className="note">{t("readOnlyCode")}</p>
      ) : node || edge ? (
        <button className="danger" type="button" onClick={onDelete}>
          {edge ? t("umlDeleteLine") : t("umlDelete")}
        </button>
      ) : (
        <p className="note">{t("umlHow")}</p>
      )}
    </fieldset>
  )
}

export function UmlStudio({
  account,
  onAccount,
  onOpenCommunities,
  onOpenLanguages,
  onOpenLab,
  active = true,
}: {
  account: Account
  onAccount: (account: Account) => void
  onOpenCommunities: () => void
  onOpenLanguages: () => void
  onOpenLab: () => void
  active?: boolean
}) {
  const locale = useLocale()
  const t = useT()
  const [store, setStore] = useState<UmlStore>(() => readStore(account.id) ?? emptyStore(translate(locale, "umlProjectDefault")))
  const [reviewStore, setReviewStore] = useState<UmlStore | null>(null)
  const [tool, setTool] = useState<Tool>("move")
  const [selected, setSelected] = useState<Selection | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [cursor, setCursor] = useState<Point | null>(null)
  const [notice, setNotice] = useState("")
  const [panning, setPanning] = useState(false)
  const [confirm, setConfirm] = useState<"delete" | "example" | null>(null)
  const [ghost, setGhost] = useState<{ kind: NodeKind; x: number; y: number } | null>(null)
  const [camera, setCamera] = useState<Camera>({ cx: 560, cy: 340, scale: 1 })
  const [viewport, setViewport] = useState({ width: 960, height: 640 })
  const [translateOpen, setTranslateOpen] = useState(false)
  const [translations, setTranslations] = useState<Translation[]>([])
  const [joinOpen, setJoinOpen] = useState(false)
  const [joinCode, setJoinCode] = useState("")
  const [joinError, setJoinError] = useState("")
  const [joinMessage, setJoinMessage] = useState("")
  const [projectName, setProjectName] = useState("")
  const [students, setStudents] = useState<ClassroomStudent[]>([])
  const [reviewGroup, setReviewGroup] = useState("")
  const [reviewId, setReviewId] = useState<number | null>(null)
  const [reviewedStudent, setReviewedStudent] = useState<ClassroomStudent | null>(null)
  const layout = readLayout(browserStorage(), LAYOUT_KEY, DEFAULT_LAYOUT)
  const [projectsOpen, setProjectsOpen] = useState(layout.projectsOpen)
  const [paletteOpen, setPaletteOpen] = useState(layout.paletteOpen)
  const [projectsWidth, setProjectsWidth] = useState(layout.projects)
  const [paletteWidth, setPaletteWidth] = useState(layout.palette)
  const stageRef = useRef<HTMLDivElement>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const joinRef = useRef<HTMLDivElement>(null)
  const saveTimer = useRef<number>(0)
  const remoteRef = useRef(false)
  const access = accessOf(account)
  const reviewing = reviewId !== null
  const reviewIdRef = useRef<number | null>(null)
  reviewIdRef.current = reviewId
  const seeStudents = account.role === "teacher" && access.features.communities === true
  const nameRef = useRef<HTMLInputElement>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const chooseRef = useRef<(id: string) => void>(() => undefined)
  const pointRef = useRef<(clientX: number, clientY: number) => Point | null>(() => null)
  const cameraRef = useRef(camera)
  const toolRef = useRef(tool)
  const pendingRef = useRef(pendingId)

  const shown = reviewing ? (reviewStore ?? { activeId: "", projects: [] }) : store
  const project = shown.projects.find((item) => item.id === shown.activeId) ?? shown.projects[0] ?? createEmpty(t("umlProjectDefault"))
  const view: View = viewFrom(camera, viewport.width, viewport.height)
  const viewRef = useRef(view)
  const projectRef = useRef(project)
  viewRef.current = view
  projectRef.current = project
  cameraRef.current = camera
  toolRef.current = tool
  pendingRef.current = pendingId

  function pointFromClient(clientX: number, clientY: number): Point | null {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return null
    return clientToWorld(rect, viewRef.current, clientX, clientY)
  }
  pointRef.current = pointFromClient

  function updateProject(change: (current: UmlProject) => UmlProject) {
    if (reviewing) return
    setStore((current) => ({
      ...current,
      projects: current.projects.map((item) => (item.id === current.activeId ? change(item) : item)),
    }))
  }

  function fit(nodes: UmlNode[]) {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width < 20 || rect.height < 20) return
    setCamera(cameraToFit(nodes, rect.width, rect.height))
  }

  chooseRef.current = (id: string) => {
    const toolNow = toolRef.current
    if (toolNow === "move") return
    const currentPending = pendingRef.current
    if (!currentPending) {
      setPendingId(id)
      return
    }
    if (currentPending === id) {
      setPendingId(null)
      setCursor(null)
      return
    }
    const result = connectPair(projectRef.current.nodes, projectRef.current.edges, currentPending, id, toolNow)
    if (!result.ok) {
      setNotice(t(REASONS[result.reason]))
      return
    }
    updateProject((current) => ({ ...current, nodes: result.nodes, edges: result.edges }))
    setSelected(result.select)
    setPendingId(null)
    setCursor(null)
    setNotice("")
  }

  useEffect(() => {
    writeStore(account.id, store)
  }, [account.id, store])

  useEffect(() => {
    writeLayout(browserStorage(), LAYOUT_KEY, {
      projects: projectsWidth,
      palette: paletteWidth,
      projectsOpen,
      paletteOpen,
    })
  }, [projectsWidth, paletteWidth, projectsOpen, paletteOpen])

  useEffect(() => {
    let cancelled = false
    async function loadOwn() {
      try {
        const listed = await api.classDiagrams()
        if (cancelled) return
        let next = storeFromApi(listed.results)
        if (!next) {
          const local = readStore(account.id)
          if (local) {
            const uploaded: UmlProject[] = []
            for (const item of local.projects) {
              try {
                const created = await api.createClassDiagram(item.name || translate(locale, "umlProjectDefault"), {
                  nodes: item.nodes,
                  edges: item.edges,
                })
                const parsed = projectFromApi(created)
                if (parsed) uploaded.push(parsed)
              } catch {
                /* Si el nombre ya existe o la cuenta no admite otro, se sigue con los que sí entraron. */
              }
            }
            if (uploaded.length > 0) next = { activeId: uploaded[0].id, projects: uploaded }
          }
        }
        if (!next) {
          const created = await api.createClassDiagram(translate(locale, "umlProjectDefault"), { nodes: [], edges: [] })
          const parsed = projectFromApi(created)
          if (parsed) next = { activeId: parsed.id, projects: [parsed] }
        }
        if (!cancelled && next) {
          setStore(next)
          remoteRef.current = true
        }
      } catch {
        remoteRef.current = false
      }
    }
    void loadOwn()
    return () => {
      cancelled = true
    }
  }, [account.id, locale])

  useEffect(() => {
    if (!seeStudents || !active) return
    let alive = true
    void api
      .classroomStudents()
      .then((page) => {
        if (!alive) return
        setStudents(page.results)
        const current = reviewIdRef.current
        if (current !== null && !page.results.some((item) => item.id === current)) openReview(null)
      })
      .catch(() => {
        if (alive) setStudents([])
      })
    return () => {
      alive = false
    }
  }, [seeStudents, active])

  useEffect(() => {
    if (reviewing || !remoteRef.current) return
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const current = store.projects.find((item) => item.id === store.activeId)
      if (!current) return
      void api
        .saveClassDiagram(current.id, { name: current.name.trim() || translate(locale, "umlProjectDefault"), nodes: current.nodes, edges: current.edges })
        .catch((caught: unknown) => {
          setNotice(caught instanceof ApiError ? translatedMessage(caught.message) : translate(locale, "umlSaveFailed"))
        })
    }, SAVE_MS)
    return () => window.clearTimeout(saveTimer.current)
  }, [store, reviewing, locale])

  useEffect(() => {
    if (!joinOpen) return
    function onPointer(event: PointerEvent) {
      if (joinRef.current?.contains(event.target as Node)) return
      setJoinOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setJoinOpen(false)
    }
    window.addEventListener("pointerdown", onPointer)
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("pointerdown", onPointer)
      window.removeEventListener("keydown", onKey)
    }
  }, [joinOpen])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(""), 4600)
    return () => window.clearTimeout(timer)
  }, [notice])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const measure = () => {
      const rect = canvas.getBoundingClientRect()
      const width = Math.max(1, Math.round(rect.width))
      const height = Math.max(1, Math.round(rect.height))
      setViewport((current) => (current.width === width && current.height === height ? current : { width, height }))
    }
    measure()
    if (projectRef.current.nodes.length > 0) {
      const rect = canvas.getBoundingClientRect()
      if (rect.width > 20 && rect.height > 20) setCamera(cameraToFit(projectRef.current.nodes, rect.width, rect.height))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08
      setCamera((current) => zoomAt(current, rect, event.clientX, event.clientY, factor))
    }
    canvas.addEventListener("wheel", onWheel, { passive: false })
    return () => canvas.removeEventListener("wheel", onWheel)
  }, [])

  useEffect(() => {
    function onMove(event: PointerEvent) {
      const gesture = gestureRef.current
      if (gesture && event.pointerId === gesture.pointerId) {
        if (gesture.type === "pan") {
          const dx = (event.clientX - gesture.x) / gesture.scale
          const dy = (event.clientY - gesture.y) / gesture.scale
          setCamera((current) => ({ ...current, cx: gesture.cx - dx, cy: gesture.cy - dy }))
          return
        }
        if (!gesture.moved && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return
        gesture.moved = true
        const world = pointRef.current(event.clientX, event.clientY)
        if (!world) return
        const x = snap(world.x - gesture.ox)
        const y = snap(world.y - gesture.oy)
        const nodeId = gesture.id
        if (reviewing) return
        setStore((current) => ({
          ...current,
          projects: current.projects.map((item) =>
            item.id !== current.activeId
              ? item
              : { ...item, nodes: item.nodes.map((node) => (node.id === nodeId ? { ...node, x, y } : node)) },
          ),
        }))
        return
      }
      if (pendingRef.current) {
        const world = pointRef.current(event.clientX, event.clientY)
        if (world) setCursor(world)
      }
    }
    function onUp(event: PointerEvent) {
      const gesture = gestureRef.current
      if (!gesture || event.pointerId !== gesture.pointerId) return
      gestureRef.current = null
      setPanning(false)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    return () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
  }, [])

  function place(kind: NodeKind, x: number, y: number) {
    if (reviewing) return
    const name = t(figureLabel(kind))
    const size = defaultSize(kind)
    const node = placeNode(kind, x, y, name, size)
    const box = nodeBox(node)
    const placed = { ...node, x: snap(x - box.w / 2), y: snap(y - box.h / 2) }
    updateProject((current) => ({ ...current, nodes: [...current.nodes, placed] }))
    setSelected({ type: "node", id: placed.id })
    setPendingId(null)
    setCursor(null)
  }

  function onFigurePointerDown(event: ReactPointerEvent<HTMLButtonElement>, kind: NodeKind) {
    if (reviewing || event.button !== 0) return
    event.preventDefault()
    const pointerId = event.pointerId
    const startX = event.clientX
    const startY = event.clientY
    let dragging = false
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return
      dragging = true
      setGhost({ kind, x: ev.clientX, y: ev.clientY })
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      setGhost(null)
      if (!dragging) {
        const current = viewRef.current
        const stagger = (projectRef.current.nodes.length % 6) * 18
        place(kind, current.x + current.w / 2 + stagger, current.y + current.h / 2 + stagger)
        return
      }
      const canvas = canvasRef.current
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const inside = ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom
      if (!inside) return
      const world = clientToWorld(rect, viewRef.current, ev.clientX, ev.clientY)
      place(kind, world.x, world.y)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  function onNodePointerDown(event: ReactPointerEvent, id: string) {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    stageRef.current?.focus()
    setSelected({ type: "node", id })
    if (toolRef.current !== "move") {
      chooseRef.current(id)
      return
    }
    const world = pointRef.current(event.clientX, event.clientY)
    const node = projectRef.current.nodes.find((item) => item.id === id)
    if (!world || !node) return
    gestureRef.current = {
      type: "node",
      pointerId: event.pointerId,
      id,
      ox: world.x - node.x,
      oy: world.y - node.y,
      moved: false,
      startX: event.clientX,
      startY: event.clientY,
    }
  }

  function onEdgePointerDown(event: ReactPointerEvent, id: string) {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    stageRef.current?.focus()
    setSelected({ type: "edge", id })
    setPendingId(null)
    setCursor(null)
  }

  function onBackgroundPointerDown(event: ReactPointerEvent) {
    if (event.button !== 0) return
    event.preventDefault()
    stageRef.current?.focus()
    setSelected(null)
    if (toolRef.current !== "move") {
      setPendingId(null)
      setCursor(null)
      return
    }
    const current = cameraRef.current
    setPanning(true)
    gestureRef.current = {
      type: "pan",
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      cx: current.cx,
      cy: current.cy,
      scale: current.scale,
    }
  }

  function deleteEdge(id: string) {
    updateProject((current) => ({ ...current, edges: current.edges.filter((edge) => edge.id !== id) }))
    setSelected((current) => (current?.type === "edge" && current.id === id ? null : current))
    setPendingId(null)
    setCursor(null)
  }

  function removeSelected() {
    if (!selected) return
    if (selected.type === "node") {
      const id = selected.id
      updateProject((current) => ({ ...current, ...removeNode(current.nodes, current.edges, id) }))
      setSelected(null)
      setPendingId(null)
      setCursor(null)
      return
    }
    deleteEdge(selected.id)
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const target = event.target
    if (target instanceof HTMLElement && target.closest("input, textarea, select")) return
    if (event.key === "Escape") {
      setPendingId(null)
      setCursor(null)
      setNotice("")
      setConfirm(null)
      if (tool !== "move") setTool("move")
      else setSelected(null)
      return
    }
    if ((event.key === "Delete" || event.key === "Backspace") && selected && !reviewing) {
      event.preventDefault()
      removeSelected()
    }
  }

  function loadExample() {
    if (reviewing) return
    const sample = vehicleExample()
    updateProject((current) => ({ ...current, nodes: sample.nodes, edges: sample.edges }))
    setConfirm(null)
    setSelected(null)
    setPendingId(null)
    setCursor(null)
    setNotice("")
    requestAnimationFrame(() => fit(sample.nodes))
  }

  function canvasSvg(): SVGSVGElement | null {
    const svg = canvasRef.current?.querySelector("svg")
    return svg instanceof SVGSVGElement ? svg : null
  }

  async function exportDiagram(kind: "json" | "svg" | "png" | "pdf") {
    try {
      if (kind === "json") {
        await downloadDiagram(project)
        return
      }
      const svg = canvasSvg()
      if (!svg) throw new Error("svg")
      if (kind === "svg") await downloadSvg(svg, project)
      else if (kind === "png") await downloadPng(svg, project)
      else await downloadPdf(svg, project)
    } catch {
      setNotice(t("umlExportFailed"))
    }
  }

  async function openDiagram(file: File | undefined) {
    if (!file || reviewing) return
    try {
      const parsed = parseDiagramFile(JSON.parse(await file.text()))
      if (!parsed) {
        setNotice(t("umlOpenFailed"))
        return
      }
      const name = parsed.name.trim() || t("umlProjectDefault")
      if (project.nodes.length === 0 && project.edges.length === 0) {
        updateProject((current) => ({ ...current, name, nodes: parsed.nodes, edges: parsed.edges }))
      } else {
        const created = await api.createClassDiagram(nextName(store.projects, name), {
          nodes: parsed.nodes,
          edges: parsed.edges,
        })
        const next = projectFromApi(created)
        if (!next) {
          setNotice(t("umlOpenFailed"))
          return
        }
        setStore((current) => ({ activeId: next.id, projects: [...current.projects, next] }))
      }
      setSelected(null)
      setPendingId(null)
      setCursor(null)
      setTool("move")
      setNotice("")
      requestAnimationFrame(() => fit(parsed.nodes))
    } catch {
      setNotice(t("umlOpenFailed"))
    }
  }

  function openTranslate() {
    setTranslations(translateDiagram(project.nodes, project.edges))
    setTranslateOpen(true)
  }

  function deleteActive() {
    if (reviewing) return
    const current = store.projects.find((item) => item.id === store.activeId)
    const base = t("umlProjectDefault")
    void (async () => {
      if (current) {
        try {
          await api.deleteClassDiagram(current.id)
        } catch (caught: unknown) {
          setNotice(caught instanceof ApiError ? translatedMessage(caught.message) : t("umlSaveFailed"))
          return
        }
      }
      const remaining = store.projects.filter((item) => item.id !== store.activeId)
      if (remaining.length === 0) {
        try {
          const created = await api.createClassDiagram(base, { nodes: [], edges: [] })
          const parsed = projectFromApi(created) ?? createEmpty(base)
          setStore({ activeId: parsed.id, projects: [parsed] })
        } catch {
          const fresh = createEmpty(base)
          setStore({ activeId: fresh.id, projects: [fresh] })
        }
      } else {
        setStore({ activeId: remaining[0].id, projects: remaining })
      }
      setConfirm(null)
      setSelected(null)
      setPendingId(null)
      setCursor(null)
      setNotice("")
    })()
  }

  async function createNamedProject(event: { preventDefault: () => void }) {
    event.preventDefault()
    if (reviewing) return
    const name = projectName.trim() || nextName(store.projects, t("umlProjectDefault"))
    try {
      const created = await api.createClassDiagram(name, { nodes: [], edges: [] })
      const parsed = projectFromApi(created)
      if (!parsed) return
      setStore((current) => ({ activeId: parsed.id, projects: [...current.projects, parsed] }))
      setProjectName("")
      setSelected(null)
      setPendingId(null)
      setCursor(null)
      setTool("move")
    } catch (caught: unknown) {
      setNotice(caught instanceof ApiError ? translatedMessage(caught.message) : t("umlSaveFailed"))
    }
  }

  function chooseProject(id: string) {
    const source = reviewing ? (reviewStore ?? { activeId: "", projects: [] }) : store
    const next = source.projects.find((item) => item.id === id)
    if (reviewing) setReviewStore((current) => (current ? { ...current, activeId: id } : current))
    else setStore((current) => ({ ...current, activeId: id }))
    setSelected(null)
    setPendingId(null)
    setCursor(null)
    setTool("move")
    if (next) requestAnimationFrame(() => fit(next.nodes))
  }

  function openReview(next: number | null) {
    setReviewId(next)
    setSelected(null)
    setPendingId(null)
    setCursor(null)
    setConfirm(null)
    if (next == null) {
      setReviewedStudent(null)
      setReviewStore(null)
      return
    }
    const student = students.find((item) => item.id === next) ?? null
    setReviewedStudent(student)
    setReviewStore({ activeId: "", projects: [] })
    void api
      .studentClassDiagrams(next)
      .then((work) => {
        const loaded = storeFromApi(work.diagrams) ?? { activeId: "", projects: [] }
        setReviewStore(loaded)
        const first = loaded.projects[0]
        if (first) requestAnimationFrame(() => fit(first.nodes))
      })
      .catch((caught: unknown) => {
        setNotice(caught instanceof ApiError ? translatedMessage(caught.message) : t("umlOpenFailed"))
        setReviewStore({ activeId: "", projects: [] })
      })
  }

  function paneLimit(kind: "projects" | "palette") {
    const box = workspaceRef.current?.getBoundingClientRect()
    const min = kind === "projects" ? 168 : 200
    if (!box) return { min, max: kind === "projects" ? 560 : 720 }
    const other = kind === "projects" ? (paletteOpen ? paletteWidth : 56) : projectsOpen ? projectsWidth : 56
    const max = Math.max(min, Math.round(box.width - other - 280 - 12))
    return { min, max }
  }

  function setPane(kind: "projects" | "palette", next: number) {
    const { min, max } = paneLimit(kind)
    if (kind === "projects") setProjectsWidth(clamp(next, min, max))
    else setPaletteWidth(clamp(next, min, max))
  }

  function dragPane(kind: "projects" | "palette", event: ReactPointerEvent<HTMLElement>) {
    const workspace = workspaceRef.current
    if (!workspace) return
    followPointer(event, "x", (position) => {
      const box = workspace.getBoundingClientRect()
      setPane(kind, kind === "projects" ? position - box.left : box.right - position)
    })
  }

  function paneSplitter(kind: "projects" | "palette", label: string, value: number) {
    const { min, max } = paneLimit(kind)
    return (
      <Splitter
        axis="x"
        label={label}
        value={value}
        min={min}
        max={max}
        onPointerDown={(event) => dragPane(kind, event)}
        onStep={(delta) => setPane(kind, kind === "projects" ? value + delta : value - delta)}
      />
    )
  }

  const selectedNode = selected?.type === "node" ? project.nodes.find((node) => node.id === selected.id) ?? null : null
  const selectedEdge = selected?.type === "edge" ? project.edges.find((edge) => edge.id === selected.id) ?? null : null
  const linking = tool !== "move"
  const firstHint =
    tool === "generalization"
      ? t("umlLinkChild")
      : tool === "realization"
        ? t("umlLinkImplementer")
        : tool === "composition" || tool === "aggregation"
          ? t("umlLinkWhole")
          : t("umlLinkFirst")
  const secondHint =
    tool === "generalization"
      ? t("umlLinkParent")
      : tool === "realization"
        ? t("umlLinkInterface")
        : tool === "composition" || tool === "aggregation"
          ? t("umlLinkPart")
          : t("umlLinkSecond")
  const status = notice || (linking && pendingId ? secondHint : "") || (linking ? firstHint : "")
  const mode = panning ? "is-panning" : tool === "move" ? "is-move" : "is-link"
  const types = [...new Set([...DATA_TYPES, ...classNames(project.nodes)])]
  const shownGroup = reviewedStudent && !reviewedStudent.communities.includes(reviewGroup)
    ? reviewedStudent.communities[0] ?? ""
    : students.some((item) => item.communities.includes(reviewGroup)) ? reviewGroup : ""
  const groupStudents = shownGroup ? studentsIn(students, shownGroup) : []
  const listed = shown.projects

  return (
    <div className="shell uml-shell" ref={stageRef} tabIndex={-1} onKeyDown={onKeyDown}>
      <header className="topbar topbar-editor">
        <div className="brand">
          <h1>
            <Logo />
          </h1>
          <AccountIdentity account={account} onAccount={onAccount} stats="days" />
        </div>
        <div className="actions">
          {account.role === "student" || account.role === "teacher" ? (
            <div className="functions" ref={joinRef}>
              <button
                className="top-action"
                type="button"
                aria-expanded={joinOpen}
                onClick={() => {
                  setJoinError("")
                  setJoinMessage("")
                  setJoinOpen((open) => !open)
                }}
              >
                {t("joinCommunity")}
              </button>
              {joinOpen ? (
                <form
                  className="functions-menu"
                  role="dialog"
                  aria-label={t("joinCommunityTitle")}
                  onSubmit={(event) => {
                    event.preventDefault()
                    setJoinError("")
                    setJoinMessage("")
                    void api
                      .joinCommunity(joinCode.trim())
                      .then((joined) => {
                        setJoinMessage(t("joinedCommunity", { name: joined.name }))
                        setJoinCode("")
                      })
                      .catch((caught: unknown) => {
                        setJoinError(caught instanceof ApiError ? translatedMessage(caught.message) : t("joinFailed"))
                      })
                  }}
                >
                  <h2>{t("joinCommunityTitle")}</h2>
                  <p className="note">{t("joinCommunityNote")}</p>
                  <label>
                    {t("joinCode")}
                    <input
                      value={joinCode}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={12}
                      onChange={(event) => setJoinCode(event.target.value)}
                      required
                    />
                  </label>
                  {joinMessage ? <p className="note">{joinMessage}</p> : null}
                  {joinError ? <p className="error">{joinError}</p> : null}
                  <button className="primary" type="submit">
                    {t("joinCommunity")}
                  </button>
                </form>
              ) : null}
            </div>
          ) : null}
          {account.role === "teacher" && access.features.communities === true ? (
            <button
              className="top-action"
              type="button"
              onClick={() => {
                setJoinOpen(false)
                onOpenCommunities()
              }}
            >
              {t("communities")}
            </button>
          ) : null}
          <button
            className="top-action"
            type="button"
            onClick={() => {
              setJoinOpen(false)
              onOpenLanguages()
            }}
          >
            {t("foreignOpen")}
          </button>
          {accessOf(account).features.lab === true ? (
            <button
              className="top-action"
              type="button"
              onClick={() => {
                setJoinOpen(false)
                onOpenLab()
              }}
            >
              {t("lab")}
            </button>
          ) : null}
          <LeaveSubjectButton />
        </div>
      </header>
      <div
        className={[
          "uml-workspace",
          projectsOpen ? "" : "projects-hidden",
          paletteOpen ? "" : "palette-hidden",
        ]
          .filter(Boolean)
          .join(" ")}
        ref={workspaceRef}
        style={
          {
            "--projects-width": `${projectsWidth}px`,
            "--palette-width": `${paletteWidth}px`,
          } as CSSProperties
        }
      >
        <aside className="sidebar" id="uml-proyectos">
          <div className="sidebar-head">
            <h2>{t("projects")}</h2>
            <button
              type="button"
              className="fold"
              aria-expanded={projectsOpen}
              aria-controls="uml-proyectos-contenido"
              aria-label={projectsOpen ? t("hideProjects") : t("showProjects")}
              title={projectsOpen ? t("hideProjects") : t("showProjects")}
              onClick={() => setProjectsOpen((open) => !open)}
            >
              {projectsOpen ? "−" : "+"}
            </button>
          </div>
          <div className="sidebar-body" id="uml-proyectos-contenido">
            {seeStudents ? (
              <div className="student-review">
                <h2>{t("studentWork")}</h2>
                {students.length === 0 ? (
                  <p className="note">{t("studentWorkEmpty")}</p>
                ) : (
                  <>
                    <label>
                      {t("reviewGroup")}
                      <select
                        value={shownGroup}
                        onChange={(event) => {
                          const value = event.target.value
                          setReviewGroup(value)
                          if (reviewedStudent && !reviewedStudent.communities.includes(value)) openReview(null)
                        }}
                      >
                        <option value="">{t("myProjects")}</option>
                        {groupNames(students).map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("reviewStudent")}
                      <select
                        value={reviewId ?? ""}
                        disabled={!shownGroup}
                        onChange={(event) => {
                          const value = event.target.value
                          openReview(value ? Number(value) : null)
                        }}
                      >
                        <option value="">{shownGroup ? t("pickStudent") : t("pickGroupFirst")}</option>
                        {groupStudents.map((student) => (
                          <option key={student.id} value={student.id}>
                            {studentLabel(student, groupStudents)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {reviewing && reviewedStudent ? (
                  <p className="note">{t("umlStudentWorkNote", { name: reviewedStudent.display_name })}</p>
                ) : null}
                {reviewing && listed.length === 0 ? <p className="note">{t("umlNoStudentDiagrams")}</p> : null}
              </div>
            ) : null}
            <ul>
              {listed.map((item) => (
                <li key={item.id} className="name-row">
                  <button
                    type="button"
                    aria-current={item.id === project.id ? "page" : undefined}
                    onClick={() => chooseProject(item.id)}
                  >
                    {item.name || t("umlProjectDefault")}
                  </button>
                  <button
                    type="button"
                    className="mini"
                    aria-label={t("downloadNamed", { name: item.name || t("umlProjectDefault") })}
                    title={t("download")}
                    onClick={() => {
                      chooseProject(item.id)
                      void downloadDiagram(item)
                    }}
                  >
                    ↓
                  </button>
                  {!reviewing ? (
                    <button
                      type="button"
                      className="mini"
                      aria-label={t("removeNamed", { name: item.name || t("umlProjectDefault") })}
                      title={t("remove")}
                      onClick={() => {
                        chooseProject(item.id)
                        setConfirm("delete")
                      }}
                    >
                      ×
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {!reviewing ? (
              <form onSubmit={(event) => void createNamedProject(event)}>
                <label>
                  {t("newProject")}
                  <input value={projectName} onChange={(event) => setProjectName(event.target.value)} />
                </label>
                <button type="submit">{t("createProject")}</button>
              </form>
            ) : null}
            {!reviewing ? (
              <button type="button" onClick={() => fileRef.current?.click()}>
                {t("umlOpen")}
              </button>
            ) : null}
            <p className="note">{t("umlSavedLocal")}</p>
          </div>
        </aside>
        {projectsOpen ? paneSplitter("projects", t("adjustProjects"), projectsWidth) : null}
        <section className="uml-stage">
          <div className="toolbar" role="toolbar" aria-label={t("umlClassDiagram")}>
            <div className="tool-group">
              <button type="button" onClick={openTranslate}>
                {t("translate")}
              </button>
              {!reviewing ? (
                <button
                  type="button"
                  onClick={() => {
                    if (project.nodes.length === 0) loadExample()
                    else setConfirm("example")
                  }}
                >
                  {t("umlExample")}
                </button>
              ) : null}
              {!reviewing ? (
                <button type="button" onClick={() => fileRef.current?.click()}>
                  {t("umlOpen")}
                </button>
              ) : null}
              <button type="button" onClick={() => void exportDiagram("json")}>
                {t("umlDownload")}
              </button>
            </div>
            {confirm ? (
              <div className="uml-confirm">
                <span>{confirm === "delete" ? t("umlConfirmDelete") : t("umlConfirmExample")}</span>
                <button type="button" className="primary" onClick={confirm === "delete" ? deleteActive : loadExample}>
                  {confirm === "delete" ? t("umlDelete") : t("umlExample")}
                </button>
                <button type="button" onClick={() => setConfirm(null)}>
                  {t("umlCancel")}
                </button>
              </div>
            ) : (
              <input
                aria-label={t("umlProject")}
                value={project.name}
                maxLength={80}
                spellCheck={false}
                readOnly={reviewing}
                onChange={(event) => updateProject((current) => ({ ...current, name: event.target.value }))}
                onBlur={(event) => {
                  if (!event.target.value.trim()) updateProject((current) => ({ ...current, name: t("umlProjectDefault") }))
                }}
              />
            )}
          </div>
          <input
            ref={fileRef}
            className="uml-file"
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              void openDiagram(event.target.files?.[0])
              event.target.value = ""
            }}
          />
        <div className={`uml-canvas-wrap ${mode}`}>
          <div className="uml-zoom">
            <button type="button" aria-label={t("umlZoomIn")} onClick={() => setCamera((current) => ({ ...current, scale: clampScale(current.scale * 1.12) }))}>
              +
            </button>
            <button type="button" aria-label={t("umlZoomOut")} onClick={() => setCamera((current) => ({ ...current, scale: clampScale(current.scale / 1.12) }))}>
              −
            </button>
            <button type="button" aria-label={t("umlFit")} onClick={() => fit(project.nodes)}>
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                <path d="M2 5V2h3M9 2h3v3M12 9v3H9M5 12H2V9" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            </button>
          </div>
          <div className="uml-canvas-host" ref={canvasRef}>
            <UmlCanvas
              nodes={project.nodes}
              edges={project.edges}
              view={view}
              selectedId={selected?.id ?? null}
              pendingId={pendingId}
              cursor={cursor}
              emptyLabel={t("umlEmpty")}
              canvasLabel={t("umlCanvas")}
              deleteLineLabel={t("umlDeleteLine")}
              onBackgroundPointerDown={onBackgroundPointerDown}
              onNodePointerDown={onNodePointerDown}
              onNodeDoubleClick={(id) => {
                setSelected({ type: "node", id })
                setTool("move")
                setPendingId(null)
                requestAnimationFrame(() => nameRef.current?.focus())
              }}
              onEdgePointerDown={onEdgePointerDown}
              onDeleteEdge={reviewing ? () => undefined : deleteEdge}
            />
          </div>
          {status ? <p className={notice ? "uml-status is-error" : "uml-status"} role="status">{status}</p> : null}
        </div>
        </section>
        {paletteOpen ? paneSplitter("palette", t("umlAdjustPalette"), paletteWidth) : null}
        <aside className="uml-palette" aria-label={t("umlPalette")}>
          <div className="diagram-toolbar">
            <div className="diagram-title">
              <h2>{t("umlClassDiagram")}</h2>
              <button
                type="button"
                className="fold"
                aria-expanded={paletteOpen}
                aria-label={paletteOpen ? t("umlHidePalette") : t("umlShowPalette")}
                title={paletteOpen ? t("umlHidePalette") : t("umlShowPalette")}
                onClick={() => setPaletteOpen((open) => !open)}
              >
                {paletteOpen ? "−" : "+"}
              </button>
            </div>
            {paletteOpen ? (
              <>
                {!reviewing ? (
                  <button type="button" onClick={() => fileRef.current?.click()}>
                    {t("umlOpen")}
                  </button>
                ) : null}
                <button type="button" onClick={() => void exportDiagram("json")}>
                  {t("umlDownload")}
                </button>
                {!reviewing ? (
                  <button type="button" onClick={() => void createNamedProject({ preventDefault() {} })}>
                    {t("createProject")}
                  </button>
                ) : null}
                <button type="button" onClick={() => void exportDiagram("svg")}>
                  SVG
                </button>
                <button type="button" onClick={() => void exportDiagram("png")}>
                  PNG
                </button>
                <button type="button" onClick={() => void exportDiagram("pdf")}>
                  PDF
                </button>
                <button type="button" onClick={() => window.print()}>
                  {t("print")}
                </button>
              </>
            ) : null}
          </div>
          {paletteOpen ? (
            <>
          <div className="uml-palette-scroll">
            <section>
              <h2>{t("umlGroupLines")}</h2>
              <div className="uml-tools">
                {TOOLS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="uml-tool"
                    aria-pressed={tool === item}
                    disabled={reviewing && item !== "move"}
                    onClick={() => {
                      setTool(item)
                      setPendingId(null)
                      setCursor(null)
                    }}
                  >
                    <LineIcon tool={item} />
                    {t(toolLabel(item))}
                  </button>
                ))}
              </div>
            </section>
            <section>
              <h2>{t("umlGroupFigures")}</h2>
              <div className="uml-figures">
                {FIGURES.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className="uml-figure"
                    disabled={reviewing}
                    onPointerDown={(event) => onFigurePointerDown(event, kind)}
                  >
                    <Glyph kind={kind} />
                    {t(figureLabel(kind))}
                  </button>
                ))}
              </div>
            </section>
            <p className="note">{t("umlStandard")}</p>
          </div>
          <Inspector
            node={selectedNode}
            edge={selectedEdge}
            nodes={project.nodes}
            edges={project.edges}
            types={types}
            nameRef={nameRef}
            readOnly={reviewing}
            onNode={(id, patch) =>
              updateProject((current) => ({
                ...current,
                nodes: current.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
              }))
            }
            onEdge={(id, patch) =>
              updateProject((current) => ({
                ...current,
                edges: current.edges.map((edge) => (edge.id === id ? { ...edge, ...patch } : edge)),
              }))
            }
            onDelete={removeSelected}
            onDeleteEdge={deleteEdge}
          />
            </>
          ) : null}
        </aside>
      </div>
      {ghost ? (
        <div className="uml-ghost" style={{ left: ghost.x, top: ghost.y }}>
          <Glyph kind={ghost.kind} />
        </div>
      ) : null}
      {translateOpen ? (
        <TranslateDialog
          translations={translations}
          diagnostics={[]}
          busy={false}
          failure=""
          filename={project.name || t("umlProjectDefault")}
          title={t("umlTranslateTitle")}
          note={t("umlTranslateNote")}
          onClose={() => setTranslateOpen(false)}
        />
      ) : null}
    </div>
  )
}
