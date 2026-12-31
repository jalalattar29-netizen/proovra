/** Explicit display-producer boundary. Titles, names, excerpts, IDs, hashes and times never pass through it. */
import { createHash } from "node:crypto";
import { OutputVerificationError } from "../output-verification-error.js";
import { REVIEWED_GERMAN_REPORT_WORDS as BASE_WORDS } from "./reviewed-german-words.generated.js";
// Exact signal wording from the shared trust decision.
const REVIEWED_GERMAN_REPORT_WORDS: Readonly<Record<string,string>> = {
  ...BASE_WORDS,
  "Immutable retention configured": "Unveränderliche Aufbewahrung konfiguriert",
  "Immutable retention not in force": "Unveränderliche Aufbewahrung nicht wirksam",
  "No stored object to protect": "Kein gespeichertes Objekt zu schützen",
  "Integrity materials recorded": "Integritätsdaten erfasst",
  "Recorded digest, canonical fingerprint, and signature material are present, but the recorded-integrity state has not yet been finalized as explicitly verified.": "Prüfsumme, kanonischer Fingerabdruck und Signaturdaten liegen vor. Die Integrität wurde noch nicht abschließend als verifiziert bestätigt.",
  "Partial integrity material": "Integritätsdaten unvollständig",
  "Some integrity material is present, but the core digest/fingerprint record is incomplete.": "Einige Integritätsdaten liegen vor, aber die zentralen Angaben zur Prüfsumme oder zum Fingerabdruck sind unvollständig.",
  "Integrity material missing": "Integritätsdaten fehlen",
  "The record does not contain enough core digest or fingerprint material to support reliable integrity review.": "Der Datensatz enthält für eine zuverlässige Integritätsprüfung nicht genügend Angaben zur Prüfsumme oder zum Fingerabdruck.",
  "The Ed25519 signature still verifies mathematically against the recomputed canonical fingerprint, but its signing key was revoked; it is not presented as a presently trusted signature.": "Die Ed25519-Signatur ist für den neu berechneten kanonischen Fingerabdruck mathematisch weiterhin gültig. Der Signaturschlüssel wurde jedoch widerrufen. Daher wird die Signatur derzeit nicht als vertrauenswürdig ausgewiesen.",
  "The signature cannot be attributed to the key this record was signed with, so it is not presented as valid.": "Die Signatur lässt sich dem Schlüssel, mit dem dieser Datensatz signiert wurde, nicht zuordnen. Sie wird daher nicht als gültig ausgewiesen.",
  "Signature did not verify": "Signaturprüfung fehlgeschlagen",
  "The recorded Ed25519 signature did not verify against the recomputed canonical fingerprint with the recorded public key.": "Die gespeicherte Ed25519-Signatur ließ sich mit dem hinterlegten öffentlichen Schlüssel für den neu berechneten kanonischen Fingerabdruck nicht verifizieren.",
  "The Ed25519 signature verified against the recomputed canonical fingerprint with the registered public key, a rotated (not revoked) key available for independent verification.": "Die Ed25519-Signatur wurde mit dem registrierten öffentlichen Schlüssel für den neu berechneten kanonischen Fingerabdruck verifiziert. Der Schlüssel wurde im Rahmen einer Schlüsselrotation ersetzt, aber nicht widerrufen. Er steht zur unabhängigen Prüfung zur Verfügung.",
  "Signature material and signing-key reference are recorded. Public-key material should be checked through the verification package or technical endpoint.": "Signaturdaten und Verweis auf den Signaturschlüssel sind erfasst. Die Daten zum öffentlichen Schlüssel sollten über das Verifizierungspaket oder den technischen Endpunkt geprüft werden.",
  "Partial signature material": "Signaturdaten unvollständig",
  "Some signature-related material is recorded, but the signing package is incomplete.": "Einige Signaturdaten sind erfasst, aber das Signaturpaket ist unvollständig.",
  "Signature missing": "Signatur fehlt",
  "No complete digital-signature material was recorded for this evidence state.": "Für diesen Beweismittelstand wurden keine vollständigen digitalen Signaturdaten erfasst.",
  "The RFC 3161 token was obtained at intake and kept; validation did not run then, so intake recorded the timestamp as not validated and reports issued before the validation state it that way. The kept token was later validated (signature, certificate chain and certified digest) without contacting the timestamp authority again.": "Das RFC-3161-Zeitstempeltoken wurde beim Eingang abgerufen und aufbewahrt. Damals fand keine Validierung statt. Deshalb wurde der Zeitstempel beim Eingang und in den vor der Validierung ausgestellten Berichten als nicht validiert ausgewiesen. Das aufbewahrte Token wurde später ohne erneute Kontaktaufnahme mit der Zeitstempelstelle validiert (Signatur, Zertifikatskette und bestätigte Prüfsumme).",
  "An RFC 3161 timestamp token was obtained and kept, but it has not been validated. It is not relied on as a trusted timestamp until it is validated.": "Ein RFC-3161-Zeitstempeltoken wurde abgerufen und aufbewahrt, aber noch nicht validiert. Bis zur Validierung wird es nicht als vertrauenswürdiger Zeitstempel herangezogen.",
  "An RFC 3161 timestamp token is recorded; it was not validated in this evaluation.": "Ein RFC-3161-Zeitstempeltoken ist erfasst. Bei dieser Prüfung wurde es nicht validiert.",
  "The trusted timestamp was not finalized for this evidence state. The record can still be reviewed using digest, signature, custody, and storage materials.": "Für diesen Beweismittelstand wurde der vertrauenswürdige Zeitstempel nicht abschließend erstellt. Der Datensatz kann weiterhin anhand der Prüfsumme, der Signatur sowie der Angaben zur Beweismittelkette und Speicherung geprüft werden.",
  "The recorded timestamp state is too old to describe the present.": "Der erfasste Zeitstempelstatus ist zu alt, um den aktuellen Stand wiederzugeben.",
  "An RFC 3161 timestamp token was obtained, and validating it failed. It must not be relied on as a trusted timestamp.": "Ein RFC-3161-Zeitstempeltoken wurde abgerufen. Die Validierung ist fehlgeschlagen. Es darf nicht als vertrauenswürdiger Zeitstempel herangezogen werden.",
  "Custody chain did not verify": "Prüfung der Beweismittelkette fehlgeschlagen",
  "Recomputing the custody hash chain did not reproduce the recorded event hashes.": "Die Neuberechnung der Hashkette der Beweismittelkette ergab andere Hashwerte als die gespeicherten Ereignis-Hashwerte.",
  "No forensic custody chronology was included in the record payload.": "Die übermittelten Datensatzinformationen enthalten keine Chronologie der forensischen Verwahrungsereignisse.",
  "Organization verification recorded at capture": "Organisationsverifizierung bei der Erfassung dokumentiert",
  "No integrity materials recorded": "Keine Integritätsdaten erfasst",
  "Neither a verification package nor core cryptographic materials were recorded for this record.": "Für diesen Datensatz wurden weder ein Verifizierungspaket noch grundlegende kryptografische Daten erfasst.",
  "Do not rely on the preserved bytes until the failed file-integrity, record-signature or custody check is reviewed.": "Verlassen Sie sich erst auf die aufbewahrten Bytes, wenn die fehlgeschlagene Prüfung der Dateiintegrität, der Datensatzsignatur oder der Beweismittelkette untersucht wurde.",
  "The RFC 3161 timestamp is not validated; do not rely on it as a trusted timestamp.": "Der RFC-3161-Zeitstempel ist nicht validiert. Verlassen Sie sich nicht auf ihn als vertrauenswürdigen Zeitstempel.",
  "Check each signal's status and the technical appendix before relying on this record for a specific purpose.": "Prüfen Sie den Status jedes Signals und den technischen Anhang, bevor Sie sich für einen bestimmten Zweck auf diesen Datensatz verlassen.",
  "Recorded, not finalized": "Erfasst, noch nicht abgeschlossen",
  "Recorded, not checked": "Erfasst, nicht geprüft",
  "Signature failed": "Signaturprüfung gescheitert",
  "Storage protected": "Speicher geschützt",
  "Protection partial": "Teilweise geschützt",
  "Requires review": "Erfordert eine Prüfung",
  "Chain verified": "Kette verifiziert",
  "Chain broken": "Kette unterbrochen",
  "Organization verified": "Organisation verifiziert",
  "Account recorded": "Konto erfasst",
  "The RFC 3161 token was obtained at intake and kept; validation did not run then, so intake recorded the timestamp as not validated and reports issued before the validation state it that way. The kept token was later validated (signature, certificate chain and certified digest) without contacting the timestamp authority again. Timestamp token and certificate chain validated; qualified-service status was not independently evaluated.": "Das RFC-3161-Zeitstempeltoken wurde beim Eingang abgerufen und aufbewahrt. Damals fand keine Validierung statt. Deshalb wurde der Zeitstempel beim Eingang und in den vor der Validierung ausgestellten Berichten als nicht validiert ausgewiesen. Das aufbewahrte Token wurde später ohne erneute Kontaktaufnahme mit der Zeitstempelstelle validiert (Signatur, Zertifikatskette und bestätigte Prüfsumme). Zeitstempeltoken und Zertifikatskette wurden validiert. Der Status als qualifizierter Dienst wurde nicht unabhängig geprüft.",
  "The workspace was associated with a verified organization when the record was captured. Submitted by the authenticated workspace user through a Google sign-in. PROOVRA did not establish the person's real-world identity.": "Bei der Erfassung des Datensatzes war der Arbeitsbereich einer verifizierten Organisation zugeordnet. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs per Google-Anmeldung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity was recorded for reviewer context. Submitted by the authenticated workspace user through a Google sign-in. PROOVRA did not establish the person's real-world identity.": "Für die Prüfung wurde die Identität des authentifizierten Benutzers des Arbeitsbereichs dokumentiert. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs per Google-Anmeldung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity information is recorded. Submitted by the authenticated workspace user through a Google sign-in. PROOVRA did not establish the person's real-world identity.": "Angaben zur Identität des authentifizierten Benutzers des Arbeitsbereichs sind erfasst. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs per Google-Anmeldung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "The workspace was associated with a verified organization when the record was captured. Submitted by the authenticated workspace user through an Apple sign-in. PROOVRA did not establish the person's real-world identity.": "Bei der Erfassung des Datensatzes war der Arbeitsbereich einer verifizierten Organisation zugeordnet. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs per Apple-Anmeldung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity was recorded for reviewer context. Submitted by the authenticated workspace user through an Apple sign-in. PROOVRA did not establish the person's real-world identity.": "Für die Prüfung wurde die Identität des authentifizierten Benutzers des Arbeitsbereichs dokumentiert. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs per Apple-Anmeldung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity information is recorded. Submitted by the authenticated workspace user through an Apple sign-in. PROOVRA did not establish the person's real-world identity.": "Angaben zur Identität des authentifizierten Benutzers des Arbeitsbereichs sind erfasst. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs per Apple-Anmeldung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "The workspace was associated with a verified organization when the record was captured. Submitted by the authenticated workspace user through an email-and-password account. PROOVRA did not establish the person's real-world identity.": "Bei der Erfassung des Datensatzes war der Arbeitsbereich einer verifizierten Organisation zugeordnet. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs über ein Konto mit E-Mail-Adresse und Passwort. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity was recorded for reviewer context. Submitted by the authenticated workspace user through an email-and-password account. PROOVRA did not establish the person's real-world identity.": "Für die Prüfung wurde die Identität des authentifizierten Benutzers des Arbeitsbereichs dokumentiert. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs über ein Konto mit E-Mail-Adresse und Passwort. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "The workspace was associated with a verified organization when the record was captured. Submitted by the authenticated workspace user through a guest session. PROOVRA did not establish the person's real-world identity.": "Bei der Erfassung des Datensatzes war der Arbeitsbereich einer verifizierten Organisation zugeordnet. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs über eine Gastsitzung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity was recorded for reviewer context. Submitted by the authenticated workspace user through a guest session. PROOVRA did not establish the person's real-world identity.": "Für die Prüfung wurde die Identität des authentifizierten Benutzers des Arbeitsbereichs dokumentiert. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs über eine Gastsitzung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity information is recorded. Submitted by the authenticated workspace user through a guest session. PROOVRA did not establish the person's real-world identity.": "Angaben zur Identität des authentifizierten Benutzers des Arbeitsbereichs sind erfasst. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs über eine Gastsitzung. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "The workspace was associated with a verified organization when the record was captured. Submitted by the authenticated workspace user. PROOVRA did not establish the person's real-world identity.": "Bei der Erfassung des Datensatzes war der Arbeitsbereich einer verifizierten Organisation zugeordnet. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity was recorded for reviewer context. Submitted by the authenticated workspace user. PROOVRA did not establish the person's real-world identity.": "Für die Prüfung wurde die Identität des authentifizierten Benutzers des Arbeitsbereichs dokumentiert. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "Authenticated workspace user identity information is recorded. Submitted by the authenticated workspace user. PROOVRA did not establish the person's real-world identity.": "Angaben zur Identität des authentifizierten Benutzers des Arbeitsbereichs sind erfasst. Die Einreichung erfolgte durch den authentifizierten Benutzer des Arbeitsbereichs. PROOVRA hat die tatsächliche Identität der Person nicht festgestellt.",
  "The workspace was associated with a verified organization when the record was captured. Remote contributor identity was not independently verified.": "Bei der Erfassung des Datensatzes war der Arbeitsbereich einer verifizierten Organisation zugeordnet. Die Identität der extern einreichenden Person wurde nicht unabhängig überprüft.",
  "Workspace or link creator identity was recorded for reviewer context. Remote contributor identity was not independently verified.": "Für die Prüfung wurde die Identität des Arbeitsbereichs oder der Person, die den Link erstellt hat dokumentiert. Die Identität der extern einreichenden Person wurde nicht unabhängig überprüft.",
  "A read of the stored object confirmed Object Lock COMPLIANCE retention with a retain-until date in the future.": "Beim Auslesen des gespeicherten Objekts wurde bestätigt, dass die Aufbewahrungsfrist für Object Lock im COMPLIANCE-Modus in der Zukunft endet.",
  "COMPLIANCE Object Lock is configured for the platform, but no lock was recorded or observed for this record's stored object.": "Object Lock ist für die Plattform im COMPLIANCE-Modus konfiguriert. Für das gespeicherte Objekt dieses Datensatzes wurde jedoch keine Sperre dokumentiert oder festgestellt.",
  "The recorded or observed lock does not provide Object Lock COMPLIANCE retention in force.": "Die dokumentierte oder festgestellte Sperre gewährleistet derzeit keine wirksame Aufbewahrung durch Object Lock im COMPLIANCE-Modus.",
  "There is no stored object for this record.": "Für diesen Datensatz ist kein gespeichertes Objekt vorhanden."
};
const norm=(s:string)=>s.replace(/\s+/g," ").trim();
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const templateEntries=Object.entries(REVIEWED_GERMAN_REPORT_WORDS).filter(([en])=>/\{\d+\}/.test(en)&&en.replace(/\{\d+\}/g,"").trim().length>=16).sort((a,b)=>b[0].length-a[0].length);
const templates=templateEntries.map(([en,de])=>({de,pattern:new RegExp("^"+en.split(/\{\d+\}/).map(part=>escape(part).replace(/ +/g,"\\s+")).join("([\\s\\S]*?)")+"$")}));
const germanExact=new Set(Object.values(REVIEWED_GERMAN_REPORT_WORDS).filter(s=>!/[{]\d+[}]/.test(s)).map(norm));
const germanTemplates=templateEntries.map(([,de])=>new RegExp("^"+de.split(/\{\d+\}/).map(escape).join("[\\s\\S]*?")+"$"));
export function ownedReportText<T>(value:T):T {
 if(typeof value!=="string"||!value.trim())return value;
 const normalized=norm(value);if(germanExact.has(normalized)||germanTemplates.some(p=>p.test(normalized)))return value;
 const exact=REVIEWED_GERMAN_REPORT_WORDS[normalized];if(exact!==undefined)return exact as T;
 for(const row of templates){const match=value.match(row.pattern);if(match)return row.de.replace(/\{(\d+)\}/g,(_token,index:string)=>match[Number(index)+1]??"") as T;}
 if(/^[A-Z\d_./:+-]+$/.test(normalized))return value;
 const key=createHash('sha256').update(normalized).digest('hex').slice(0,16);
 throw new OutputVerificationError("REPORT_PDF_VERIFICATION_FAILED",[{check:"REPORT_LOCALE_COPY",detail:"Reviewed German report wording is missing ("+key+")."}]);
}
const reversed=new Map<string,string>();for(const [en,de] of Object.entries(REVIEWED_GERMAN_REPORT_WORDS))if(!/\{\d+\}/.test(en)&&!reversed.has(norm(de)))reversed.set(norm(de),en);
export function englishReportControlText(value:unknown):string {const text=typeof value==='string'?value:String(value??'');return reversed.get(norm(text))??text;}
export function ownedReportWordMap<T extends Readonly<Record<string,string>>>(value:T):T {return Object.fromEntries(Object.entries(value).map(([key,text])=>[key,ownedReportText(text)])) as T;}
export function ownedOtsPresentation<T>(value:T):T {if(!value||typeof value!=='object')return value;const out={...value} as Record<string,unknown>;for(const key of ['status','word','label','title','sentence','boundary'])if(typeof out[key]==='string')out[key]=ownedReportText(out[key]);return out as T;}
export function ownedTrustDecision<T>(value:T):T {if(!value||typeof value!=='object')return value;const input=value as {signals?:unknown};if(!Array.isArray(input.signals))return value;return {...value,signals:input.signals.map(signal=>({...signal,label:ownedReportText(signal.label),summary:ownedReportText(signal.summary),detail:ownedReportText(signal.detail)}))} as T;}
export function ownedReportStructureLabel(value:string):string {return (value==='single'||value==='Single evidence item')?'Einzelnes Beweismittel':(value==='multipart'||value==='Multipart evidence package')?'Mehrteiliges Beweismittel':value;}

export function germanLocationLabel(value: string): string {
  return value === "Location recorded" ? "Standort aufgezeichnet" : value;
}

const custodyDisplayLabels = new Map<string, string>([
  ["Evidence record created.", "Beweismitteldatensatz erstellt."],
  ["Evidence record created", "Beweismitteldatensatz erstellt"],
  ["Upload authorization recorded (storage location reserved; no upload URL issued; bytes not yet confirmed)", "Upload-Berechtigung erfasst (Speicherplatz reserviert, noch keine Upload-URL ausgegeben, Dateiübertragung noch nicht bestätigt)"],
  ["Single evidence item completed", "Erfassung eines einzelnen Beweismittels abgeschlossen"],
  ["Identity snapshot recorded", "Identitätsdaten zum Erfassungszeitpunkt dokumentiert"],
  ["Cryptographic signature applied", "Kryptografische Signatur angebracht"],
  ["Trusted timestamp applied and validated", "Vertrauenswürdiger Zeitstempel angebracht und validiert"],
  ["Evidence record completed", "Beweismitteldatensatz abgeschlossen"],
  ["Event details are not printed in the report.", "Die Ereignisdetails werden im Bericht nicht angezeigt."],
  ["Object Lock retention applied to storage. Storage object cannot be altered or deleted before the retention deadline expires.", "Aufbewahrung mit Object Lock aktiviert. Das Speicherobjekt kann vor Ablauf der Aufbewahrungsfrist weder geändert noch gelöscht werden."],
  ["OpenTimestamps proof submitted; Bitcoin attestation pending", "OpenTimestamps-Nachweis eingereicht, Bitcoin-Bestätigung steht noch aus"],
]);

// Translate only recognized event text and field names. Keep values verbatim.
export function germanCustodySummary(value: string): string {
  const parts = value.split(" • ");
  const first = custodyDisplayLabels.get(parts[0] ?? "");
  if (!first) return value;
  parts[0] = first;
  const labels = new Map<string, string>([
    ["Items", "Elemente"], ["Size", "Größe"], ["Key", "Schlüssel"],
    ["Serial", "Seriennummer"], ["Submitted to calendars", "An Kalenderdienste übermittelt"],
    ["TSA generated (UTC)", "TSA-Erstellung (UTC)"], ["TSA validated (UTC)", "TSA-Validierung (UTC)"],
  ]);
  return parts.map((part, index) => {
    if (!index) return part;
    switch (part) {
      case "Mode: web upload authorization": return "Modus: Upload-Berechtigung über die Webanwendung";
      case "Authenticated email account · Personal workspace · Organization verification: not established": return "Authentifiziertes E-Mail-Konto · Persönlicher Arbeitsbereich · Organisationsverifizierung nicht nachgewiesen";
      case "Timestamp: Recorded, not validated": return "Zeitstempel: erfasst, nicht validiert";
      case "Custody reference time; TSA generation and validation times are stated separately": return "Referenzzeit der Verwahrungskette. Erstellung und Validierung des TSA-Zeitstempels werden separat ausgewiesen.";
      case "Completed by the record owner": return "Vom Inhaber des Datensatzes abgeschlossen";
      case "Acquisition: PROOVRA Web Upload": return "Erfassung: Upload über die PROOVRA-Webanwendung";
    }
    const pos = part.indexOf(": ");
    const label = pos > 0 ? labels.get(part.slice(0, pos)) : undefined;
    return label ? label + part.slice(pos) : part;
  }).join(" • ");
}
