"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle, Download } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { useOptionalLocale } from "../../lib/locale-context";
import css from "../withdrawal/withdrawal.module.css";
import styles from "./form.module.css";

type Receipt = { id:string; receivedAt:string; submittedAt:string };
export default function CancellationPage() {
  const preferred = useOptionalLocale();
  const [language,setLanguage] = useState("");
  const locale = language || (preferred === "en" ? "en" : "de");
  const t = (de:string,en:string) => locale === "de" ? de : en;
  const [fields,setFields] = useState({name:"",email:"",contract:"",reason:"",date:""});
  const [special,setSpecial] = useState(false);
  const [dated,setDated] = useState(false);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const [receipt,setReceipt] = useState<Receipt|null>(null);
  const attempt = useRef<{key:string;id:string;submittedAt:string}|null>(null);
  const lock = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    const lang = new URLSearchParams(location.search).get("lang");
    if (lang === "en" || lang === "de") setLanguage(lang);
  },[]);
  useEffect(()=>{ if(receipt) title.current?.focus(); },[receipt]);
  const name = t("Vollständiger Name","Full name");
  const email = t("E-Mail für die Bestätigung","Confirmation email");
  const contract = t("Welchen Vertrag kündigen Sie?","Which contract are you cancelling?");
  const reason = t("Kündigungsgrund","Reason for cancellation");
  const end = t("Gewünschtes Vertragsende","Requested end date");
  const earliest = t("Zum nächstmöglichen Zeitpunkt","Earliest possible date");
  const kind = t("Art der Kündigung","Type of notice");
  const ordinary = t("Ordentlich","Ordinary");
  const extraordinary = t("Außerordentlich","Extraordinary");
  const statement = t("Hiermit kündige ich den angegebenen Vertrag.","I hereby cancel the specified contract.");
  const details = [
    [name,fields.name.trim()],[email,fields.email.trim()],[contract,fields.contract.trim()],
    [kind,special ? extraordinary : ordinary],...(special ? [[reason,fields.reason.trim()]] : []),
    [end,dated ? fields.date : earliest],
    [t("Abgabe laut Gerät (UTC)","Submitted per device (UTC)"),receipt?.submittedAt],
    [t("Eingang (UTC)","Received (UTC)"),receipt?.receivedAt],
    [t("Referenz","Reference"),receipt?.id],
  ];
  async function submit() {
    if(lock.current || receipt) return;
    lock.current = true;
    setPending(true);
    setError("");
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),20000);
    try {
      const payload = {name:fields.name.trim(), email:fields.email.trim(), contract:fields.contract.trim(),
        locale, terminationKind:special ? "extraordinary":"ordinary",
        ...(special ? {terminationReason:fields.reason.trim()} : {}),
        requestedEnd:dated ? fields.date:"earliest"};
      const key = JSON.stringify(payload);
      if(attempt.current?.key !== key) attempt.current = {key,id:crypto.randomUUID(),submittedAt:new Date().toISOString()};
      const {id,submittedAt} = attempt.current;
      const result = await apiFetch("/v1/withdrawals",{
        method:"POST", headers:{"Content-Type":"application/json"},
        signal:controller.signal,body:JSON.stringify({...payload,id,submittedAt}),
      },{anonymous:true}) as Receipt;
      if(result?.id !== id || !Number.isFinite(Date.parse(result.receivedAt))) throw Error("Invalid receipt");
      setReceipt({id,submittedAt,receivedAt:result.receivedAt});
    } catch(e) {
      const code = (e as {code?:string}|null)?.code;
      setError(code === "INVALID_DECLARATION"
        ? t("Bitte prüfen Sie die Angaben und entfernen Sie Links.","Check your details and remove links.")
        : t("Eingang unbestätigt. Bitte E-Mail prüfen oder erneut versuchen.","Receipt unconfirmed. Check your email or retry."));
    } finally { clearTimeout(timer); lock.current=false; setPending(false); }
  }
  function input(key:keyof typeof fields,label:string,max:number,hint?:string) {
    return <label>{label}{hint && <small>{hint}</small>}
      <input required type={key === "date" ? "date" : key === "email" ? "email" : "text"}
        autoComplete={key === "name" || key === "email" ? key : "off"}
        maxLength={max} value={fields[key]} onChange={e=>setFields({...fields,[key]:e.target.value})}/>
    </label>;
  }
  function saveReceipt() {
    if (!receipt) return;
    const text = ["PROOVRA",statement,...details.map(pair=>pair.join(" · "))].join("\n");
    const file = URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
    const a = document.createElement("a");
    a.href = file;
    a.download = "PROOVRA-"+receipt.id+".txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(file),60000);
  }
  return <main className={css.page} lang={locale} dir="ltr">
    <div className={css.wrap}>
      <header className={css.bar}>
        <a href="/" className={css.logo}>PROOVRA</a>
        {!receipt && <button type="button" className="app-secondary-action" disabled={pending}
          onClick={()=>setLanguage(t("en","de"))}>{t("English","Deutsch")}</button>}
      </header>
      <section className={css.sheet}>
        <div className={css.step}>{receipt && <CheckCircle size={18}/>}{t("Verträge · Kündigung","Contracts · Cancellation")}</div>
        <h1 ref={title} tabIndex={-1}>{receipt ? t("Kündigung eingegangen","Notice received") : t("Vertrag kündigen","Cancel a contract")}</h1>
        {receipt ? <>
          <p>{t("Wir senden Ihnen eine Kopie per E-Mail. Den tatsächlichen Beendigungstermin bestätigen wir nach Prüfung gesondert.","We’ll email you a copy and confirm the actual end date separately after review.")}</p>
          <p>{statement}</p>
          <dl className={css.summary}>{details.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          <div className={css.actions}>
            <button type="button" className="app-secondary-action app-secondary-action--filled" onClick={()=>window.print()}>{t("Drucken","Print")}</button>
            <button type="button" className="app-primary-action" onClick={saveReceipt}>
              <Download size={17}/>{t("Nachweis speichern","Save receipt")}</button>
          </div>
        </> : <form onSubmit={e=>{ e.preventDefault(); void submit(); }}>
          <p>{t("Für Abos und Speicheroptionen. Keine Anmeldung erforderlich. Ihre Nachweise werden durch diese Erklärung nicht gelöscht.","For subscriptions and storage add-ons. No sign-in required. This notice does not delete your evidence.")}</p>
          <fieldset disabled={pending} className={styles.fields}>
            {input("name",name,120)}
            {input("email",email,254)}
            {input("contract",contract,350,t("Tarif oder Speicheroption und z. B. Vertragsnummer oder Konto-E-Mail.","Plan or storage add-on and a reference such as your contract number or account email."))}
            <fieldset className={styles.group}>
              <legend>{kind}</legend>
              <div className={styles.options}>
                <label><input type="radio" name="kind" value="default" checked={!special} onChange={()=>setSpecial(false)}/>{ordinary}</label>
                <label><input type="radio" name="kind" value="custom" checked={special} onChange={()=>setSpecial(true)}/>{extraordinary}</label>
              </div>
            </fieldset>
            {special && input("reason",reason,1500)}
            <fieldset className={styles.group}>
              <legend>{end}</legend>
              <div className={styles.options}>
                <label><input type="radio" name="end" value="default" checked={!dated} onChange={()=>setDated(false)}/>{earliest}</label>
                <label><input type="radio" name="end" value="custom" checked={dated} onChange={()=>setDated(true)}/>{t("Datum wählen","Choose a date")}</label>
              </div>
            </fieldset>
            {dated && input("date",t("Datum","Date"),10)}
            <div className={styles.confirm}>
              <p>{statement}</p>
              {error && <p role="alert">{error}</p>}
              <button type="submit" className="app-primary-action">{pending?t("Wird gesendet…","Sending…"):t("Jetzt kündigen","Cancel now")}</button>
            </div>
          </fieldset>
        </form>}
      </section>
      <footer className={css.bar}><a href="mailto:billing@proovra.com">billing@proovra.com</a>
        <a href="/withdrawal">{t("Vertrag widerrufen","Withdraw from contract")}</a></footer>
    </div>
  </main>;
}
