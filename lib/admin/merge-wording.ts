/**
 * Sentences for the Reassign/merge pop-up (ReassignClassModal). Client-safe.
 */

/**
 * What carries over from the class being removed, after "… will be removed after the merge."
 * "Its 1 site carries over." / "Its 2 sites and 1 form requirement carry over." /
 * "Attendance history moves with the students." when nothing else moves.
 */
export function mergeCarryOverSentence(siteCount: number, requirementCount: number): string {
  const parts: string[] = []
  if (siteCount > 0) parts.push(`${siteCount} site${siteCount === 1 ? "" : "s"}`)
  if (requirementCount > 0) {
    parts.push(`${requirementCount} form requirement${requirementCount === 1 ? "" : "s"}`)
  }
  if (parts.length === 0) return "Attendance history moves with the students."
  const singular = parts.length === 1 && siteCount + requirementCount === 1
  return `Its ${parts.join(" and ")} ${singular ? "carries" : "carry"} over.`
}

/** "1 class still needs reassignment." / "3 classes still need reassignment." */
export function classesLeftSentence(count: number): string {
  return count === 1
    ? "1 class still needs reassignment."
    : `${count} classes still need reassignment.`
}
