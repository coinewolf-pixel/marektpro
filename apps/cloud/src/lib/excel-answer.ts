import { writeXlsx, type Sheet } from "./xlsx-write";

/** Готовый файл Excel в ответ на запрос. Имя только латиницей: иначе заголовок не пройдёт. */
export function excelAnswer(name: string, sheets: Sheet[]): Response {
  return new Response(Buffer.from(writeXlsx(sheets)), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${name}.xlsx"`,
      "cache-control": "no-store",
    },
  });
}
