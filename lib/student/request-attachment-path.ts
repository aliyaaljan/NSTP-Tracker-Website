export const REQUEST_ATTACHMENTS_BUCKET = "request-attachments"

/** "<uid>/<file name>": the student's own folder, one level, no "." / "..". */
export function isOwnAttachmentPath(userId: string, path: string): boolean {
  const prefix = `${userId}/`
  if (!userId || !path.startsWith(prefix)) return false
  const name = path.slice(prefix.length)
  return name.length > 0 && !name.includes("/") && !name.includes("\\") && name !== "." && name !== ".."
}
