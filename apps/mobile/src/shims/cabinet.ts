/** На телефоне кабинет открывается в браузере, а не внутри кассы: кнопок для него в приложении нет. */
export async function openCabinet(): Promise<void> {
  throw new Error("Forbidden");
}

export function closeCabinet(): void {}
