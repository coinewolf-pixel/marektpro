import { describe, expect, it } from "vitest";
import { HDM_OP } from "../constants";

describe("operation codes match SRC HDM integration manual v0.7.3 (4.4.1)", () => {
  it("uses the official numbers", () => {
    expect(HDM_OP).toMatchObject({
      LIST: 1,
      LOGIN: 2,
      LOGOUT: 3,
      SALE_RECEIPT: 4,
      LAST_COPY: 5,
      RETURN_RECEIPT: 6,
      REPORT: 9,
      LOOKUP_RETURN: 10,
      CASH_IN_OUT: 11,
      DATE_TIME: 12, // 13 печатает образец чека
    });
  });
});
