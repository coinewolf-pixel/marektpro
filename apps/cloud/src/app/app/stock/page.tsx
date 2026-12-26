"use client";

import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useEffect, useState, type FormEvent } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { BranchFilter, branchQuery, readStoredBranch, type BranchOption } from "@/components/BranchFilter";

interface Product {
  id: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  stockQty: number;
}

export default function StockPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [products, setProducts] = useState<Product[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState(1);
  const [type, setType] = useState<"receive" | "writeoff" | "inventory">("receive");
  const [note, setNote] = useState("");
  const [branchId, setBranchId] = useState("all");
  const [fromBranchId, setFromBranchId] = useState("");
  const [toBranchId, setToBranchId] = useState("");
  const [message, setMessage] = useState("");
  const canStock = hasPermission(role, "stock");

  useEffect(() => {
    setBranchId(readStoredBranch());
  }, []);

  async function load() {
    const me = (await fetch("/api/auth/me").then((r) => r.json())) as { user: { role: Role } };
    setRole(me.user.role);
    if (!hasPermission(me.user.role, "stock")) return;
    const data = (await fetch(`/api/stock${branchQuery(branchId)}`).then((r) => r.json())) as {
      products: Product[];
      branches: BranchOption[];
    };
    setProducts(data.products);
    setBranches(data.branches ?? []);
    setProductId((current) => (current && data.products.some((p) => p.id === current) ? current : (data.products[0]?.id ?? "")));
    if (data.branches?.[0] && !fromBranchId) setFromBranchId(data.branches[0].id);
    if (data.branches?.[1] && !toBranchId) setToBranchId(data.branches[1].id);
    else if (data.branches?.[0] && !toBranchId) setToBranchId(data.branches[0].id);
  }

  useEffect(() => {
    void load();
  }, [branchId]);
  useAutoRefresh(load);

  async function onMove(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/stock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId, type, qty, note, branchId: branchId === "all" ? undefined : branchId }),
    });
    await load();
  }

  async function onTransfer(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    if (!fromBranchId || !toBranchId || fromBranchId === toBranchId) {
      setMessage(t("error.sameBranch"));
      return;
    }
    const res = await fetch("/api/stock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "transfer", productId, qty, note, fromBranchId, toBranchId }),
    });
    const body = (await res.json()) as { error?: string; messageHy?: string; messageRu?: string };
    if (!res.ok) {
      setMessage((locale === "hy" ? body.messageHy : body.messageRu) || (body.error === "insufficient_stock" ? t("error.insufficientStock") : t("common.error")));
      return;
    }
    setMessage(t("stock.transferOk"));
    await load();
  }

  async function onImport(file: File) {
    const form = new FormData();
    form.set("file", file);
    if (branchId !== "all") form.set("branchId", branchId);
    const res = await fetch("/api/stock", { method: "POST", body: form });
    const result = (await res.json().catch(() => null)) as { imported?: number; errorCount?: number; errors?: Array<{ line: number; reason: string }> } | null;
    if (result && (result.errorCount ?? 0) > 0) {
      const lines = (result.errors ?? []).slice(0, 10).map((e) => `${t("stock.importLine")} ${e.line}: ${t(`stock.importReason.${e.reason}` as "stock.import")}`);
      setMessage(`${t("stock.importFailed")} ${result.errorCount}. ${lines.join("; ")}`);
    } else if (result && typeof result.imported === "number") {
      setMessage(`${t("stock.importDone")} ${result.imported}`);
    } else {
      setMessage(t("error.forbidden"));
    }
    await load();
  }

  if (!canStock) return <p className="error">{t("error.forbidden")}</p>;

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.stock")}</h1>
      <BranchFilter value={branchId} onChange={setBranchId} />
      {message ? <p className="banner">{message}</p> : null}
      <form className="card" onSubmit={(e: FormEvent) => void onMove(e)}>
        <div className="grid-2">
          <label className="field">
            {t("app.products")}
            <select value={productId} onChange={(e: { target: HTMLSelectElement }) => setProductId(e.target.value)}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {locale === "hy" ? p.nameHy : p.nameRu}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t("stock.qty")}
            <input type="number" step="0.001" value={qty} onChange={(e: { target: HTMLInputElement }) => setQty(Number(e.target.value))} />
          </label>
        </div>
        <div className="paygrid">
          <button type="button" onClick={() => setType("receive")}>
            {t("stock.receive")}
          </button>
          <button type="button" onClick={() => setType("writeoff")}>
            {t("stock.writeoff")}
          </button>
          <button type="button" onClick={() => setType("inventory")}>
            {t("stock.count")}
          </button>
        </div>
        <label className="field">
          {t("stock.note")}
          <input value={note} onChange={(e: { target: HTMLInputElement }) => setNote(e.target.value)} />
        </label>
        <button className="btn btn-primary" type="submit">
          {t("stock.apply")} ({type === "receive" ? t("stock.receive") : type === "writeoff" ? t("stock.writeoff") : t("stock.count")})
        </button>
      </form>
      <form className="card" style={{ marginTop: 16 }} onSubmit={(e: FormEvent) => void onTransfer(e)}>
        <h3>{t("branch.transfer")}</h3>
        <div className="grid-2">
          <label className="field">
            {t("branch.from")}
            <select value={fromBranchId} onChange={(e: { target: HTMLSelectElement }) => setFromBranchId(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.publicId} · {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t("branch.to")}
            <select value={toBranchId} onChange={(e: { target: HTMLSelectElement }) => setToBranchId(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.publicId} · {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button className="btn btn-navy" type="submit">
          {t("stock.transferApply")}
        </button>
      </form>
      <div className="card" style={{ marginTop: 16 }}>
        <h3>{t("stock.import")}</h3>
        <p className="muted">{t("stock.importHint")}</p>
        <input
          type="file"
          accept=".csv,.tsv,.txt,.xlsx"
          onChange={(e: { target: HTMLInputElement }) => {
            const file = e.target.files?.[0];
            if (file) void onImport(file);
            e.target.value = "";
          }}
        />
      </div>
      <table className="table" style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>SKU</th>
            <th>{t("products.nameHy")}</th>
            <th>{t("products.stock")}</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.id}>
              <td>{p.sku}</td>
              <td>{locale === "hy" ? p.nameHy : p.nameRu}</td>
              <td>{p.stockQty}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
