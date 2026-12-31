/**
 * Короткий ID бухгалтера: 6 цифр, по телефону диктуются как 482 915. Последняя цифра проверочная (алгоритм Луна):
 * одна неверная цифра или две соседние наоборот не приведут к чужому бухгалтеру.
 */
const LENGTH = 6;

const sum = (digits: string): number =>
  [...digits].reverse().reduce((total, char, i) => {
    const n = Number(char) * (i % 2 ? 2 : 1);
    return total + (n > 9 ? n - 9 : n);
  }, 0);

/** `body`: первые пять цифр, от 10000 до 99999. */
export function accountantId(body: number): string {
  const check = (10 - (sum(`${body}0`) % 10)) % 10;
  return `${body}${check}`;
}

/** Как бы его ни вписали («ID 482 915», «482-915»). `null`: это не ID или в нём ошибка. */
export function readAccountantId(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  return digits.length === LENGTH && digits[0] !== "0" && sum(digits) % 10 === 0 ? digits : null;
}

/** Пробел неразрывный: номер не разрезается на две строки. */
export const showAccountantId = (id: string): string => `${id.slice(0, 3)}\u00A0${id.slice(3)}`;
