"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useAdminApi } from "@/components/admin/useAdminData";
import { useLocale } from "@/components/LocaleProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { formatDateTime } from "@/lib/format";
import type { Letter, LetterHead } from "@/lib/mail-inbox";

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Письма на адрес поддержки: кто, когда и что написал, и ответ с того же адреса. */
export default function AdminMailPage() {
  const { t } = useLocale();
  const api = useAdminApi();
  const [letters, setLetters] = useState<LetterHead[] | null>(null);
  const [mailbox, setMailbox] = useState("");
  const [opening, setOpening] = useState(0);
  const [letter, setLetter] = useState<Letter | null>(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api<{ letters: LetterHead[]; mailbox: string }>("/api/admin/mail");
      setLetters(data.letters);
      setMailbox(data.mailbox);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, [api]);
  useEffect(() => void load(), [load]);
  useAutoRefresh(load, 120_000);

  async function open(uid: number) {
    setOpening(uid);
    setLetter(null);
    setReply("");
    setNotice("");
    setError("");
    try {
      setLetter((await api<{ letter: Letter }>(`/api/admin/mail?uid=${uid}`)).letter);
      setLetters((list) => list && list.map((item) => (item.uid === uid ? { ...item, seen: true } : item)));
    } catch (err) {
      setOpening(0);
      setError((err as Error).message);
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!letter) return;
    setBusy(true);
    setError("");
    try {
      const { sentTo } = await api<{ sentTo: string }>("/api/admin/mail", { uid: letter.uid, text: reply });
      setNotice(t("mail.replySent").replace("{email}", sentTo));
      setReply("");
      setLetters((list) => list && list.map((item) => (item.uid === letter.uid ? { ...item, answered: true } : item)));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <h1>{t("admin.mail")}</h1>
      {mailbox ? <p className="muted">{t("mail.inboxHint").replace("{mailbox}", mailbox)}</p> : null}
      {error ? (
        <p className="banner warn">
          {error} {letters ? null : <Link href="/admin/settings">{t("admin.settings")}</Link>}
        </p>
      ) : null}
      {!letters ? (error ? null : <p className="muted">{t("common.loading")}</p>) : letters.length === 0 ? (
        <div className="card empty">{t("mail.empty")}</div>
      ) : (
        <div className={opening ? "inbox reading" : "inbox"}>
          <ul className="card letters">
            {letters.map((item) => (
              <li key={item.uid}>
                <button type="button" className={`${item.seen ? "" : "new"} ${opening === item.uid ? "active" : ""}`} aria-current={opening === item.uid} onClick={() => void open(item.uid)}>
                  <span>
                    <b>{item.fromName || item.from}</b>
                    <time>{formatDateTime(item.date)}</time>
                  </span>
                  <span>{item.subject || t("mail.noSubject")}</span>
                  {item.answered ? <span className="tag ok">{t("mail.answered")}</span> : null}
                </button>
              </li>
            ))}
          </ul>
          {opening ? (
            <article className="card letter">
              <button type="button" className="btn btn-ghost btn-sm only-mobile" onClick={() => setOpening(0)}>
                {t("mail.back")}
              </button>
              {!letter ? <p className="muted">{t("common.loading")}</p> : (
                <>
                  <h2>{letter.subject || t("mail.noSubject")}</h2>
                  <p className="muted small">
                    {letter.fromName ? `${letter.fromName} · ` : ""}
                    {letter.from} · {formatDateTime(letter.date)}
                    <br />
                    {t("mail.toAddress")}: {letter.to}
                  </p>
                  <div className="letter-text">{letter.text}</div>
                  {letter.attachments.length > 0 ? (
                    <div className="form-foot">
                      {letter.attachments.map((file, i) => (
                        <a key={i} className="btn btn-ghost btn-sm" href={`/api/admin/mail/file?uid=${letter.uid}&i=${i}`} download={file.name}>
                          {file.name}, {size(file.bytes)}
                        </a>
                      ))}
                    </div>
                  ) : null}
                  <form onSubmit={(event: FormEvent) => void send(event)}>
                    <label className="field">
                      {t("mail.reply")}
                      <textarea rows={6} required maxLength={20000} value={reply} onChange={(e: { target: HTMLTextAreaElement }) => setReply(e.target.value)} />
                    </label>
                    <div className="form-foot">
                      <button className="btn btn-primary" type="submit" disabled={busy || !reply.trim()}>
                        {t(busy ? "mail.sending" : "mail.sendReply")}
                      </button>
                      {notice ? <span className="tag ok">{notice}</span> : null}
                    </div>
                  </form>
                </>
              )}
            </article>
          ) : null}
        </div>
      )}
    </div>
  );
}
