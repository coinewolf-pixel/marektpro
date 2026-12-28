import { DomainError } from "./domain";
import { findUserByEmail } from "./google-oauth";
import { requireEmail, EmailValidationError } from "./email";
import { hashPassword } from "./password";
import { verifyEmailOtp } from "./otp";
import { mutateDb } from "./persistence";

export const MIN_PASSWORD_LENGTH = 6;

/**
 * Сброс пароля по коду из письма. Один и тот же аккаунт входит и на сайте, и в Windows-программе,
 * поэтому пароль нужен всем, в том числе тем, кто регистрировался через Google.
 */
export async function resetPasswordWithCode(emailRaw: string, code: string, newPassword: string): Promise<void> {
  let email: string;
  try {
    email = requireEmail(emailRaw);
  } catch (error) {
    if (error instanceof EmailValidationError) throw new DomainError("invalid_email");
    throw error;
  }
  if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) throw new DomainError("weak_password");
  if (!(await findUserByEmail(email))) throw new DomainError("otp_invalid", 401);
  await verifyEmailOtp(email, code, "recovery");
  await mutateDb({ who: { email } }, (db) => {
    const user = db.users.find((item) => item.email === email);
    if (!user) throw new DomainError("otp_invalid", 401);
    user.passwordHash = hashPassword(newPassword);
    user.emailVerified = true;
  });
}
