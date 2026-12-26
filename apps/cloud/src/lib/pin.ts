import { hashPassword, verifyPassword } from "./password";

export function isValidCashierPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin.trim());
}

export function hashPin(pin: string): string {
  return hashPassword(pin.trim());
}

export function verifyPin(pin: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  return verifyPassword(pin, stored);
}
