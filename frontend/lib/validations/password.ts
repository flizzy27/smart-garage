/** The one rule for new passwords: registration, admin-created users and password change. */
export const PASSWORD_MIN_LENGTH = 8;

export function assertNewPassword(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH) throw new Error("PASSWORD_TOO_SHORT");
}
