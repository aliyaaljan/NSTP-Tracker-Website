import { describe, expect, it } from "vitest"
import { isOwnAttachmentPath } from "./request-attachment-path"

const uid = "a204d015-cbd3-4a8b-a892-1a030a66fd37"

describe("isOwnAttachmentPath", () => {
  it("accepts a file in the student's own folder", () => {
    expect(isOwnAttachmentPath(uid, `${uid}/photo.png`)).toBe(true)
  })

  it("rejects other folders, traversal and nesting", () => {
    expect(isOwnAttachmentPath(uid, "c9e82e59-0000/photo.png")).toBe(false)
    expect(isOwnAttachmentPath(uid, `${uid}/../photo.png`)).toBe(false)
    expect(isOwnAttachmentPath(uid, `${uid}/a/b.png`)).toBe(false)
    expect(isOwnAttachmentPath(uid, `${uid}/..`)).toBe(false)
    expect(isOwnAttachmentPath(uid, `${uid}/`)).toBe(false)
    expect(isOwnAttachmentPath("", "/photo.png")).toBe(false)
  })
})
