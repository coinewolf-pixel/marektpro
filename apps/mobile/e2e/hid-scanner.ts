/**
 * Настоящий сканер для Android это клавиатура HID, по кабелю или Bluetooth. Команда `hid` из Android
 * создаёт такое устройство в системе, поэтому нажатия проходят весь путь: ядро, Android, WebView, касса.
 */
import { execFileSync } from "node:child_process";

/** Описание обычной клавиатуры USB: байт модификаторов, пустой байт, шесть клавиш. */
const KEYBOARD = [
  0x05, 0x01, 0x09, 0x06, 0xa1, 0x01, 0x05, 0x07, 0x19, 0xe0, 0x29, 0xe7, 0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95, 0x08, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x08, 0x81, 0x01, 0x95, 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65, 0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81, 0x00, 0xc0,
];
const CTRL = 0x01;
const SHIFT = 0x02;
const ENTER = 0x28;
const F8 = 0x41;
const BRACKET_RIGHT = 0x30;
/** Знаки по порядку клавиш HID, начиная с 0x1e и с 0x2d. */
const DIGITS = "1234567890";
const DIGITS_SHIFT = "!@#$%^&*()";
const SIGNS = "-=[]\\\0;'`,./";
const SIGNS_SHIFT = '_+{}|\0:"~<>?';

function press(char: string, separator: "Ctrl+]" | "F8"): [modifier: number, usage: number] {
  if (char === "\u001d") return separator === "F8" ? [0, F8] : [CTRL, BRACKET_RIGHT];
  if (/[a-z]/.test(char)) return [0, char.charCodeAt(0) - 97 + 0x04];
  if (/[A-Z]/.test(char)) return [SHIFT, char.charCodeAt(0) - 65 + 0x04];
  for (const [chars, first, modifier] of [[DIGITS, 0x1e, 0], [DIGITS_SHIFT, 0x1e, SHIFT], [SIGNS, 0x2d, 0], [SIGNS_SHIFT, 0x2d, SHIFT]] as const) {
    const at = chars.indexOf(char);
    if (at >= 0) return [modifier, first + at];
  }
  throw new Error(`У клавиатуры нет знака ${JSON.stringify(char)}`);
}

/** Сканер подключили, он считал код и нажал Enter. Разделитель GS сканеры передают как Ctrl+] или F8, это зависит от настройки. */
export function scanWithHardware(code: string, separator: "Ctrl+]" | "F8" = "Ctrl+]"): void {
  const lines: unknown[] = [
    { id: 1, command: "register", name: "MarketPro test scanner", vid: 0x1eab, pid: 0x0003, bus: "usb", descriptor: KEYBOARD },
    { id: 1, command: "delay", duration: 1500 },
  ];
  for (const [modifier, usage] of [...[...code].map((char) => press(char, separator)), [0, ENTER] as const]) {
    lines.push({ id: 1, command: "report", report: [modifier, 0, usage, 0, 0, 0, 0, 0] });
    lines.push({ id: 1, command: "report", report: [0, 0, 0, 0, 0, 0, 0, 0] });
    lines.push({ id: 1, command: "delay", duration: 5 });
  }
  lines.push({ id: 1, command: "delay", duration: 1000 });
  execFileSync("adb", ["shell", "hid", "-"], { input: lines.map((line) => JSON.stringify(line)).join("\n"), stdio: ["pipe", "inherit", "inherit"] });
}
