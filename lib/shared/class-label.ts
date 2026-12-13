export function extractSurname(fullName: string): string {
  const name = fullName.trim()
  if (!name) return ""
  const commaIndex = name.indexOf(",")
  if (commaIndex !== -1) return name.slice(0, commaIndex).trim()
  const tokens = name.split(/\s+/)
  return tokens[tokens.length - 1]
}

export function extractNstpType(courseCode: string | null | undefined): string {
  const tokens = (courseCode ?? "").trim().split(/\s+/)
  return tokens[tokens.length - 1] || ""
}

export interface ClassLabelParts {
  courseCode: string | null | undefined
  facilitatorName: string | null | undefined
  schoolYear?: string | null | undefined
}

function buildClassLabel(course: string, name: string, year: string): string {
  const yearSuffix = year ? ` · A.Y. ${year}` : ""
  if (course && name) return `${course} — ${name}${yearSuffix}`
  if (course) return `${course}${yearSuffix}`
  return name || "Unassigned class"
}

export function formatClassLabel({ courseCode, facilitatorName, schoolYear }: ClassLabelParts): string {
  return buildClassLabel(
    (courseCode ?? "").trim(),
    extractSurname(facilitatorName ?? ""),
    (schoolYear ?? "").trim()
  )
}

/**
 * Admin class pickers and filters: formatClassLabel, except that classes whose labels
 * would be identical (facilitators sharing a surname) show the facilitator's full name.
 * Labels still identical after that (same full name) get " (1)", " (2)"… in list order,
 * so every option can be told apart. Returns new objects; order is kept.
 */
export function withDistinctClassLabels<T extends { label: string }>(
  items: T[],
  parts: (item: T) => ClassLabelParts
): T[] {
  const count = (labels: string[]) => {
    const m = new Map<string, number>()
    labels.forEach((l) => m.set(l, (m.get(l) ?? 0) + 1))
    return m
  }
  const base = count(items.map((i) => i.label))
  const widened = items.map((item) => {
    if ((base.get(item.label) ?? 0) < 2) return item.label
    const p = parts(item)
    return buildClassLabel((p.courseCode ?? "").trim(), (p.facilitatorName ?? "").trim(), (p.schoolYear ?? "").trim())
  })
  const still = count(widened)
  const seen = new Map<string, number>()
  return items.map((item, i) => {
    let label = widened[i]
    if ((still.get(label) ?? 0) > 1) {
      const n = (seen.get(label) ?? 0) + 1
      seen.set(label, n)
      label = `${label} (${n})`
    }
    return label === item.label ? item : { ...item, label }
  })
}

/**
 * "Ana Reyes's class" — names a class by its facilitator's full name. Used in
 * the reassign/merge pop-up, where both classes share course and year (so their
 * formatClassLabel labels can be identical when surnames match). Falls back to
 * `fallback` when the name is missing.
 */
export function facilitatorClassName(fullName: string | null | undefined, fallback: string): string {
  const name = (fullName ?? "").trim()
  return name ? `${name}'s class` : fallback
}
