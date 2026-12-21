// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {ownedOtsPresentation} from "../owned-german-copy.js";
/**
 * THE REPORT'S EIGHT EVIDENCE SIGNALS (2026-10-13).
 *
 * Trust Signal Analysis states the evidence record's own verification layers —
 * core integrity, digital signature, trusted timestamp, Bitcoin anchoring,
 * immutable storage, custody chain, account authentication and verification
 * package — one compact card each. Every status comes from the canonical
 * trust-decision state of that signal (and, for anchoring, from the canonical
 * OpenTimestamps state, ots-anchoring.ts; for account authentication, from
 * the canonical verification matrix's account row, built from the
 * submission-time identity snapshot); this module only chooses the words.
 * "Verified" is printed for a PASSED / VERIFIED state and nothing else;
 * Bitcoin anchoring says "Anchored" for a proof that resolves to ANCHORED.
 *
 * ONE VISUAL VOCABULARY (2026-10-14): the mark follows the tone, never the
 * other way round —
 *   success  ✓  positively verified
 *   neutral  i  recorded, not applicable or limited (never a failure look)
 *   warning  !  degraded, incomplete or needing attention
 *   danger   ×  failed verification
 */
import { isAccountAuthenticationVerified, presentOtsAnchoring, type TrustSignal, type TrustSignalKey, type VerificationMatrixRow } from "@proovra/shared";
import type { ReportViewModel } from "../types.js";
import { REPORT_SNAPSHOT_OTS_LABELS, REPORT_SNAPSHOT_OTS_SENTENCES } from "./ots-presentation.js";
export type SignalCardTone = "success" | "danger" | "warning" | "neutral";
export const SIGNAL_CARD_MARK: Readonly<Record<SignalCardTone, "✓" | "i" | "!" | "×">> = {
    success: "✓",
    neutral: "i",
    warning: "!",
    danger: "×",
};
export type SignalCard = {
    key: TrustSignalKey;
    label: string;
    /** The status word beside the label (Verified, Recorded, Pending, …). */
    status: string;
    mark: (typeof SIGNAL_CARD_MARK)[SignalCardTone];
    tone: SignalCardTone;
    /** The card's headline. */
    title: string;
    /** One concise supporting sentence. */
    sentence: string;
};
function toned(tone: SignalCardTone): Pick<SignalCard, "tone" | "mark"> {
    return { tone, mark: SIGNAL_CARD_MARK[tone] };
}
/** The original eight, in their original order. */
export const SIGNAL_CARD_ORDER: readonly TrustSignalKey[] = [
    "core_integrity",
    "signature",
    "trusted_timestamp",
    "bitcoin_anchoring",
    "immutable_storage",
    "custody_chain",
    "identity",
    "verification_package",
];
const LABELS: Readonly<Record<TrustSignalKey, string>> = {
    core_integrity: "Kernintegrit\u00E4t",
    signature: "Digitale Signatur",
    trusted_timestamp: "Vertrauensw\u00FCrdiger Zeitstempel",
    bitcoin_anchoring: "Bitcoin-Verankerung",
    immutable_storage: "Unver\u00E4nderbarer Speicher",
    custody_chain: "Verwahrungskette",
    identity: "Kontoauthentifizierung",
    verification_package: "Verifizierungspaket",
};
function verified(key: TrustSignalKey, title: string, sentence: string): SignalCard {
    return { key, label: LABELS[key], status: "Verifiziert", ...toned("success"), title, sentence };
}
/** A state that is not a pass: never green, never a check mark. */
function notPassed(signal: TrustSignal, status: string, title = signal.summary, sentence = firstSentence(signal.detail)): SignalCard {
    const tone: SignalCardTone = signal.state === "FAILED" ? "danger" : signal.state === "PENDING" || signal.state === "STALE" ? "warning" : "neutral";
    return { key: signal.key, label: LABELS[signal.key], status, ...toned(tone), title, sentence };
}
function firstSentence(text: string): string {
    const m = text.match(/^.*?[.!?](?=\s|$)/);
    return (m ? m[0] : text).trim();
}
const STATE_WORD: Readonly<Record<TrustSignal["state"], string>> = {
    PASSED: "Verifiziert",
    FAILED: "Fehlgeschlagen",
    PRESENT_NOT_INDEPENDENTLY_VERIFIED: "Erfasst",
    NOT_CHECKED: "Erfasst",
    PENDING: "Ausstehend",
    STALE: "Nicht verf\u00FCgbar",
    UNAVAILABLE: "Nicht verf\u00FCgbar",
    NOT_APPLICABLE: "Nicht zutreffend",
};
function matrixRow(vm: ReportViewModel, key: VerificationMatrixRow["key"]): VerificationMatrixRow | undefined {
    return vm.verificationMatrix.rows.find((row) => row.key === key);
}
const PROVIDER_ACCOUNT: Readonly<Record<string, string>> = {
    EMAIL: "E-Mail-Konto",
    GOOGLE: "Google-Konto",
    APPLE: "Apple-Konto",
};
/**
 * ACCOUNT AUTHENTICATION (2026-10-14). The status is the canonical matrix's
 * account row, built from the submission-time identity snapshot (custody
 * IDENTITY_SNAPSHOT_RECORDED), never from the account's current profile:
 * VERIFIED — green, "Verified" — only when that snapshot ties the submission
 * to an authenticated account whose verification it recorded and that is
 * internally consistent (verification-matrix identityRows). Anything else is
 * a neutral "Recorded" / "Not recorded" fact. The words describe the account
 * context only: never a real-world, government, organization or OAuth claim
 * the snapshot does not hold.
 */
function identityCard(vm: ReportViewModel): SignalCard {
    const base = { key: "identity" as const, label: LABELS.identity };
    const row = matrixRow(vm, "account_identity");
    const s = vm.acquisitionIdentity;
    const provider = (s?.authProvider ?? "").toUpperCase();
    const account = PROVIDER_ACCOUNT[provider] ?? "account";
    if (isAccountAuthenticationVerified(s)) {
        const organization = matrixRow(vm, "organization_verification")?.status === "VERIFIED";
        return {
            ...base,
            status: "Verifiziert",
            ...toned("success"),
            title: `Authentifiziertes ${account} bei Einreichung erfasst`,
            sentence: organization
                ? "Bei Einreichung wurde au\u00DFerdem eine Organisationsverifizierung erfasst. Sie verifiziert den Konto- und Organisationskontext, nicht die reale Identit\u00E4t der Person." : "Dies verifiziert den Kontokontext, nicht die tats\u00E4chliche Identit\u00E4t der Person.",
        };
    }
    if (!row || row.status === "UNAVAILABLE" || !s || s.basis === "UNAVAILABLE") {
        return {
            ...base,
            status: "Nicht erfasst",
            ...toned("neutral"),
            title: "Kontokontext nicht erfasst",
            sentence: "F\u00FCr diesen Datensatz ist keine Kontomomentaufnahme zum Einreichungszeitpunkt verf\u00FCgbar.",
        };
    }
    const recorded = (title: string, sentence: string): SignalCard => ({ ...base, status: "Erfasst", ...toned("neutral"), title, sentence });
    if (s.actorKind === "INTAKE_CONTRIBUTOR") {
        return recorded("\u00DCber einen sicheren Intake-Link eingereicht", "Die Identit\u00E4t der beitragenden Person wurde nicht verifiziert.");
    }
    if (s.actorKind === "GUEST_SESSION") {
        return recorded("Gastsitzung bei Einreichung erfasst", "F\u00FCr diese Einreichung wurde kein verifiziertes Konto verwendet.");
    }
    if (s.basis !== "OBSERVED_AT_CAPTURE") {
        return recorded(`${account.charAt(0).toUpperCase()}${account.slice(1)} im Datensatz erfasst`, "Es ist nicht an den Einreichungszeitpunkt gebunden und wird daher nicht als verifiziert angezeigt.");
    }
    if (provider === "EMAIL" && (s.emailVerified === false || s.identityLevel === "BASIC_ACCOUNT")) {
        return recorded("E-Mail-Konto bei Einreichung erfasst", "Seine E-Mail-Adresse war bei Einreichung nicht verifiziert.");
    }
    return recorded(`${account.charAt(0).toUpperCase()}${account.slice(1)} bei Einreichung erfasst`, "Die erfassten Kontofakten belegen nicht, dass es bei Einreichung verifiziert war.");
}
/**
 * THE PAIRED VERIFICATION PACKAGE (2026-10-14). The package of report vN is
 * built AFTER this PDF is rendered and committed — it embeds these exact
 * bytes and its seal covers them — so the PDF cannot have verified it (doing
 * so would be circular). The card states only the pairing the generator
 * decided before rendering, as a neutral fact: the package for THIS report
 * version (verificationPackageVersion = the report's version), or that none
 * is issued with this version. It never attests to the package's existence,
 * completeness or seal; those are checked from the package itself.
 */
function packageCard(vm: ReportViewModel): SignalCard {
    const base = { key: "verification_package" as const, label: LABELS.verification_package, ...toned("neutral") };
    const pkg = vm.verificationPackageIntegrity.version;
    if (pkg === vm.version) {
        return {
            ...base,
            status: "Zugeordnet",
            title: `Verifizierungspaket v${vm.version} wird nach diesem Bericht erstellt`,
            sentence: "Dieser Bericht kann ein nach ihm versiegeltes Paket nicht verifizieren. Pr\u00FCfen Sie dessen Versiegelung mit den Befehlen in der README-Datei des Pakets.",
        };
    }
    return {
        ...base,
        status: "Nicht enthalten",
        title: `Mit Bericht v${vm.version} wird kein Verifizierungspaket ausgestellt`,
        sentence: pkg != null
            ? "Ein fr\u00FCheres Verifizierungspaket deckt diese Berichtsversion nicht ab." : "Die Integrit\u00E4tsmaterialien werden in diesem Bericht einzeln bewertet.",
    };
}
function card(signal: TrustSignal, vm: ReportViewModel): SignalCard {
    const word = STATE_WORD[signal.state];
    switch (signal.key) {
        case "core_integrity":
            return signal.state === "PASSED"
                ? verified(signal.key, "Kernintegrit\u00E4t verifiziert", "Die erfassten Hashwerte, der kanonische Fingerabdruck und die signierten Referenzen stimmen f\u00FCr die aufbewahrten Dateien \u00FCberein.")
                : notPassed(signal, word);
        case "signature":
            return signal.state === "PASSED"
                ? verified(signal.key, "Datensatzsignatur verifiziert", "Die Ed25519-Signatur ist anhand des registrierten \u00F6ffentlichen Schl\u00FCssels \u00FCber dem kanonischen Fingerabdruck verifizierbar.")
                : notPassed(signal, word);
        case "trusted_timestamp":
            return signal.state === "PASSED"
                ? verified(signal.key, "RFC-3161-Zeitstempel verifiziert", "Das Token, sein Nachrichten-Hash und seine Zertifikatskette wurden validiert.")
                : notPassed(signal, word);
        case "bitcoin_anchoring": {
            // "Bitcoin anchoring": the canonical state word and its one sentence.
            // The canonical verification: ✓ only when independently verified
            // against the Bitcoin main chain. Concise: no hash on the card.
            const p = ownedOtsPresentation(presentOtsAnchoring(vm.canonicalMaterials.otsState));
            return {
                key: signal.key,
                label: LABELS[signal.key],
                status: p.status,
                ...toned(p.tone === "success" ? "success" : p.tone === "danger" ? "danger" : "neutral"),
                // AUD-48 (2026-10-20) — the PDF is a snapshot: an outage at render
                // time is stated as of issue (report snapshot wording).
                title: REPORT_SNAPSHOT_OTS_LABELS[vm.canonicalMaterials.otsState.verification] ?? p.label,
                sentence: REPORT_SNAPSHOT_OTS_SENTENCES[vm.canonicalMaterials.otsState.verification] ?? p.sentence,
            };
        }
        case "immutable_storage":
            return signal.state === "PASSED"
                ? verified(signal.key, "Unver\u00E4nderliche Aufbewahrung verifiziert", "Das Lesen des gespeicherten Objekts best\u00E4tigte eine Compliance-Aufbewahrungssperre mit einem in der Zukunft liegenden Aufbewahrungsende.")
                : notPassed(signal, word);
        case "custody_chain":
            return signal.state === "PASSED"
                ? verified(signal.key, signal.summary, "Jeder Hash eines Verwahrungsereignisses wurde neu berechnet und stimmte in der Kettenreihenfolge \u00FCberein.")
                : notPassed(signal, word);
        case "identity":
            return identityCard(vm);
        case "verification_package":
            return packageCard(vm);
        default:
            return notPassed(signal, word);
    }
}
/** The eight evidence signal cards, in the original order. */
export function buildSignalCards(vm: ReportViewModel): SignalCard[] {
    const byKey = new Map(vm.trustDecision.signals.map((s) => [s.key, s]));
    return SIGNAL_CARD_ORDER.flatMap((key) => {
        const signal = byKey.get(key);
        return signal ? [card(signal, vm)] : [];
    });
}
