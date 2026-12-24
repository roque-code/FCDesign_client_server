import { useEffect, useRef, useState } from "react"

import { ApiError, api, type ClassroomStudent } from "../api"
import { translate, translatedMessage, useLocale, useT } from "../i18n"
import { groupNames, studentLabel, studentsIn } from "../workbench/studentGroups"
import { cameraToFit, viewFrom } from "./geometry"
import { projectFromApi } from "./store"
import { UmlCanvas } from "./UmlCanvas"
import type { UmlProject } from "./store"
import "./uml.css"

const ignore = () => undefined

export function DiagramPeek({ students, seeStudents }: { students: ClassroomStudent[]; seeStudents: boolean }) {
  const locale = useLocale()
  const t = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const [group, setGroup] = useState("")
  const [studentId, setStudentId] = useState<number | null>(null)
  const [diagrams, setDiagrams] = useState<UmlProject[] | null>(null)
  const [diagramId, setDiagramId] = useState("")
  const [note, setNote] = useState("")
  const [size, setSize] = useState({ width: 320, height: 240 })
  const waitingStudent = seeStudents && group !== "" && studentId === null
  const groupStudents = studentsIn(students, group)
  const diagram = diagrams?.find((item) => item.id === diagramId) ?? null

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const measure = () => {
      const box = host.getBoundingClientRect()
      setSize({ width: Math.max(160, box.width), height: Math.max(140, box.height) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [diagram?.id])

  useEffect(() => {
    setDiagrams(null)
    setDiagramId("")
    setNote("")
    if (waitingStudent) return
    let active = true
    const load =
      studentId === null
        ? api.classDiagrams().then((page) => page.results)
        : api.studentClassDiagrams(studentId).then((work) => work.diagrams)
    void load
      .then((rows) => {
        if (!active) return
        const parsed = rows.map((item) => projectFromApi(item)).filter((item): item is UmlProject => item !== null)
        setDiagrams(parsed)
        setDiagramId(parsed[0]?.id ?? "")
      })
      .catch((caught) => {
        if (!active) return
        setDiagrams([])
        setNote(caught instanceof ApiError ? translatedMessage(caught.message) : translate(locale, "umlOpenFailed"))
      })
    return () => {
      active = false
    }
  }, [studentId, waitingStudent, locale])

  const camera = cameraToFit(diagram?.nodes ?? [], size.width, size.height, 0.08)
  const view = viewFrom(camera, size.width, size.height)

  return (
    <>
      <div className="peek-pick">
        {seeStudents && students.length > 0 && (
          <>
            <label>
              {t("reviewGroup")}
              <select
                value={group}
                onChange={(event) => {
                  setGroup(event.target.value)
                  setStudentId(null)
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
            {group ? (
              <label>
                {t("reviewStudent")}
                <select
                  value={studentId ?? ""}
                  onChange={(event) => setStudentId(event.target.value ? Number(event.target.value) : null)}
                >
                  <option value="">{t("pickStudent")}</option>
                  {groupStudents.map((student) => (
                    <option key={student.id} value={student.id}>
                      {studentLabel(student, groupStudents)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </>
        )}
        {!waitingStudent && (
          <label>
            {t("umlClassDiagram")}
            <select value={diagramId} disabled={!diagrams?.length} onChange={(event) => setDiagramId(event.target.value)}>
              {!diagrams?.length ? (
                <option value="">{studentId === null ? t("peekNoDiagrams") : t("umlNoStudentDiagrams")}</option>
              ) : null}
              {(diagrams ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {note ? <p className="error">{note}</p> : null}
      </div>
      <div className="peek-code peek-diagram" aria-label={t("readOnlyCode")} ref={hostRef}>
        {diagram ? (
          <UmlCanvas
            nodes={diagram.nodes}
            edges={diagram.edges}
            view={view}
            selectedId={null}
            pendingId={null}
            cursor={null}
            emptyLabel={t("umlEmpty")}
            canvasLabel={t("umlCanvas")}
            deleteLineLabel={t("umlDeleteLine")}
            onBackgroundPointerDown={ignore}
            onNodePointerDown={ignore}
            onNodeDoubleClick={ignore}
            onEdgePointerDown={ignore}
            onDeleteEdge={ignore}
          />
        ) : (
          <p className="note">{waitingStudent ? t("pickStudent") : t("peekDiagramEmpty")}</p>
        )}
      </div>
    </>
  )
}
