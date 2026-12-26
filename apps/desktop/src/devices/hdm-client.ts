import {
  HDM_CIPHER,
  HDM_HEADER_MAGIC,
  HDM_OP,
  buildReturnPayload,
  buildSalePayload,
  type BuildReturnPayloadInput,
  type BuildSalePayloadInput,
  type HdmTerminalConfig,
} from "@marketpro/hdm-protocol";

/**
 * Local LAN TCP ՀԴՄ Fiscal Printer Client Interface & Stub.
 *
 * Protocol invariants:
 * - Encryption: 3DES/ECB/PKCS7 (HDM_CIPHER = 'des-ede3-ecb', NEVER AES)
 * - Magic header: D5 80 D4 B4 D5 84
 * - Op 4 = sale, Op 6 = print return, Op 9 = X/Z report, Op 10 = read-only lookup, Op 11 = cash in/out
 * - useExtPOS comes strictly from HdmConnectionConfig.terminalConfig
 */
export interface HdmConnectionConfig {
  host: string;
  port: number;
  password: string;
  cashierId: number;
  cashierPin: string;
  terminalConfig: HdmTerminalConfig;
}

export interface HdmFiscalResponse {
  rseq: number;
  crn: string;
  fiscal: string;
  total: number;
}

export interface HdmClient {
  printSale(input: Omit<BuildSalePayloadInput, "terminalConfig">): Promise<HdmFiscalResponse>;
  printReturn(input: BuildReturnPayloadInput): Promise<HdmFiscalResponse>;
  lookupReturnableReceipt(crn: string, receiptId: string): Promise<Record<string, unknown>>;
  printReport(reportType: 1 | 2): Promise<void>;
  cashInOut(amountAmd: number, isCashIn: boolean, description: string): Promise<void>;
}

export class TcpHdmClientStub implements HdmClient {
  readonly cipher = HDM_CIPHER;
  readonly magic = HDM_HEADER_MAGIC;

  constructor(private readonly config: HdmConnectionConfig) {}

  async printSale(input: Omit<BuildSalePayloadInput, "terminalConfig">): Promise<HdmFiscalResponse> {
    const cmd = buildSalePayload({ ...input, terminalConfig: this.config.terminalConfig });
    throw new Error(`TCP ՀԴՄ Op ${cmd.op} (${this.cipher}) not yet connected to ${this.config.host}:${this.config.port}`);
  }

  async printReturn(input: BuildReturnPayloadInput): Promise<HdmFiscalResponse> {
    // Always Op 6 (RETURN_RECEIPT), never Op 10
    const cmd = buildReturnPayload(input);
    throw new Error(`TCP ՀԴՄ Op ${cmd.op} (${this.cipher}) not yet connected to ${this.config.host}:${this.config.port}`);
  }

  async lookupReturnableReceipt(crn: string, receiptId: string): Promise<Record<string, unknown>> {
    throw new Error(`TCP ՀԴՄ Op ${HDM_OP.LOOKUP_RETURN} lookup (${crn}/${receiptId}) not yet connected`);
  }

  async printReport(reportType: 1 | 2): Promise<void> {
    throw new Error(`TCP ՀԴՄ Op ${HDM_OP.REPORT} (type=${reportType}) not yet connected`);
  }

  async cashInOut(amountAmd: number, isCashIn: boolean, _description: string): Promise<void> {
    throw new Error(`TCP ՀԴՄ Op ${HDM_OP.CASH_IN_OUT} (${isCashIn ? "IN" : "OUT"} ${amountAmd} AMD) not yet connected`);
  }
}
