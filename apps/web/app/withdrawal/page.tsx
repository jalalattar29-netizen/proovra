"use client";
import { useEffect, useRef, useState } from "react";
import { Check, ArrowRight, ArrowLeft, FileText } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { useOptionalLocale } from "../../lib/locale-context";
import css from "./withdrawal.module.css";

type Receipt = { id: string; receivedAt: string };
export default function WithdrawalPage() {
  const preferred = useOptionalLocale();
  const [language,setLanguage] = useState<"de"|"en"|null>(null);
  const locale = language ?? (preferred === "de" ? "de" : "en");
  const t = (de: string, en: string) => locale === "de" ? de : en;
  const [fields,setFields] = useState({ name: "", email: "", contract: "" });
  const [review,setReview] = useState(false);
  const [receipt,setReceipt] = useState<Receipt|null>(null);
  const [pending,setPending] = useState(false);
  const [failed,setFailed] = useState("");
  const request = useRef<{ id: string; body: string } | null>(null);
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [review,receipt]);
  useEffect(() => {
    const preferredLanguage = new URLSearchParams(window.location.search).get("lang");
    if (preferredLanguage === "de" || preferredLanguage === "en") setLanguage(preferredLanguage);
    if (window.location.hash !== "#purchase") return;
    try {
      const selection = JSON.parse(sessionStorage.getItem("withdrawal.selection") ?? "null");
      sessionStorage.removeItem("withdrawal.selection");
      if (selection && Date.now() - selection.at < 60000 && /^[a-z0-9_-]{1,100}$/i.test(selection.id)) {
        const contract = "PROOVRA · " + selection.id;
        setFields(current => current.contract ? current : { ...current, contract });
      }
    } catch { /* optional prefill */ }
  }, []);
  const labels = {
    name: t("Vollständiger Name","Full name"),
    email: t("E-Mail für die Eingangsbestätigung","Email for your receipt"),
    contract: t("Vertrag oder Vertragsteil","Contract or part of it"),
  };
  const keys = ["name","email","contract"] as const;
  const statement = t("Hiermit widerrufe ich den folgenden Vertrag oder Vertragsteil.",
    "I hereby withdraw from the following contract or part of it.");
  async function submit() {
    if (!review || receipt || lock.current) return;
    lock.current = true;
    setPending(true);
    setFailed("");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const body = JSON.stringify({ ...fields, locale });
      if (request.current?.body !== body) request.current = { body, id: crypto.randomUUID() };
      const id = request.current.id;
      const result = await apiFetch("/v1/withdrawals", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ ...fields, locale, id }), signal: controller.signal,
      }, { anonymous:true }) as Receipt;
      if (result?.id !== id || !Number.isFinite(Date.parse(result.receivedAt))) throw Error("No receipt");
      setReceipt(result);
    } catch (error) {
      const code = (error as {code?:string} | null)?.code;
      setFailed(code === "INVALID_DECLARATION"
        ? t("Bitte prüfen Sie Name, E-Mail und Vertragsangaben. Die Erklärung wurde nicht gespeichert.","Check your name, email and contract details. This declaration was not saved.")
        : code === "DECLARATION_CONFLICT"
          ? t("Die Referenz ist bereits belegt. Prüfen Sie Ihre E-Mails oder kontaktieren Sie billing@proovra.com.","This reference is already in use. Check your email or contact billing@proovra.com.")
          : t("Eingang unbestätigt. Prüfen Sie Ihre E-Mails. Erneut versuchen oder direkt an billing@proovra.com schreiben.","Receipt unconfirmed. Check your email. Retry or send your declaration directly to billing@proovra.com."));
    }
    finally { clearTimeout(timer); lock.current = false; setPending(false); }
  }
  return <main className={css.page} lang={locale} dir="ltr">
    <div className={css.wrap}>
      <header className={css.bar}>
        <a href="/" className={css.logo}>PROOVRA</a>
        {!review && <button type="button" className="app-secondary-action" onClick={() => setLanguage(locale === "de" ? "en" : "de")}>{t("English","Deutsch")}</button>}
      </header>
      <section className={css.sheet}>
        <div className={css.step}>{receipt ? <Check size={19}/> : <FileText size={19}/>}
          {receipt ? t("Eingang bestätigt","Received") : review ? t("02 / 02   ·   Prüfen","02 / 02   ·   Review") : t("01 / 02   ·   Angaben","01 / 02   ·   Details")}
        </div>
        <h1 tabIndex={-1} ref={heading}>{receipt ? t("Widerruf eingegangen","Withdrawal received") : review ? t("Widerruf prüfen","Review your withdrawal") : t("Vertrag widerrufen","Withdraw from contract")}</h1>
        {!review ? <>
          <p>{t("Geben Sie an, welchen Vertrag Sie widerrufen möchten. Eine Begründung ist nicht erforderlich.","Identify the purchase you want to withdraw from. No reason is required.")}</p>
          <form onSubmit={event => {
            event.preventDefault();
            setFields({ name: fields.name.trim(), email: fields.email.trim(), contract: fields.contract.trim() });
            setReview(true);
          }}>
            {keys.map(k => <label key={k}>{labels[k]}
              {k === "contract" && <small>{t("Z. B. Tarif, Speicher oder Guthaben mit Kaufdatum oder Bestellnummer. Keine Links, Beweise oder Kartendaten.","For example, plan, storage or credits with purchase date or order number. No links, evidence or card details.")}</small>}
              <input name={k} required type={k === "email" ? "email" : "text"} autoComplete={k === "contract" ? "off" : k}
                maxLength={k === "contract" ? 350 : k === "name" ? 120 : 254} value={fields[k]}
                onChange={event => {
                  const value = event.target.value;
                  event.target.setCustomValidity(!value.trim() || /https?:|www\.|[\p{Cc}\u202a-\u202e\u2066-\u2069]/iu.test(value) ? t("Bitte prüfen Sie die Eingabe und entfernen Sie Links.","Check this field and remove any links.") : "");
                  setFields({ ...fields, [k]: value });
                }}/>
            </label>)}
            <button type="submit" className="app-primary-action">{t("Angaben prüfen","Review details")} <ArrowRight size={17}/></button>
          </form>
        </> : <>
          {receipt && <p role="status">{t("Wir senden die Bestätigung per E-Mail. Die Erstattung wird gesondert geprüft.","We will email your receipt. Any refund is assessed separately.")}</p>}
          <p>{statement}</p>
          <dl className={css.summary}>
            {(["contract","name","email"] as const).map(k => <div key={k}><dt>{labels[k]}</dt><dd>{fields[k]}</dd></div>)}
            {receipt && <><div><dt>{t("Vorgangsnummer","Reference")}</dt><dd>{receipt.id}</dd></div>
              <div><dt>{t("Eingang","Received")}</dt><dd>{receipt.receivedAt}</dd></div></>}
          </dl>
          {receipt ? <button className="app-secondary-action app-secondary-action--filled" onClick={() => window.print()}>{t("Drucken / PDF speichern","Print / Save PDF")}</button> :
          <>
            {failed && <p role="alert">{failed}</p>}
            <div className={css.actions}>
              <button disabled={pending} className="app-secondary-action" onClick={() => { setReview(false); setFailed(""); }}><ArrowLeft size={16}/> {t("Ändern","Edit")}</button>
              <button disabled={pending} className="app-primary-action" onClick={() => void submit()}>{pending ? t("Wird gesendet…","Sending…") : t("Widerruf bestätigen","Confirm withdrawal")}</button>
            </div>
          </>}
        </>}
      </section>
      <footer className={css.bar}><a href="/legal/refund-policy">{t("Widerruf und Erstattung","Withdrawal and refunds")}</a><a href="mailto:billing@proovra.com">billing@proovra.com</a></footer>
    </div>
  </main>;
}
