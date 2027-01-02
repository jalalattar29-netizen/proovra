"use client";
import { useState } from "react";
import { apiFetch } from "../../../../lib/api";
import { useOptionalLocale } from "../../../../lib/locale-context";

type Item = { terminationKind:string|null; requestedEnd:string|null; terminationReason:string|null; submittedAt:string|null; candidate: { product:string|null; provider:string; status:string; createdAt:string }|null; id:string; name:string; email:string; contract:string; receivedAt:string; receiptAt:string|null; notifiedAt:string|null; nextTry:string|null; reviewedAt:string|null; reviewedBy:string|null; caseRef:string|null };
type Batch = { rows:Item[]; next:string|null };

export function WithdrawalInbox() {
  const de = useOptionalLocale() === "de";
  const t = (a:string,b:string) => de ? a : b;
  const [data,setData] = useState<Batch|null>(null);
  const [closed,setClosed] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [active,setActive] = useState("");
  const [ref,setRef] = useState("");
  const btn = "app-secondary-action min-h-11";
  async function load(history:boolean, after?:string, reviewId?:string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (reviewId) {
        await apiFetch("/v1/admin/withdrawals/review", {
          method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({ id:reviewId, caseRef:ref.trim(), ...(data?.rows.find(r=>r.id===reviewId)?.terminationKind ? {terminationHandled:true} : {}) }),
        });
      }
      const q = new URLSearchParams({ view:history ? "closed":"open" });
      if (after) q.set("after",after);
      const page = await apiFetch(`/v1/admin/withdrawals?${q.toString()}`,{cache:"no-store"}) as Batch;
      setData(page);
      setClosed(history);
      setActive("");
      setRef("");
    } catch (err) {
      const code = (err as {code?:string}|null)?.code;
      if (code !== "INVALID_REVIEW") setData(null);
      setError(code === "INVALID_REVIEW" ? t("Fallnummer prüfen. Keine Links eingeben.","Check the case reference and remove links.")
        : code === "REVIEW_CONFLICT" ? t("Vorgang nicht mehr offen. Liste aktualisieren.","Case no longer open. Refresh the list.")
        : t("Status unbestätigt. Bitte neu laden.","Status unconfirmed. Please reload."));
    }
    finally { setBusy(false); }
  }
  return <section className="mb-5 rounded-xl border border-slate-200 bg-white p-5 text-[color:var(--app-ink-heading)]">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="mr-auto text-lg font-semibold">{t("Kündigungen und Widerrufe","Cancellations and withdrawals")}</h2>
      <button disabled={busy} className="app-secondary-action app-secondary-action--filled min-h-11" onClick={() => void load(false)}>{t("Offene anzeigen","View open")}</button>
      <button disabled={busy} className={btn} onClick={() => void load(true)}>{t("Bearbeitete anzeigen","View reviewed")}</button>
    </div>
    {busy && <p role="status">{t("Lädt…","Loading…")}</p>}
    {error && <p role="alert">{error}</p>}
    {data && <div>
      <p className="my-3 text-sm">{closed ? t("Bearbeitete Vorgänge","Reviewed cases") : t("Angaben ungeprüft. Kontoinhaber und Vertrag vor jeder Maßnahme prüfen. Der Abschluss löst keine Zahlung oder Kündigung aus.","Unverified declarations. Verify the payer and contract before taking action. Closing a review never refunds or cancels a purchase.")}</p>
      {!data.rows.length && <p>{t("Keine Einträge","No entries")}</p>}
      {data.rows.map(row => <article key={row.id} className="border-t py-4 [overflow-wrap:anywhere]">
        <p className="text-sm">{row.receivedAt} · {row.id}</p>
        <div className="mt-3 text-sm font-bold text-gray-900">{row.terminationKind
          ? t("Kündigung","Cancellation") : t("Widerruf","Withdrawal")}</div>
        <h3 className="my-2 font-semibold">{row.contract}</h3>
        {row.terminationKind && <div className="my-3 border-l-4 border-violet-600 bg-violet-50 p-4">
          <p>{row.terminationKind === "ordinary" ? t("Ordentlich","Ordinary") : t("Außerordentlich","Extraordinary")}
            {" · "}{row.requestedEnd === "earliest" ? t("Nächstmöglich","Earliest possible") : row.requestedEnd}</p>
          {row.terminationReason && <p>{t("Grund","Reason")} · {row.terminationReason}</p>}
          <p>{t("Gerätezeit (ungeprüft)","Device time (unverified)")} · {row.submittedAt}</p>
          {!row.reviewedAt && <p className="mt-2 text-sm">{t("Vertrag und Identität prüfen. Kündigung beim Anbieter bearbeiten, Speicheroptionen prüfen und Endtermin per E-Mail bestätigen. Erst danach abschließen.","Verify identity and contract. Handle cancellation with the provider, check storage add-ons and email the end date before closing.")}</p>}
        </div>}
        {row.candidate && <p>{t("Mögliche Zahlung · Zuordnung prüfen","Potential payment · Verify ownership")} · {row.candidate.provider} · {row.candidate.product} · {row.candidate.status} · {row.candidate.createdAt}</p>}
        <p>{row.name} · {row.email}</p>
        <p className="my-2 text-sm">{t("Bestätigung","Receipt")} · {row.receiptAt ?? (row.nextTry ? t("Ausstehend","Pending") : t("Manuell senden","Send manually"))}</p>
        {row.reviewedAt ? <p>{row.caseRef} · {row.reviewedAt} · {row.reviewedBy}</p> :
          active === row.id ? <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{ e.preventDefault(); void load(false,undefined,row.id); }}>
            {row.terminationKind && <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" required />
              {t("Zuordnung geprüft, Ergebnis dokumentiert und mitgeteilt.","Contract checked, outcome documented and communicated.")}
            </label>}
            <label>{t("Fallnummer nach Bearbeitung","Case reference after handling")}
              <input required maxLength={120} className="block rounded border border-slate-400 focus-visible:ring-2 focus-visible:ring-violet-600 p-2" value={ref} onChange={e=>setRef(e.target.value)}/>
            </label>
            <button disabled={busy || !ref.trim()} className="app-primary-action min-h-11">{t("Bearbeitung abschließen","Mark reviewed")}</button>
          </form> : <button disabled={busy} className={btn} onClick={()=>{setActive(row.id);setRef("");}}>{t("Bearbeitung dokumentieren","Record outcome")}</button>}
      </article>)}
      {data.next && <button className={btn} disabled={busy} onClick={()=>void load(closed,data.next!)}>{t("Weitere","Next page")}</button>}
    </div>}
  </section>;
}
