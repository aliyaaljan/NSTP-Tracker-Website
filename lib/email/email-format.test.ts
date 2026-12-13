import { describe, expect, it } from "vitest"
import { escapeHtml, isDevTestEmail } from "@/lib/email/email-format"

describe("isDevTestEmail", () => {
  it("matches only the dev account naming", () => {
    expect(isDevTestEmail("student.test@up.edu.ph")).toBe(true)
    expect(isDevTestEmail("ADVISER.TEST@UP.EDU.PH")).toBe(true)
  })

  it("lets real addresses through", () => {
    for (const email of [
      "jdtest@up.edu.ph",
      "testerjuan@up.edu.ph",
      "dummy@up.edu.ph",
      "a.test@gmail.com",
      "a.test1@up.edu.ph",
    ]) {
      expect(isDevTestEmail(email), email).toBe(false)
    }
  })
})

describe("escapeHtml", () => {
  it("escapes markup characters", () => {
    expect(escapeHtml(`<b>"A" & 'B'</b>`)).toBe("&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;")
  })

  it("turns null into an empty string", () => {
    expect(escapeHtml(null)).toBe("")
  })
})
