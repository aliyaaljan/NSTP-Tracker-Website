/**
 * Dev test accounts are named "<role>.test@up.edu.ph" (CLAUDE.md "Dev Test Accounts");
 * their mailboxes don't exist, so mail to them would bounce. Real UP addresses never
 * end in ".test@", so a student with "test" elsewhere in their address still gets mail.
 */
const DEV_TEST_ACCOUNT = /^[^@\s]+\.test@up\.edu\.ph$/i

export function isDevTestEmail(email: string): boolean {
  return DEV_TEST_ACCOUNT.test(email.trim())
}

/** Text placed inside email HTML: student-typed titles and names must not become markup. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}
