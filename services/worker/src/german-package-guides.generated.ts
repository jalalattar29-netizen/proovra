// GENERATED from reviewed English guide functions; run scripts/generate-german-package-guides.mjs --check.
// Canonical state, identifiers, dynamic values, commands and cryptographic materials are not translated.
import { TSA_VALIDATED_QUALIFICATION_STATEMENT, type DisclosureProfile, type PackageAcquisitionIdentity } from "@proovra/shared";
import { type AnchorMode as SharedAnchorMode, type OtsState, type OtsVerificationKey, type TrustSignal, getReviewerEvidenceCategories, getReviewerEvidenceTypeLabel, normalizePartArtifactClass, 
// Format 5 — the seal that binds every entry, including the report.
PACKAGE_FORMAT_VERSION_SEALED, 
// 2026-10-29 — wire contract D: user evidence items vs technical parts.
projectEvidenceArtifacts, SCREEN_RECORDING_COMBINED_ASSET_KIND } from "@proovra/shared";
import { captureMethodDisplayLabel } from "@proovra/shared-runtime/technical-metadata";
const DISCLOSURE_PROFILE_LABELS: Readonly<Record<DisclosureProfile | "LEGACY", string>> = {
    FULL_FORENSIC: "Vollst\u00E4ndiges forensisches Paket",
    EXTERNAL_DISCLOSURE: "Paket zur externen Offenlegung",
    LEGACY: "Vollst\u00E4ndiges Paket (vor Einf\u00FChrung der Offenlegungsprofile ausgestellt)"
};
const DISCLOSURE_PROFILE_DESCRIPTIONS: Readonly<Record<DisclosureProfile, string>> = {
    FULL_FORENSIC: "Originaldateien, ausgestellter Bericht, vollst\u00E4ndige Nutzdaten der Beweismittelkette, Identit\u00E4ts- und Speicherangaben sowie s\u00E4mtliches Verifizierungsmaterial. F\u00FCr berechtigte Unterlagenverantwortliche und Ermittler.",
    EXTERNAL_DISCLOSURE: "S\u00E4mtliche kryptografischen Bindungen und Verifizierungsmaterialien; personenbezogene Kennungen, Datensatzbeschreibungen und interne Infrastruktur sind entfernt. Dateien werden nach Position benannt. Originaldateien und Bericht werden zur\u00FCckgehalten; ihre SHA-256-Werte sind enthalten, damit separat empfangene Dateien gepr\u00FCft werden k\u00F6nnen."
};
// ---------------------------------------------------------------------------
// THE WORDS — every surface prints these (English; OTS_ANCHORING_COPY carries de/ar).
// ---------------------------------------------------------------------------
/**
 * The status word beside "Bitcoin anchoring", per lifecycle state. ANCHORED
 * means only that the proof names a block: it is "Attestation recorded".
 */
const OTS_STATE_WORDS: Readonly<Record<OtsState, string>> = {
    NOT_REQUESTED: "Nicht angefordert",
    PENDING: "Ausstehend",
    ANCHORED: "Best\u00E4tigung erfasst",
    FAILED: "Fehlgeschlagen",
    UNAVAILABLE: "Nicht verf\u00FCgbar"
};
/** The one concise sentence, per lifecycle state (no chain facts). */
const OTS_STATE_SENTENCES: Readonly<Record<OtsState, string>> = {
    NOT_REQUESTED: "F\u00FCr diesen Datensatz wurde keine OpenTimestamps-Verankerung angefordert.",
    PENDING: "Bei OpenTimestamps-Kalendern eingereicht; noch keine Bitcoin-Best\u00E4tigung.",
    ANCHORED: "Der Nachweis nennt einen Bitcoin-Block; PROOVRA hat ihn nicht gegen die Bitcoin-Hauptkette gepr\u00FCft.",
    FAILED: "Die Bitcoin-Verankerung wurde f\u00FCr diesen Datensatz nicht abgeschlossen.",
    UNAVAILABLE: "Das OpenTimestamps-Nachweismaterial kann derzeit nicht gelesen werden."
};
const PROOVRA_MULTIPART_REVIEWER_EXPLANATION = "Dieser Beweismitteldatensatz enth\u00E4lt mehrere aufbewahrte Dateien. Der \u00FCbergeordnete Integrit\u00E4ts-Hash wird aus den geordneten SHA-256-Hashwerten der enthaltenen Beweismittelteile berechnet. Kein einzelner Originaldatei-Hash repr\u00E4sentiert den gesamten Datensatz.";
const PROOVRA_MULTIPART_RECOMPUTATION_NOTE = "Jeder Teil hat weiterhin seinen eigenen SHA-256-Wert. Der Hash des mehrteiligen Manifests kann aus den geordneten Hashwerten der einzelnen Teile neu berechnet werden.";
const PROOVRA_MULTIPART_LEGAL_BOUNDARY_NOTE = "Dies verifiziert die erfasste Integrit\u00E4t, nicht den tats\u00E4chlichen Wahrheitsgehalt oder die Echtheit der urspr\u00FCnglichen Ger\u00E4teaufnahme.";
type VerificationEvidenceFile = {
    name: string;
    /** Optional: present only on legacy/in-memory callers. ORIGINAL parts are
     *  STREAMED from storage (storageBucket/storageKey + sha256 + sizeBytes). */
    buffer?: Buffer | null;
    sha256?: string | null;
    mimeType?: string | null;
    sizeBytes?: number | null;
    originalFileName?: string | null;
    partIndex?: number | null;
    storageBucket?: string | null;
    storageKey?: string | null;
    /** ET-PKG-15 — the version the integrity pre-read hashed; the package streams it. */
    storageVersionId?: string | null;
    storageRegion?: string | null;
    storageObjectLockMode?: string | null;
    storageObjectLockRetainUntilUtc?: string | null;
    storageObjectLockLegalHoldStatus?: string | null;
    artifactRole?: "primary_evidence" | "supporting_evidence" | "attachment" | null;
    artifactRoleSource?: string | null;
    checklistStepId?: string | null;
    checklistStepLabel?: string | null;
    sourceLabel?: string | null;
    /** UC-0 — EvidencePart.artifactClass (ORIGINAL | CAPTURE_MANIFEST). */
    artifactClass?: string | null;
};

type AnchorMode = SharedAnchorMode;

type VerificationPackageMetadata = {
    title?: string | null;
    rawEvidenceType?: string | null;
    rawEvidenceTypeSource?: string | null;
    reviewerEvidenceType?: string | null;
    evidenceStructure?: string | null;
    itemCount?: number | null;
    // Phase D Blocker 5 — multipart hash semantics surfaced as first-class
    // package metadata. Reviewers must be able to tell from the package
    // alone whether evidence.fileSha256 is the SHA-256 of an original file
    // (single_file) or a synthetic composite of per-part SHA-256s
    // (multipart_composite, with multipartManifestSha256 reproducible).
    hashSemantics?: string | null;
    multipartManifestSha256?: string | null;
    fileSha256Label?: string | null;
    contentCategories?: string[] | null;
    imageCount?: number | null;
    videoCount?: number | null;
    audioCount?: number | null;
    pdfCount?: number | null;
    textCount?: number | null;
    otherCount?: number | null;
    mimeType?: string | null;
    evidenceStatus?: string | null;
    verificationStatus?: string | null;
    captureMethod?: string | null;
    identityLevelSnapshot?: string | null;
    submittedByEmail?: string | null;
    /** Intake only: the link issuer's email, by role (closure re-audits R-1 / R-2). */
    linkIssuerEmail?: string | null;
    submittedByAuthProvider?: string | null;
    /**
     * THE acquisition identity snapshot's facts (creation-time custody event):
     * who acted, on what footing, recorded when. No email, user id or name —
     * those stay in the role-safe fields above.
     */
    acquisitionIdentity?: PackageAcquisitionIdentity | null;
    /** True when this evidence was acquired via a Secure Intake Link. Drives
     *  role-safe labeling of the submitter/capture-method fields in
     *  case-metadata.json + original-linkage.json (the identity-snapshot email
     *  is the LINK CREATOR / workspace owner, NOT the remote contributor). */
    isIntake?: boolean | null;
    /**
     * UC-0 — Evidence.acquisitionMode as snapshotted for this output. The ONE
     * source of every capture-method / acquisition label in the package.
     */
    acquisitionMode?: string | null;
    createdAtUtc?: string | null;
    capturedAtUtc?: string | null;
    deviceTimeIso?: string | null;
    uploadedAtUtc?: string | null;
    signedAtUtc?: string | null;
    reportGeneratedAtUtc?: string | null;
    storageRegion?: string | null;
    storageObjectLockMode?: string | null;
    storageObjectLockRetainUntilUtc?: string | null;
    storageObjectLockLegalHoldStatus?: string | null;
    storageImmutable?: boolean | null;
    tsaStatus?: string | null;
    otsStatus?: string | null;
    verificationPackageVersion?: number | null;
    recordedIntegrityVerifiedAtUtc?: string | null;
    caseId?: string | null;
    caseName?: string | null;
    matterNumber?: string | null;
    clientName?: string | null;
    /** Organization-supplied customer identifier; see buildCaseMetadata. */
    customerId?: string | null;
    reviewer?: string | null;
    jurisdiction?: string | null;
    retentionPolicy?: string | null;
    workspaceId?: string | null;
    organizationId?: string | null;
    teamId?: string | null;
    ownerUserId?: string | null;
    captureLocation?: {
        lat?: number | null;
        lng?: number | null;
        accuracyMeters?: number | null;
        /** Provenance — drives the package's source label. Null is treated
         * as the historical CAPTURE label for byte-identical legacy output. */
        locationSource?: string | null;
        /** A location request outcome recorded in the custody chain. */
        requestOutcome?: string | null;
        /** The collection plan's location requirement. */
        requirement?: string | null;
        /** AUD-37 — the device's provider marked the fix as mocked. */
        providerReportedMock?: boolean | null;
    } | null;
};

function safeText(value: string | null | undefined, fallback = "N/A"): string {
    const text = typeof value === "string" ? value.trim() : "";
    // A stored "null" / "undefined" (a stringified absent value) is absent: the
    // package's human-readable material never prints it as text.
    if (/^(?:null|undefined)$/i.test(text))
        return fallback;
    return text || fallback;
}

function buildReviewerEvidenceMetadata(metadata: VerificationPackageMetadata) {
    return {
        rawEvidenceType: metadata.rawEvidenceType ?? null,
        rawEvidenceTypeSource: metadata.rawEvidenceTypeSource ?? null,
        reviewerEvidenceType: metadata.reviewerEvidenceType ??
            getReviewerEvidenceTypeLabel({
                itemCount: metadata.itemCount ?? null,
                structure: metadata.evidenceStructure === "Multipart evidence package"
                    ? "multipart"
                    : metadata.evidenceStructure === "Single evidence item"
                        ? "single"
                        : null,
                imageCount: metadata.imageCount ?? null,
                videoCount: metadata.videoCount ?? null,
                audioCount: metadata.audioCount ?? null,
                pdfCount: metadata.pdfCount ?? null,
                textCount: metadata.textCount ?? null,
                otherCount: metadata.otherCount ?? null,
                evidenceType: metadata.rawEvidenceType ?? null,
                mimeType: metadata.mimeType ?? null,
            }),
        evidenceStructure: metadata.evidenceStructure ??
            ((metadata.itemCount ?? 0) > 1
                ? "Multipart evidence package"
                : "Single evidence item"),
        itemCount: metadata.itemCount ?? null,
        contentCategories: metadata.contentCategories ??
            getReviewerEvidenceCategories({
                itemCount: metadata.itemCount ?? null,
                structure: metadata.evidenceStructure === "Multipart evidence package"
                    ? "multipart"
                    : metadata.evidenceStructure === "Single evidence item"
                        ? "single"
                        : null,
                imageCount: metadata.imageCount ?? null,
                videoCount: metadata.videoCount ?? null,
                audioCount: metadata.audioCount ?? null,
                pdfCount: metadata.pdfCount ?? null,
                textCount: metadata.textCount ?? null,
                otherCount: metadata.otherCount ?? null,
                evidenceType: metadata.rawEvidenceType ?? null,
                mimeType: metadata.mimeType ?? null,
            }),
        imageCount: metadata.imageCount ?? null,
        videoCount: metadata.videoCount ?? null,
        audioCount: metadata.audioCount ?? null,
        pdfCount: metadata.pdfCount ?? null,
        textCount: metadata.textCount ?? null,
        otherCount: metadata.otherCount ?? null,
    };
}

export type OtsPackageArtifactCompanion = {
    schema: "PROOVRA_OPENTIMESTAMPS_STATE";
    version: 3;
    /** THE canonical state (packages/shared ots-anchoring.ts). */
    state: OtsState;
    /** THE canonical verification: CHAIN_VERIFIED only from an independent Bitcoin-chain check. */
    verification: OtsVerificationKey;
    title: string;
    status: string;
    label: string;
    sentence: string;
    failureCode: string | null;
    failureLabel: string | null;
    /** The record's evidence digest: the SHA-256 of fingerprint.json. */
    evidenceDigest: {
        algorithm: "sha256";
        hex: string | null;
        file: "fingerprint.json";
    };
    /** The digest the INCLUDED proof commits to, read from its bytes. */
    committedDigest: {
        algorithm: "sha256";
        hex: string;
        matchesEvidenceDigest: boolean;
    } | null;
    proof: {
        file: "opentimestamps-proof.ots";
        sha256: string;
        sizeBytes: number;
    } | null;
    attestation: {
        type: "BITCOIN_BLOCK_HEADER" | "PENDING_CALENDAR";
        bitcoinBlockHeight: number | null;
        /** Only when the executed proof path derives it. */
        bitcoinTxid: string | null;
        merkleRootHex: string | null;
        pendingCalendarCount: number;
    } | null;
    calendar: string | null;
    submittedAtUtc: string | null;
    /** When PROOVRA recorded ANCHORED — not a Bitcoin block time. */
    anchoredRecordedAtUtc: string | null;
    upgradedAtUtc: string | null;
    validator: string;
    /** Stated for an ANCHORED proof: what PROOVRA does and does not establish. */
    boundary: string | null;
    otsClient: string | null;
    /**
     * The independent Bitcoin-chain check of the INCLUDED proof (bounded; no
     * node address, user or secret). null when no check is recorded for it.
     */
    chainVerification: {
        status: string;
        failureCode: string | null;
        chain: "main";
        blockHeight: number | null;
        blockHash: string | null;
        blockTimeUtc: string | null;
        confirmations: number | null;
        minConfirmations: number | null;
        checkedAtUtc: string | null;
        verifiedAtUtc: string | null;
        verifier: string | null;
    } | null;
};

/**
 * Single source of truth for the reviewer-facing capture-method label emitted
 * anywhere in the package (case-metadata, original-linkage,
 * court-admissibility-checklist, system-process-declaration, canonical-record).
 * Intake → "Secure Intake Link"; otherwise the flow-aware display label
 * (e.g. "PROOVRA Web Upload"). The internal structure enum (MULTIPART_PACKAGE,
 * BULK_IMPORT, …) is NEVER surfaced as a capture method.
 */
function resolvePackageCaptureMethodLabel(metadata: VerificationPackageMetadata): string | null {
    return captureMethodDisplayLabel({
        acquisitionMode: metadata.acquisitionMode ?? null,
        isIntake: metadata.isIntake === true,
    });
}

/** COMBINE — how the package names the derived combined review video. */
const COMBINED_REVIEW_VIDEO_PACKAGE_LABEL = "Kombiniertes Pr\u00FCfvideo (aus den Originalsegmenten abgeleitet; kein Original)";

/** The README line for a COMPLETED combined review video (null when there is none). */
function combinedReviewVideoReadmeLine(chain: import("@proovra/shared").ProvenanceChain | null | undefined): string | null {
    const combined = (chain?.derivedArtifacts ?? []).find((d) => d.assetKind === SCREEN_RECORDING_COMBINED_ASSET_KIND && d.status === "COMPLETED");
    if (!combined)
        return null;
    const sources = Array.isArray(combined.sourcePartIndexes) ? combined.sourcePartIndexes.length : null;
    return `- ${COMBINED_REVIEW_VIDEO_PACKAGE_LABEL}: SHA-256 ${combined.derivedSha256 ?? "nicht erfasst"}${sources !== null ? `, aus ${sources} Quellsegment${sources === 1 ? "" : "en"}` : ""}. Die Herkunftsverkn\u00FCpfung steht in derived/derived-manifest.json; die Videodatei selbst ist nicht in diesem Paket enthalten.`;
}

/**
 * THE README'S BITCOIN ANCHORING SECTION (2026-10-13): what PROOVRA
 * established, and what an external reviewer can do with their own tools.
 */
function buildAnchorReadmeSection(params: {
    ots: OtsPackageArtifactCompanion | null;
}): string {
    const ots = params.ots;
    if (!ots) {
        return `BITCOIN-VERANKERUNG (OPENTIMESTAMPS)

Status: ${OTS_STATE_WORDS.NOT_REQUESTED}. ${OTS_STATE_SENTENCES.NOT_REQUESTED}`;
    }
    const established: string[] = [];
    const chain = ots.chainVerification;
    if (ots.state === "ANCHORED") {
        established.push(ots.committedDigest ? `Der Nachweis bindet den Datensatz-Fingerabdruck ${ots.committedDigest.hex} (den SHA-256-Wert von fingerprint.json). Er bindet die Dateien \u00FCber diesen signierten Fingerabdruck und ist daher nicht der Datei-Hash.` : "", ots.attestation?.bitcoinBlockHeight != null ? `Im Nachweis genannte Bitcoin-Blockh\u00F6he: ${ots.attestation.bitcoinBlockHeight}.` : "", ots.attestation?.bitcoinTxid ? `Aus dem Nachweis abgeleitete Bitcoin-Transaktion: ${ots.attestation.bitcoinTxid}.` : "", ots.anchoredRecordedAtUtc ? `PROOVRA erfasste die Best\u00E4tigung am ${ots.anchoredRecordedAtUtc} (ein PROOVRA-Zeitpunkt, keine Bitcoin-Blockzeit).` : "");
        if (ots.verification === "CHAIN_VERIFIED" && chain) {
            established.push(`Von PROOVRA gegen die Bitcoin-Hauptkette gepr\u00FCft: Die kryptografische Bindung im Nachweis entspricht der Merkle-Wurzel von Block ${chain.blockHeight} (${chain.blockHash}), mit ${chain.confirmations} Best\u00E4tigungen zum Zeitpunkt ${chain.checkedAtUtc}.`, chain.blockTimeUtc ? `Bitcoin-Blockzeit: ${chain.blockTimeUtc}.` : "", chain.verifier ? `Pr\u00FCfinstanz f\u00FCr die Blockchain: ${chain.verifier}.` : "");
        }
        else if (ots.verification === "CHAIN_CONFIRMATIONS_PENDING" && chain) {
            established.push(`Der Nachweis stimmt mit Bitcoin-Block ${chain.blockHeight} (${chain.blockHash}) \u00FCberein; ${chain.confirmations} von ${chain.minConfirmations ?? "den erforderlichen"} Best\u00E4tigungen wurden am ${chain.checkedAtUtc} erfasst.`);
        }
        else if (ots.verification === "CHAIN_FAILED" && chain) {
            established.push(`Bitcoin-Pr\u00FCfung fehlgeschlagen (${chain.failureCode ?? "Widerspruch zur Blockchain"}): Der Nachweis stimmt nicht mit dem referenzierten Block in der aktiven Bitcoin-Hauptkette \u00FCberein.`);
        }
        else {
            established.push("Nicht unabh\u00E4ngig gegen Bitcoin gepr\u00FCft: PROOVRA hat den Nachweis nicht mit der Bitcoin-Hauptkette verglichen.");
        }
        if (ots.boundary)
            established.push(ots.boundary);
    }
    else if (ots.state === "PENDING") {
        established.push("Der Datensatz-Fingerabdruck wurde bei OpenTimestamps-Kalendern eingereicht. Der enthaltene Nachweis tr\u00E4gt noch keine Bitcoin-Blockbest\u00E4tigung.", ots.committedDigest ? `Der Nachweis bindet den Datensatz-Fingerabdruck ${ots.committedDigest.hex} (den SHA-256-Wert von fingerprint.json). Er bindet die Dateien \u00FCber diesen signierten Fingerabdruck und ist daher nicht der Datei-Hash.` : "");
    }
    else if (ots.state === "FAILED") {
        established.push(ots.failureLabel ?? "Die Bitcoin-Verankerung wurde f\u00FCr diesen Datensatz nicht abgeschlossen.");
    }
    else {
        established.push(ots.failureLabel ?? "Das OpenTimestamps-Nachweismaterial kann derzeit nicht gelesen werden.");
    }
    if (ots.proof)
        established.push(`opentimestamps-proof.ots SHA-256: ${ots.proof.sha256}. Validiert durch ${ots.validator}.`);
    const reviewer = ots.proof && ots.committedDigest
        ? `
WAS EINE EXTERNE PR\u00DCFPERSON TUN KANN
Werkzeug: der OpenTimestamps-Client (pip install opentimestamps-client)${ots.otsClient ? `; PROOVRA f\u00FChrte ${ots.otsClient} aus` : ""}.
1) Den Hash pr\u00FCfen, den der Nachweis bindet (offline):
   sha256sum fingerprint.json
   Das Ergebnis muss ${ots.committedDigest.hex} entsprechen.
2) Pr\u00FCfen, ob die Nachweisdatei der von PROOVRA gespeicherten Datei entspricht (offline):
   sha256sum opentimestamps-proof.ots
   Das Ergebnis muss ${ots.proof.sha256} entsprechen.
3) Die Operationen und Best\u00E4tigungen des Nachweises untersuchen (offline):
   ots info opentimestamps-proof.ots
${ots.state === "ANCHORED"
            ? `4) Die Bitcoin-Blockbest\u00E4tigung unabh\u00E4ngig gegen einen Bitcoin-Knoten pr\u00FCfen, den SIE betreiben oder dem Sie vertrauen:
   ots --bitcoin-node <your node> verify -d ${ots.committedDigest.hex} opentimestamps-proof.ots${ots.verification === "CHAIN_VERIFIED" && chain
                ? `
   PROOVRAs eigene Pr\u00FCfung ergab Block ${chain.blockHeight} (${chain.blockHash}); Ihr Knoten sollte denselben Block melden.` : "\n   PROOVRA hat diese Best\u00E4tigung nicht unabh\u00E4ngig gegen die Bitcoin-Hauptkette gepr\u00FCft."}` : "4) Der Nachweis tr\u00E4gt noch keine Bitcoin-Best\u00E4tigung. Ein sp\u00E4teres `ots upgrade opentimestamps-proof.ots` kann eine hinzuf\u00FCgen; pr\u00FCfen Sie sie anschlie\u00DFend wie oben gegen einen Knoten, den Sie betreiben oder dem Sie vertrauen."}` : "";
    return `BITCOIN-VERANKERUNG (OPENTIMESTAMPS)

Status: ${ots.label}. ${ots.sentence}

WAS PROOVRA FESTGESTELLT HAT
${established.filter(Boolean).map((l) => `- ${l}`).join("\n")}
${reviewer}`;
}

/**
 * Wire contract D (2026-10-29) — how many EVIDENCE ITEMS a user sees in the
 * package's files: one continuous screen recording is one item however many
 * parts it was stored as; a capture record is never an item. Additive and
 * presentation-only: the files, their paths (evidence-parts/), order and
 * digests are unchanged, and `partCount` stays the technical file count.
 */
function packageUserItemCount(evidenceFiles: VerificationEvidenceFile[], acquisitionMode: string | null | undefined): number {
    const projection = projectEvidenceArtifacts({
        acquisitionMode: acquisitionMode ?? null,
        parts: evidenceFiles.map((file, index) => ({
            partIndex: file.partIndex ?? index,
            artifactClass: normalizePartArtifactClass(file.artifactClass),
        })),
    });
    return Math.max(1, projection.counts.userItems);
}

/**
 * THE README timestamp line (2026-10-18): the TSA truth from the shared
 * reading — the package trust decision's trusted-timestamp signal
 * (resolveTsaTrustState, with the retained-token qualifier) — never from a raw
 * status word. A token whose validation FAILED is never "not validated", and a
 * kept token that was never validated is never a failure.
 */
function readmeTimestampTruth(signal: Pick<TrustSignal, "state" | "qualifiers"> | null | undefined): "VALIDATED" | "VALIDATED_FROM_RETAINED_TOKEN" | "TOKEN_KEPT_NOT_VALIDATED" | "VALIDATION_FAILED" | "PENDING" | "NOT_OBTAINED" {
    switch (signal?.state) {
        case "PASSED":
            return signal.qualifiers?.includes("VALIDATED_FROM_RETAINED_TOKEN") ? "VALIDATED_FROM_RETAINED_TOKEN" : "VALIDATED";
        case "PRESENT_NOT_INDEPENDENTLY_VERIFIED":
        case "NOT_CHECKED":
            return "TOKEN_KEPT_NOT_VALIDATED";
        case "FAILED":
            return "VALIDATION_FAILED";
        case "PENDING":
        case "STALE":
            return "PENDING";
        default:
            return "NOT_OBTAINED";
    }
}

function buildReadmeTimestampLine(params: {
    hasTimestampToken: boolean;
    timestampSignal: Pick<TrustSignal, "state" | "summary" | "qualifiers"> | null;
    timestampStateLabel: string | null;
    hasTimestampValidationRecord: boolean;
    evidenceFileSha256: string | null;
}): string {
    const truth = readmeTimestampTruth(params.timestampSignal);
    const digest = params.evidenceFileSha256;
    const validationRecord = params.hasTimestampValidationRecord
        ? " timestamp-validation.json dokumentiert den eingegrenzten Validierungsstand." : "";
    if (params.hasTimestampToken) {
        const what = truth === "VALIDATED_FROM_RETAINED_TOKEN"
            ? "die bei der Einreichung empfangene und aufbewahrte RFC-3161-Antwort (DER), die PROOVRA sp\u00E4ter anhand dieses aufbewahrten Tokens validierte" : "die von PROOVRA validierte RFC-3161-Antwort (DER)";
        return `timestamp.tsr
In diesem Paket enthalten: ${what}. timestamp-validation.json dokumentiert, was diese Validierung festgestellt hat \u2014 Signatur, Zertifikatskette bis zum konfigurierten Vertrauensanker von PROOVRA, G\u00FCltigkeit des Signierers zum gestempelten Zeitpunkt, Nachrichten-Hash, Nonce und Richtlinie \u2014 und was nicht (der qualifizierte Status wurde nicht bewertet). Der best\u00E4tigte Hash steht als evidenceFileSha256 in package-manifest.json${digest ? ` (${digest})` : ""}. Siehe unten \u201EPR\u00DCFSTUFEN F\u00DCR ZEITSTEMPEL\u201C und \u201EBEFEHLE\u201C.`;
    }
    const label = (params.timestampSignal?.summary ?? "").trim() || params.timestampStateLabel || "Nicht erfasst";
    const statement: Record<ReturnType<typeof readmeTimestampTruth>, string> = {
        VALIDATED: " Es wurde validiert, aber das Token ist in diesem Paket nicht enthalten.",
        VALIDATED_FROM_RETAINED_TOKEN: " Es wurde sp\u00E4ter anhand des bei der Einreichung aufbewahrten Zeitstempel-Tokens validiert, aber das Token ist in diesem Paket nicht enthalten.",
        TOKEN_KEPT_NOT_VALIDATED: " Eine Antwort des Zeitstempeldienstes wurde empfangen und aufbewahrt, aber nicht validiert. Sie wird daher nicht als vertrauensw\u00FCrdiger Zeitstempel dargestellt und ist nicht enthalten.",
        VALIDATION_FAILED: " Eine Antwort des Zeitstempeldienstes wurde empfangen, ihre Validierung schlug jedoch fehl. Sie darf daher nicht als vertrauensw\u00FCrdiger Zeitstempel herangezogen werden und ist nicht enthalten.",
        PENDING: " Der vertrauensw\u00FCrdige Zeitstempel war bei Zusammenstellung dieses Pakets noch nicht abgeschlossen.",
        NOT_OBTAINED: " F\u00FCr diesen Datensatz wurde kein vertrauensw\u00FCrdiger Zeitstempel erlangt.",
    };
    return `timestamp.tsr
In diesem Paket nicht enthalten. Vertrauensw\u00FCrdiger Zeitstempel: ${label}.${statement[truth]}${validationRecord} Die Integrit\u00E4tspr\u00FCfung st\u00FCtzt sich weiterhin auf Hashwerte, digitale Signatur, aufbewahrte Originale, die Kontinuit\u00E4t der Beweismittelkette und verf\u00FCgbares Verankerungsmaterial.`;
}

function buildReadme(params: {
    evidenceFiles: VerificationEvidenceFile[];
    anchorMode: AnchorMode;
    anchorStatusLabel: string;
    anchorIncluded: boolean;
    anchorProvider?: string | null;
    evidenceId?: string;
    reportVersion?: number;
    signingKeyId?: string;
    signingKeyVersion?: number;
    hasReportArtifact: boolean;
    hasTimestampToken: boolean;
    /** THE package trust decision's trusted-timestamp signal (resolveTsaTrustState). */
    timestampSignal?: Pick<TrustSignal, "state" | "summary" | "qualifiers"> | null;
    ots?: OtsPackageArtifactCompanion | null;
    metadata: VerificationPackageMetadata;
    /** From the seal: when the report was issued and this package assembled. */
    chronology?: {
        reportIssuedAtUtc: string;
        packageAssembledAtUtc: string;
        proofMaterialsObservedAtUtc: string;
        assembly: "WITH_REPORT_ISSUE" | "AFTER_REPORT_ISSUE";
    } | null;
    /** False only when the record's canonical verification page was withdrawn at assembly. */
    publicVerificationPublished?: boolean | null;
    packageId?: string | null;
    disclosureProfile?: DisclosureProfile;
    supersedesPackage?: {
        packageId: string;
        reportVersion: number;
    } | null;
    sourceFullPackageId?: string | null;
    packageVerificationUrl?: string | null;
    recordVerificationUrl?: string | null;
    /** package-manifest.json → evidenceFileSha256 (the certified digest). */
    evidenceFileSha256?: string | null;
    /** The record's timestamp trust state label (resolveTsaTrustState). */
    timestampStateLabel?: string | null;
    hasTimestampValidationRecord?: boolean;
    /** The in-package name of the single original file (FULL profile). */
    singleEvidenceEntryName?: string | null;
    /** SHA-256 of the canonical fingerprint (the evidence signature's message). */
    fingerprintHash?: string | null;
}): string {
    const profile: DisclosureProfile = params.disclosureProfile ?? "FULL_FORENSIC";
    const external = profile === "EXTERNAL_DISCLOSURE";
    const digest = params.evidenceFileSha256 ?? null;
    // CANONICAL VERIFICATION IDENTITY (owner decision 2026-10-14) — every
    // record with an issued report has a permanent verification page that opens
    // without login. Only a legal/privacy/security withdrawal makes it answer
    // "withdrawn", and the package says so when that was the case at assembly.
    const recordVerifyLine = params.recordVerificationUrl
        ? `
   Verifizierungsseite des Datensatzes (derselbe Link wie im QR-Code des Berichts):
   ${params.recordVerificationUrl}
   Sie pr\u00FCft den Datensatz und seine Artefakte ohne Anmeldung. Die originalen
   Beweismitteldateien werden dadurch nicht ver\u00F6ffentlicht.` : "";
    const publicVerifyNote = params.publicVerificationPublished === false
        ? "\n   HINWEIS: Die Verifizierungsseite dieses Datensatzes war bei Zusammenstellung\n   des Pakets zur\u00FCckgezogen (aus rechtlichen, Datenschutz- oder Sicherheitsgr\u00FCnden)\n   und antwortet daher mit \u201Ewithdrawn\u201C. Der Fingerabdruck des Siegelschl\u00FCssels\n   und der SHA-256-Wert des Pakets k\u00F6nnen dann nicht von au\u00DFerhalb dieses Pakets\n   best\u00E4tigt werden." : recordVerifyLine;
    const multipart = params.evidenceFiles.length > 1;
    /*
     * CHRONOLOGY (2026-09-29). A package assembled after its report — a
     * recovery, or a first issuance of an older record — states it in words, not
     * only in package-seal.json: the embedded report is unchanged and describes
     * the record as of its issuance, while the timestamp and anchoring files
     * describe what was observed at assembly and may be later facts.
     */
    const chronologySection = params.chronology && params.chronology.assembly === "AFTER_REPORT_ISSUE"
        ? `ZEITLICHE EINORDNUNG

Dieses Paket wurde am ${params.chronology.packageAssembledAtUtc} zusammengestellt, nachdem Berichtsversion ${typeof params.reportVersion === "number" ? String(params.reportVersion) : "(nicht enthalten)"} am ${params.chronology.reportIssuedAtUtc} ausgestellt worden war.
Der eingebettete Bericht ist unver\u00E4ndert und beschreibt den Datensatz zum Zeitpunkt seiner Ausstellung.
Das OpenTimestamps- und RFC-3161-Material in diesem Paket (anchor.json, opentimestamps.json, timestamp.tsr) wurde am ${params.chronology.proofMaterialsObservedAtUtc} beobachtet und kann Tatsachen dokumentieren, die zeitlich nach dem Bericht liegen.

` : "";
    const reviewerEvidence = buildReviewerEvidenceMetadata(params.metadata);
    const timestampReadmeLine = buildReadmeTimestampLine({
        hasTimestampToken: params.hasTimestampToken,
        timestampSignal: params.timestampSignal ?? null,
        timestampStateLabel: params.timestampStateLabel ?? null,
        hasTimestampValidationRecord: params.hasTimestampValidationRecord === true,
        evidenceFileSha256: digest,
    });
    const verifyUrl = params.packageVerificationUrl ?? null;
    const identitySection = `Paket-ID: ${safeText(params.packageId, "Nicht erfasst (vor Einf\u00FChrung von Paketidentit\u00E4ten ausgestellt)")}
Best\u00E4tigter Datei-Hash (package-manifest.json \u2192 evidenceFileSha256): ${digest ?? "Nicht erfasst"}
Offenlegungsprofil: ${DISCLOSURE_PROFILE_LABELS[profile]}
${DISCLOSURE_PROFILE_DESCRIPTIONS[profile]}
${external
        ? `DIES IST NICHT DAS VOLLST\u00C4NDIGE FORENSISCHE PAKET. disclosure-manifest.json nennt jedes zur\u00FCckgehaltene oder vergr\u00F6berte Feld und jede entsprechende Datei samt Grund.${params.sourceFullPackageId ? ` Das vollst\u00E4ndige Paket f\u00FCr diese Berichtsversion ist Paket ${params.sourceFullPackageId}.` : ""}` : "Dies ist das vollst\u00E4ndige forensische Paket f\u00FCr die von ihm best\u00E4tigte Berichtsversion. disclosure-manifest.json stellt fest, dass nichts zur\u00FCckgehalten wurde."}
${params.supersedesPackage
        ? `Ersetzt: Paket ${params.supersedesPackage.packageId} (Berichtsversion ${params.supersedesPackage.reportVersion}). Dieses fr\u00FChere Paket ist unver\u00E4ndert und bleibt f\u00FCr die Aussagen g\u00FCltig, die es bei seiner Ausstellung getroffen hat.` : "Ersetzt: kein fr\u00FCheres Paket (dies ist das erste Paket f\u00FCr diesen Datensatz)."}
`;
    const keyBindingStep = verifyUrl
        ? `   f. Das Paket bei PROOVRA best\u00E4tigen: \u00D6ffnen Sie ${verifyUrl}
      PROOVRAs \u00F6ffentlicher Paketdatensatz muss diese Paket-ID, den SHA-256-Wert
      genau der vorliegenden ZIP-Datei, den Siegel-Hash (sealSha256 in package-seal.sig)
      und den Fingerabdruck des Siegelschl\u00FCssels (signingKeyFingerprint in package-seal.sig)
      sowie dessen Status (active, superseded oder revoked) und G\u00FCltigkeit anzeigen.
      Ist die Seite nicht erreichbar oder nennt sie dieses Paket nicht, ist die externe
      Schl\u00FCsselzuordnung nicht verf\u00FCgbar: Das Siegel belegt die interne Konsistenz des
      Pakets, seine Zuordnung zu PROOVRA kann jedoch nicht von au\u00DFerhalb des Pakets
      best\u00E4tigt werden.` : "   f. F\u00FCr dieses Paket ist keine externe Schl\u00FCsselzuordnung verf\u00FCgbar (bei der\n      Ausstellung wurde kein \u00F6ffentlicher PROOVRA-Paketdatensatz genannt). Das\n      Siegel belegt nur interne Konsistenz; die Zuordnung zu PROOVRA kann nicht\n      von au\u00DFerhalb des Pakets best\u00E4tigt werden.";
    const commandsSection = `BEFEHLE (kopieren und im entpackten Paketordner ausf\u00FChren)

Linux und macOS (bash), Windows (Git Bash oder WSL; OpenSSL 3 erforderlich):

  # SHA-256 einer Datei (macOS: shasum -a 256 FILE; Windows PowerShell:
  #                     Get-FileHash -Algorithm SHA256 FILE)
  sha256sum package-seal.json

  # Siegelsignatur: Ed25519 \u00FCber die 32 Rohbytes von SHA-256(package-seal.json)
  grep -o '"signatureBase64": *"[^"]*"' package-seal.sig | cut -d'"' -f4 | openssl base64 -d -A > seal-signature.bin
  openssl dgst -sha256 -binary package-seal.json > seal-digest.bin
  openssl pkeyutl -verify -pubin -inkey package-manifest-public-key.pem -rawin -in seal-digest.bin -sigfile seal-signature.bin

  # Fingerabdruck des Siegelschl\u00FCssels (mit signingKeyFingerprint und PROOVRA vergleichen)
  openssl pkey -pubin -in package-manifest-public-key.pem -outform DER | openssl dgst -sha256

  # Beweismittelsignatur: Ed25519 \u00FCber die 32 Rohbytes von fingerprintHash
${external
        ? `  # (fingerprint.json wird in diesem Profil zur\u00FCckgehalten; fingerprintHash ist
  #  ${params.fingerprintHash ?? "nicht erfasst"} und steht auch in package-seal.json)
  echo ${params.fingerprintHash ? Buffer.from(params.fingerprintHash, "hex").toString("base64") : "NOT_RECORDED"} | openssl base64 -d -A > fingerprint-digest.bin` : "  sha256sum fingerprint.json\n  openssl dgst -sha256 -binary fingerprint.json > fingerprint-digest.bin"}
  openssl base64 -d -A -in signature.txt > evidence-signature.bin
  openssl pkeyutl -verify -pubin -inkey public-key.pem -rawin -in fingerprint-digest.bin -sigfile evidence-signature.bin
${params.hasTimestampToken && digest
        ? `
  # RFC-3161-Token (TSA-ROOT.pem: Stammzertifikat des Dienstes aus einem
  # VON IHNEN ausgew\u00E4hlten Vertrauensspeicher; gegebenenfalls -untrusted INTERMEDIATES.pem erg\u00E4nzen)
  openssl ts -verify -in timestamp.tsr -digest ${digest} -CAfile TSA-ROOT.pem
` : ""}${!external && digest && params.singleEvidenceEntryName
        ? `
  # Die Originaldatei muss den Hash evidenceFileSha256 ergeben (${digest})
  sha256sum "${params.singleEvidenceEntryName}"
` : ""}
Jede in package-checksums.json aufgef\u00FChrte Datei muss mit demselben Befehl ihren
sha256-Wert best\u00E4tigen; au\u00DFer package-checksums.json, package-seal.json und
package-seal.sig d\u00FCrfen keine weiteren Dateien vorhanden sein.
`;
    const tsaLevelsSection = `PR\u00DCFSTUFEN F\u00DCR ZEITSTEMPEL

Dies sind vier getrennte Fragen. Ein \u201EJa\u201C auf eine bedeutet kein \u201EJa\u201C auf die n\u00E4chste.
1) Token-Struktur und Nachrichten-Hash: Das Token ist ein wohlgeformtes RFC-3161-Token,
   dessen Nachrichten-Hash evidenceFileSha256 entspricht. (openssl ts -verify pr\u00FCft
   dies zusammen mit Stufe 2.)
2) Zertifikatskette: Das Signiererzertifikat f\u00FChrt zu einem VON IHNEN gew\u00E4hlten
   Vertrauensanker und war zum gestempelten Zeitpunkt g\u00FCltig. PROOVRA validierte
   gegen den f\u00FCr seine Umgebung konfigurierten Anker (timestamp-validation.json \u2192
   trustAnchor); ein Stammzertifikat ist nicht allein deshalb vertrauensw\u00FCrdig,
   weil ein Paket es nennt.
3) Dienststatus: Ob der Zeitstempeldienst zum gestempelten Zeitpunkt qualifiziert
   war (beispielsweise in einer EU Trusted List). PROOVRA hat dies nicht bewertet
   und beansprucht keinen qualifizierten Status. Ein validiertes Token enth\u00E4lt
   genau folgenden Originalwortlaut:
   "${TSA_VALIDATED_QUALIFICATION_STATEMENT}"
4) Rechtswirkung: Sie h\u00E4ngt vom anwendbaren Recht und vom Kontext ab, in dem der
   Zeitstempel vorgelegt wird. Dieses Paket trifft dar\u00FCber keine Aussage.
`;
    // AUD-49 (2026-10-20) — the FULL package states what it carries and who it
    // is for: internal identifiers and storage details are retained by policy.
    const disclosureSection = external
        ? "OFFENLEGUNG\n\nDieses Paket mit EXTERNAL DISCLOSURE h\u00E4lt Originaldateien und den ausgestellten\nBericht zur\u00FCck (ihre SHA-256-Bindungen stehen in disclosure-manifest.json und\npackage-seal.json \u2192 reportSha256) und entfernt personenbezogene Kennungen und\ninterne Infrastruktur aus den JSON-Dateien (jedes Feld ist in\n disclosure-manifest.json aufgef\u00FChrt). Geschw\u00E4rzte Nutzdaten von Verwahrungsereignissen\nlassen sich nicht erneut zu ihrem eventHash hashen; die Kettenverkn\u00FCpfungen\n(jeder prevEventHash entspricht dem vorherigen eventHash) bleiben pr\u00FCfbar.\nEin zur\u00FCckgehaltener Eintrag (eventType WITHHELD_INTERNAL_RECORD) steht f\u00FCr interne\nArbeitsbereichsaktivit\u00E4t, die keine Beweismittelverwahrung darstellt: Nur Sequenz\nund Hashwerte bleiben erhalten. Eine \u00FCber einen autorisierten Kanal separat\nempfangene Datei l\u00E4sst sich gegen ihren hier angegebenen Hash pr\u00FCfen.\n" : "UMGANG MIT DIESEM PAKET\n\nDieses Paket mit FULL FORENSIC enth\u00E4lt bewusst interne PROOVRA-Konto-,\nArbeitsbereichs- und Organisationskennungen sowie interne Speicherangaben\n(Bucket, Objektschl\u00FCssel, Versions-ID, Region). Es ist ausschlie\u00DFlich f\u00FCr\nberechtigte Unterlagenverantwortliche und Ermittler vorgesehen. F\u00FCr andere\nEmpf\u00E4nger ist das Paket zur externen Offenlegung auszustellen; dieses entfernt\nsolche Angaben und bewahrt s\u00E4mtliche kryptografischen Bindungen.\n";
    const anchorReadmeLine = params.anchorIncluded
        ? `anchor.json
In diesem Paket enthalten. Status: ${params.anchorStatusLabel}.` : `anchor.json
In diesem Paket nicht enthalten. Verankerungsstatus: ${params.anchorStatusLabel}.`;
    return `PROOVRA \u2013 Paket zur Verifizierung von Beweismitteln

PAKET\u00DCBERSICHT

Dieses Paket erm\u00F6glicht die unabh\u00E4ngige Pr\u00FCfung des erfassten Zustands digitaler Beweismittel.

${chronologySection}${identitySection}
Beweismittel-ID: ${safeText(params.evidenceId, "Nicht enthalten")}
Berichtsversion: ${typeof params.reportVersion === "number"
        ? String(params.reportVersion)
        : "Nicht enthalten"}
Paketformatversion: ${PACKAGE_FORMAT_VERSION_SEALED} (Aufbau und Siegelformat dieses Pakets)
Signierschl\u00FCssel-ID: ${safeText(params.signingKeyId, "Nicht enthalten")}
Signierschl\u00FCsselversion: ${typeof params.signingKeyVersion === "number"
        ? String(params.signingKeyVersion)
        : "Nicht enthalten"}
Beweismitteltyp f\u00FCr die Pr\u00FCfung (Originalbezeichnung): ${safeText(reviewerEvidence.reviewerEvidenceType, "Nicht enthalten")}
Urspr\u00FCnglicher Enum-Wert des Beweismitteltyps: ${safeText(reviewerEvidence.rawEvidenceType, "Nicht enthalten")}
Beweismittelstruktur (Originalbezeichnung): ${safeText(reviewerEvidence.evidenceStructure, multipart ? "Mehrteiliges Beweismittelpaket" : "Einzelnes Beweismittel")}

Versionsangaben: \u201EBerichtsversion\u201C bezeichnet die Version des ausgestellten Berichts, den dieses Paket best\u00E4tigt; \u201EPaketformatversion\u201C bezeichnet das Format dieses Pakets (package-seal.json packageFormatVersion); \u201ESignierschl\u00FCsselversion\u201C bezeichnet die Registerversion des Schl\u00FCssels, der den Datensatz signiert hat. Das Feld \u201Eversion\u201C in jeder JSON-Datei bezeichnet deren eigene Schemaversion und keine dieser Versionen.

Verifizierungsprofil: FORENSIC_INTEGRITY
Hinweis zum Pr\u00FCfstatus: Integrit\u00E4tsmaterial kann vorhanden sein, auch wenn der Datensatz weiterhin eine rechtliche oder fachliche Bewertung ben\u00F6tigt.

ENTHALTENE DATEIEN

${multipart
        ? "evidence-parts/\nAlle Beweismittelteile dieser mehrteiligen Beweismittelsammlung sind enthalten.\n\nevidence-manifest.json\nListet alle enthaltenen Beweismittelteile und ihre Gr\u00F6\u00DFen auf." : "Originale Beweismitteldatei\nDas urspr\u00FCnglich hochgeladene Beweismittel ist im Hauptverzeichnis dieses Pakets enthalten."}

fingerprint.json
Kanonischer Fingerabdruck, der zur Erzeugung der Signatur verwendet wurde. Dies ist unver\u00E4nderliches, signiertes technisches Rohmaterial: Sein Feld \u201Etype\u201C enth\u00E4lt einen bei der Erfassung festgelegten technischen Enum-Wert (z. B. DOCUMENT, auch bei einer Sammlung verschiedener Medientypen) \u2014 NICHT die f\u00FCr Pr\u00FCfpersonen bestimmte Beweismittelklassifizierung. Siehe reviewerEvidenceTypeLabel in canonical-record.json oder die Zeile \u201EEvidence Structure\u201C im Bericht (z. B. \u201EMixed media package\u201C).

signature.txt
Ed25519-Signatur des Fingerabdruck-Hashmaterials.

${timestampReadmeLine}

public-key.pem
\u00D6ffentlicher Schl\u00FCssel zur Pr\u00FCfung der Signatur.

custody.json
Vom System erfasste Ereignisse der Beweismittelkette. Der eventHash jedes Ereignisses l\u00E4sst sich aus dieser Datei neu berechnen: eventHash = kleingeschriebener hexadezimaler SHA-256-Wert des kanonischen UTF-8-JSON von {"v":1,"evidenceId":<Evidence ID>,"sequence":<sequence>,"eventType":<eventType>,"atUtc":<atUtc>,"payload":<payload, or null>,"prevEventHash":<prevEventHash, or null>}. Kanonisches JSON: Objektschl\u00FCssel auf jeder Ebene nach Codepunkt sortiert, keine Leerzeichen; Zeichenketten und Zahlen so, wie JSON.stringify sie schreibt. Verwenden Sie \u201Epayload\u201C genau wie angegeben; \u201EpresentationPayload\u201C ist, sofern vorhanden, eine lesefreundliche Umbenennung und kein Bestandteil des Hashs. Der prevEventHash jedes Ereignisses entspricht dem eventHash des vorherigen Ereignisses. Ein zur\u00FCckgehaltener Eintrag (eventType WITHHELD_INTERNAL_RECORD) steht f\u00FCr interne Arbeitsbereichsaktivit\u00E4t, die keine Beweismittelverwahrung darstellt: Er beh\u00E4lt nur Sequenz, Zeitpunkt und Hashwerte. Sein eigener eventHash l\u00E4sst sich daher aus dieser Datei nicht neu berechnen, w\u00E4hrend die Verkn\u00FCpfungen zu den Ereignissen davor und danach pr\u00FCfbar bleiben.

${anchorReadmeLine}

package-manifest.json
Paketmetadaten, die das Verifizierungspaket beschreiben.

package-manifest.sig
Ed25519-Signaturdatensatz f\u00FCr package-manifest.json.

package-checksums.json
SHA-256-Pr\u00FCfsummenverzeichnis f\u00FCr die Dateien im Paket.

case-metadata.json
Fall-, Vorgangs-, Arbeitsbereichs-, Aufbewahrungs- und Pr\u00FCfungskontext, soweit verf\u00FCgbar.

capture-context.json
Enthalten, wenn g\u00FCltige Standortkoordinaten f\u00FCr den Beweismitteldatensatz erfasst wurden. case-metadata.json nennt den Standortstatus des Datensatzes in jedem Paket.

map-preview.png
Optionale deterministische Standortvorschau, abgeleitet aus capture-context.json und ausschlie\u00DFlich als Kontext f\u00FCr Pr\u00FCfpersonen bestimmt.

audit-access-report.json
Lesefreundliche Zusammenfassung der Zugriffs- und Auditaktivit\u00E4t.

integrity-summary.json
Zusammenfassendes Integrit\u00E4tsprofil des Pakets.

trust-decision.json
Die Verifizierungsmatrix: Jedes Signal tr\u00E4gt den Status VERIFIED, FAILED, NOT_CHECKED, NOT_APPLICABLE oder UNAVAILABLE mit jeweils einer Tatsachenaussage, der eingegrenzten Zusammenfassung und der festen Einschr\u00E4nkung. Es gibt weder Punktzahl noch Gesamturteil. NOT_CHECKED bedeutet, dass das Material nicht unabh\u00E4ngig gepr\u00FCft wurde.

canonical-record.json
Einzelne, selbstbeschreibende Momentaufnahme aller kanonischen Lebenszyklusmaterialien (Beweismitteldatensatz, Fingerabdruck, Teileverzeichnis, Momentaufnahmen der Beweismittelkette und Identit\u00E4t, Zeitstempelstatus, Speicherstatus, OTS-Status unter Beachtung der Aussagegrenzen, Vertrauensentscheidung, Momentaufnahme der Medienanalyse und rechtliche Grenze). Schema: proovra.canonical-record/v1. Jedes darin enthaltene Material tr\u00E4gt snapshotSemantics = "package-snapshot-only". Pr\u00FCfpersonen k\u00F6nnen diese Datei zur Untersuchung des Paketstands verwenden, ohne die einzelnen Artefaktdateien erneut zusammenzuf\u00FChren.

original-linkage.json
Verkn\u00FCpft enthaltene Dateien, Angaben zur Speicherung und Aufbewahrung sowie den Bericht mit dem aufbewahrten Originaldatensatz.

duplicate-digests.json
Listet enthaltene Beweismitteldateien auf, die denselben SHA-256-Wert haben.

forensic-custody.json
F\u00FCr die Integrit\u00E4t relevante Systemereignisse des Lebenszyklus, getrennt von sp\u00E4terer Zugriffsaktivit\u00E4t der Pr\u00FCfpersonen.

access-activity.json
Ansichts- und Paketzugriffsaktivit\u00E4t, die nicht mit der forensischen Beweismittelkette verwechselt werden darf.

review-artifact-boundaries.json
Erl\u00E4utert, welches Artefakt das aufbewahrte Original ist, welches der Bericht zur Vorlage und welche Dateien Darstellungen f\u00FCr Pr\u00FCfpersonen sind.

reviewer-readiness-checklist.json
Strukturierte Pr\u00FCfliste zum vorhandenen Material und zu den noch erforderlichen menschlichen bzw. rechtlichen Erg\u00E4nzungen.

certifications/
Vorlagen und Erkl\u00E4rungen f\u00FCr Unterlagenverantwortliche oder qualifizierte Personen.

reports/
${params.hasReportArtifact ? "Enth\u00E4lt den mit diesem Paket geb\u00FCndelten, von PROOVRA erzeugten Verifizierungsbericht." : "Es wurde kein eingebetteter Bericht beigef\u00FCgt."}

EINORDNUNG DER BEWEISMITTELKETTE

custody.json enth\u00E4lt alle f\u00FCr diesen Datensatz erfassten Ereignisse bis einschlie\u00DFlich der Ausstellung dieses Pakets, wie gespeichert und gehasht.
forensic-custody.json enth\u00E4lt eine ausgew\u00E4hlte Teilmenge integrit\u00E4tsrelevanter Ereignisse f\u00FCr die forensische Pr\u00FCfung.
access-activity.json enth\u00E4lt Zugriffs-, Ansichts-, Download- und Verifizierungsaktivit\u00E4t, die nicht zur forensischen Chronologie im PDF-Bericht geh\u00F6rt.
Sie ist eine Momentaufnahme der Paketzugriffe zum Erstellungszeitpunkt. Die aktuelle Zugriffsaktivit\u00E4t auf der Verifizierungsseite kann sp\u00E4ter zunehmen.

Sequenznummern entsprechen dem urspr\u00FCnglichen unver\u00E4nderlichen Ereignisprotokoll. In forensischen Ansichten k\u00F6nnen L\u00FCcken erscheinen, wenn nichtforensische Ereignisse ausgeblendet sind.

SO PR\u00DCFEN SIE DAS PAKET

1) Paket entpacken.
${params.chronology ? `2) Das Siegel pr\u00FCfen (dieses Paket ist versiegelt, Format 5):
   a. SHA-256 von package-seal.json muss sealSha256 in package-seal.sig entsprechen.
   b. signatureBase64 in package-seal.sig muss mit package-manifest-public-key.pem
      entsprechend signatureAlgorithm und signatureInput verifizierbar sein.
   c. Der SHA-256-Fingerabdruck dieses Schl\u00FCssels (DER SubjectPublicKeyInfo) muss
      signingKeyFingerprint in package-seal.sig UND dem Fingerabdruck des Siegelschl\u00FCssels
      entsprechen, den PROOVRA f\u00FCr dieses Paket auf der Seite Public Verify des Datensatzes
      anzeigt. Ein nur im Paket vorgefundener Schl\u00FCssel belegt f\u00FCr sich allein nichts:
      Jeder kann ein ver\u00E4ndertes Paket mit seinem eigenen Schl\u00FCssel neu versiegeln.
      Public Verify zeigt auch den SHA-256-Wert genau der von PROOVRA ausgestellten Paketdatei.${publicVerifyNote}
   d. SHA-256 von package-checksums.json muss checksumsSha256 in package-seal.json
      entsprechen; jede Datei muss ihrem Eintrag in package-checksums.json entsprechen.
      Au\u00DFer package-checksums.json, package-seal.json und package-seal.sig darf keine
      Datei au\u00DFerhalb dieses Verzeichnisses existieren.
   e. ${external ? "Der Bericht wird in diesem Profil zur\u00FCckgehalten; reportSha256 in package-seal.json bindet ihn kryptografisch." : "Der unter reportFile genannte Bericht muss den Hash reportSha256 ergeben."}
${keyBindingStep}
   package-manifest.sig deckt nur package-manifest.json ab; sie deckt weder den
   Bericht noch das Pr\u00FCfsummenverzeichnis ab.` : "2) Die enthaltenen Dateien gegen package-checksums.json (SHA-256) pr\u00FCfen und\n   package-manifest.sig \u00FCber package-manifest.json mit Standardwerkzeugen validieren.\n   Dieses Paket ist nicht versiegelt: package-manifest.sig deckt weder den Bericht\n   noch package-checksums.json ab und kann daher deren Austausch nicht ausschlie\u00DFen."}
   F\u00FCr den aktuellen Integrit\u00E4ts- und Vertrauensstatus \u00F6ffnen Sie die im Bericht
   referenzierte PROOVRA-Seite Public Verify.
3) fingerprint.json pr\u00FCfen.
4) ${external ? "Die Originaldateien werden in diesem Profil zur\u00FCckgehalten; ihre SHA-256-Werte stehen in disclosure-manifest.json und evidence-manifest.json (mehrteilig). Eine separat empfangene Datei muss ihrem Hash entsprechen; bei einer einzelnen Datei ist dies evidenceFileSha256 in package-manifest.json." : "Die SHA-256-Werte der enthaltenen Beweismitteldateien berechnen; bei einer einzelnen Datei muss der Wert evidenceFileSha256 in package-manifest.json entsprechen."}
5) Berechnete Hashwerte mit original-linkage.json, fingerprint.json und package-checksums.json vergleichen.
${params.evidenceFiles.length > 1 ? `   ${PROOVRA_MULTIPART_REVIEWER_EXPLANATION}
   ${PROOVRA_MULTIPART_RECOMPUTATION_NOTE}
   ${PROOVRA_MULTIPART_LEGAL_BOUNDARY_NOTE}` : ""}
6) signature.txt mit public-key.pem als Ed25519-Signatur \u00FCber die 32 Rohbytes von fingerprintHash (aus Hex dekodiert) pr\u00FCfen. Au\u00DFerdem pr\u00FCfen, ob public-key.pem dem Beweismittel-Signierschl\u00FCssel entspricht, den PROOVRA f\u00FCr diesen Datensatz auf Public Verify ver\u00F6ffentlicht (ein nur im Paket vorgefundener Schl\u00FCssel belegt f\u00FCr sich allein nichts).
7) Das RFC-3161-Token, sofern enthalten, mit dem Befehl unter BEFEHLE gegen einen von Ihnen gew\u00E4hlten Vertrauensspeicher pr\u00FCfen (siehe PR\u00DCFSTUFEN F\u00DCR ZEITSTEMPEL).
8) custody.json und, soweit vorhanden, anchor.json pr\u00FCfen.
9) capture-context.json und map-preview.png, soweit vorhanden, ausschlie\u00DFlich als vom Ger\u00E4t bzw. Browser gemeldete Kontextmetadaten pr\u00FCfen.
10) Mit original-linkage.json jede enthaltene Datei und den beigef\u00FCgten Bericht dem aufbewahrten Datensatz zuordnen.
11) Vor Verwendung zur gerichtlichen Vorlage die Erkl\u00E4rungsvorlagen in certifications/ vervollst\u00E4ndigen.

${buildAnchorReadmeSection({ ots: params.ots ?? null })}

${commandsSection}
${tsaLevelsSection}
${disclosureSection}
GRENZEN DES BEWEISMITTELCONTAINERS

Dieses Paket verifiziert den exportierten Beweismittelcontainer.
Es bildet nicht den aktuellen Zustand des laufenden Servers ab.
Verwenden Sie Public Verify zur Pr\u00FCfung des aktuellen Live-Zustands.

RECHTLICHER HINWEIS

Dieses Paket unterst\u00FCtzt die Integrit\u00E4tspr\u00FCfung des erfassten Beweismittelzustands.
Es belegt nicht unabh\u00E4ngig Urheberschaft, Wahrheitsgehalt, rechtliche Zul\u00E4ssigkeit
oder Beweiswert. F\u00FCr die gerichtliche Verwendung ist regelm\u00E4\u00DFig zus\u00E4tzlich eine
Erkl\u00E4rung einer f\u00FCr die Unterlagen verantwortlichen oder qualifizierten Person erforderlich.
`;
}

function buildCustodianDeclarationTemplate(params: {
    evidenceId?: string;
    reportVersion?: number;
    metadata: VerificationPackageMetadata;
}): string {
    return `# PROOVRA \u2013 Erkl\u00E4rungsvorlage f\u00FCr Unterlagenverantwortliche

Diese Vorlage vor gerichtlicher Einreichung rechtlich pr\u00FCfen lassen.

- Beweismittel-ID: ${safeText(params.evidenceId, "Nicht enthalten")}
- Berichtsversion: ${typeof params.reportVersion === "number" ? String(params.reportVersion) : "Nicht enthalten"}
- Beweismitteltitel: ${safeText(params.metadata.title, "Nicht enthalten")}
- Fall-ID: ${safeText(params.metadata.caseId, "Nicht enthalten")}
- Anwendbare Rechtsordnung: ${safeText(params.metadata.jurisdiction, "Nicht enthalten")}

## Erkl\u00E4rende Person

Ich, ________________________, erkl\u00E4re unter Strafandrohung wegen Meineids:

1. Ich bin f\u00FCr die Unterlagen verantwortlich oder anderweitig qualifiziert in Bezug auf den oben bezeichneten PROOVRA-Beweismitteldatensatz.
2. Das beigef\u00FCgte Paket wurde im Rahmen des regul\u00E4ren Betriebs des PROOVRA-Systems erzeugt.
3. Die aufbewahrten originalen Beweismittel, das kryptografische Hashmaterial, der Signaturdatensatz, die Zeitstempeldatens\u00E4tze und die Ereignisse der Beweismittelkette wurden vom System als Teil seines regul\u00E4ren Aufbewahrungsablaufs gef\u00FChrt.
4. Der enthaltene Bericht ist eine aus dem aufbewahrten Datensatz abgeleitete Zusammenfassung zur Pr\u00FCfung bzw. gerichtlichen Vorlage und zusammen mit dem aufbewahrten Original und den technischen Materialien zu lesen.
5. Die in original-linkage.json referenzierten originalen Beweismitteldateien sind dieselben aufbewahrten Objekte, aus denen der in diesem Paket dokumentierte Integrit\u00E4tszustand berechnet wurde.
6. Das PROOVRA-System wird regelm\u00E4\u00DFig zur Aufbewahrung digitaler Beweismittel und zur Erzeugung von Integrit\u00E4tsdatens\u00E4tzen in einem einheitlichen und wiederholbaren Prozess eingesetzt.

Ausgefertigt am: ________________________
Name: ________________________
Titel/Funktion: ________________________
Unterschrift: ________________________`;
}

function buildQualifiedPersonTemplate(params: {
    evidenceId?: string;
    reportVersion?: number;
}): string {
    return `# PROOVRA \u2013 Bescheinigungsvorlage f\u00FCr qualifizierte Personen

Diese Vorlage verwenden, wenn das anwendbare Recht oder die Beweissituation eine Bescheinigung einer qualifizierten Person zu einem elektronischen Verfahren oder zu systemseitig erzeugten Integrit\u00E4tsdatens\u00E4tzen verlangt.

- Beweismittel-ID: ${safeText(params.evidenceId, "Nicht enthalten")}
- Berichtsversion: ${typeof params.reportVersion === "number" ? String(params.reportVersion) : "Nicht enthalten"}

## Bescheinigung

Ich, ________________________, bescheinige:

1. Ich bin qualifiziert, den PROOVRA-Prozess zur Aufbewahrung von Beweismitteln und zur Integrit\u00E4tspr\u00FCfung zu beschreiben.
2. Das beigef\u00FCgte Paket enth\u00E4lt die aufbewahrten originalen Beweismittel oder Teile, das dokumentierte Fingerabdruck- und Hashmaterial, die Materialien zur Signaturpr\u00FCfung, die Ereignisse der Beweismittelkette sowie das zugeh\u00F6rige Zeitstempel- bzw. Verankerungsmaterial, soweit verf\u00FCgbar.
3. Das zur Erzeugung dieser Materialien verwendete Verfahren arbeitet einheitlich und dokumentiert und ist darauf ausgelegt, den erfassten Integrit\u00E4tszustand der Beweismittel zu bewahren und zu pr\u00FCfen.
4. Der beigef\u00FCgte Bericht dient der Darstellung und ersetzt weder die aufbewahrten Originale noch die zugrunde liegenden technischen Materialien.
5. Die verwendeten kryptografischen Verfahren, einschlie\u00DFlich Hashing und digitaler Signaturen, sind \u00F6ffentlich pr\u00FCfbare Standardmechanismen zur Unterst\u00FCtzung der Integrit\u00E4tspr\u00FCfung.
6. Das Integrit\u00E4tsmaterial im Verifizierungspaket l\u00E4sst sich mit Standardwerkzeugen pr\u00FCfen; zur Best\u00E4tigung, dass die Signierschl\u00FCssel PROOVRA geh\u00F6ren, m\u00FCssen ihre Fingerabdr\u00FCcke mit den von PROOVRA f\u00FCr diesen Datensatz auf Public Verify ver\u00F6ffentlichten Fingerabdr\u00FCcken verglichen werden.

Ausgefertigt am: ________________________
Name: ________________________
Titel/Funktion: ________________________
Unterschrift: ________________________`;
}

function buildSystemProcessDeclaration(params: {
    evidenceFiles: VerificationEvidenceFile[];
    metadata: VerificationPackageMetadata;
    /** COMBINE — read only to name a derived combined review video. */
    chain?: import("@proovra/shared").ProvenanceChain | null;
}): string {
    const reviewerEvidence = buildReviewerEvidenceMetadata(params.metadata);
    const combinedLine = combinedReviewVideoReadmeLine(params.chain ?? null);
    return `# PROOVRA \u2013 Erkl\u00E4rung zum Systemverfahren

Dieses Paket dokumentiert einen PROOVRA-Beweismitteldatensatz und das dazu erzeugte Material zur Integrit\u00E4tspr\u00FCfung.

## Aufbewahrte Originale

- Beweismittel: ${packageUserItemCount(params.evidenceFiles, params.metadata.acquisitionMode)}
- Aufbewahrte Originaldateien (technische Teile einschlie\u00DFlich eines gegebenenfalls systemseitig erzeugten Erfassungsdatensatzes): ${params.evidenceFiles.length}
- Beweismitteltyp f\u00FCr die Pr\u00FCfung (Originalbezeichnung): ${safeText(reviewerEvidence.reviewerEvidenceType, "Nicht enthalten")}
- Urspr\u00FCnglicher Enum-Wert des Beweismitteltyps: ${safeText(reviewerEvidence.rawEvidenceType, "Nicht enthalten")}
- Erfassungsmethode (Originalbezeichnung): ${safeText(resolvePackageCaptureMethodLabel(params.metadata), "Nicht enthalten")}
${combinedLine ? `
## Abgeleitete Pr\u00FCfdateien

${combinedLine}
` : ""}
## Integrit\u00E4tsverfahren

1. Die aufbewahrten Originaldateien werden gespeichert und als Quellbeweismittel referenziert.
2. SHA-256-Werte werden f\u00FCr die aufbewahrte Datei oder ihre Paketteile erfasst.
3. Ein kanonischer Fingerabdruckdatensatz beschreibt den Beweismittelzustand und die Paketstruktur.
4. Das vom Fingerabdruck abgeleitete Material wird digital signiert.
5. Zeitstempel- und Verankerungsdatens\u00E4tze werden beigef\u00FCgt, soweit verf\u00FCgbar.
6. Systemereignisse der Beweismittelkette werden getrennt von sp\u00E4terer Zugriffsaktivit\u00E4t erfasst.
7. Darstellungen f\u00FCr Pr\u00FCfpersonen, beispielsweise Berichte und Vorschauen, werden aus dem aufbewahrten Datensatz erzeugt und mit ihm verkn\u00FCpft.
8. Das Verifizierungspaket enth\u00E4lt package-checksums.json und package-manifest.sig, damit Pr\u00FCfpersonen \u00C4nderungen an Paketartefakten nach dem Export erkennen k\u00F6nnen.

## Verf\u00FCgbarkeit von Zeitstempeln und Verankerungen

Je nach Verf\u00FCgbarkeit externer Dienste sind Zeitstempel m\u00F6glicherweise nicht bei allen Datens\u00E4tzen vorhanden. Die Integrit\u00E4tspr\u00FCfung st\u00FCtzt sich in solchen F\u00E4llen auf die erfassten Hashwerte, digitalen Signaturen, aufbewahrten Originaldateien und die Kontinuit\u00E4t der Beweismittelkette.

Verankerungen k\u00F6nnen je nach Verf\u00FCgbarkeit externer Netzwerke und Kalender ebenfalls ausstehend oder nicht verf\u00FCgbar sein oder erst nach der urspr\u00FCnglichen Berichtserstellung abgeschlossen werden.

## Einordnung f\u00FCr die Pr\u00FCfung

Diese Erkl\u00E4rung beschreibt das Verfahren und die Grenzen der Artefakte. Sie entscheidet nicht unabh\u00E4ngig \u00FCber rechtliche Zul\u00E4ssigkeit, Echtheitsstreitigkeiten, Urheberschaft oder tats\u00E4chlichen Wahrheitsgehalt.`;
}

// ---------------------------------------------------------------------------
// Package attestation README
// ---------------------------------------------------------------------------
function buildVerificationReadme(): string {
    return [
        "# Pr\u00FCfung separater Best\u00E4tigungen der Beweismittelkette (extern)",
        "",
        "**Diese Datei ist als deutsche Lesehilfe zu `custody/attestation-verification.md` im Verifizierungspaket enthalten.**",
        "",
        "## 1. Was Sie erhalten",
        "",
        "- `custody/attestations.json` \u2014 die eingegrenzte Menge von Best\u00E4tigungen zu den Ereignissen der Beweismittelkette dieses Beweismittels.",
        "- `signers/signer-registry-snapshot.json` \u2014 der Signiererstand zum Zeitpunkt der Paketerstellung.",
        "- Bestehende Paketdateien (`evidence/`, `package-manifest.json`, `package-checksums.json` usw.) werden durch P3.1.1 NICHT ver\u00E4ndert.",
        "",
        "## 2. Eine Best\u00E4tigung pr\u00FCfen",
        "",
        "F\u00FCr jeden Eintrag in `attestations`:",
        "",
        "1. Die entsprechende Ereigniszeile der Beweismittelkette im Paket suchen (der Pfad h\u00E4ngt vom Paketmodus ab; siehe `package-manifest.json`).",
        "2. Die kanonischen Nutzdaten AUSSCHLIESSLICH aus den unver\u00E4nderlichen Feldern rekonstruieren:",
        "   `{ custodyEventId, evidenceId, eventType, atUtc, sequence, prevEventHash, eventHash }`.",
        "3. JSON kanonisieren (sortierte Schl\u00FCssel, keine Leerzeichen) und SHA-256 berechnen.",
        "4. Mit `canonicalPayloadHash` vergleichen.",
        "5. Die Signatur anhand der Referenz auf das \u00F6ffentliche Schl\u00FCsselmaterial des Signierers pr\u00FCfen",
        "   (Referenz siehe `signers/signer-registry-snapshot.json`; `provider=aws_kms`",
        "   bedeutet, dass der Pr\u00FCfer den \u00F6ffentlichen KMS-Schl\u00FCssel ben\u00F6tigt; `provider=local_pem` bedeutet,",
        "   dass der vom Betreiber ver\u00F6ffentlichte Ed25519-PEM-Schl\u00FCssel ben\u00F6tigt wird).",
        "",
        "## 3. Eingegrenztes Ergebnismodell",
        "",
        "Jeder Pr\u00FCfer, der diesem Verfahren folgt, MUSS genau eines der festgelegten Ergebnisse melden:",
        "",
        "- `verified`",
        "- `missing_attestation`",
        "- `signature_invalid`",
        "- `payload_hash_mismatch`",
        "- `signer_unavailable`",
        "- `unsupported_algorithm`",
        "- `not_applicable`",
        "",
        "## 4. Verh\u00E4ltnis zu anderen Signaturarten",
        "",
        "| Pr\u00FCfobjekt | Was es belegt | Was es NICHT belegt |",
        "| --- | --- | --- |",
        "| PDF-Berichtssignatur | Die PDF-Bytes wurden vom erfassten Signierer zum erfassten Zeitpunkt signiert. | Urheberschaft oder Zul\u00E4ssigkeit der zugrunde liegenden Beweismittel. |",
        "| Paketmanifest-Signatur | `package-manifest.json` wurde zum erfassten Zeitpunkt signiert. | Dass jede Datei in der ZIP-Datei unabh\u00E4ngig pr\u00FCfbar ist. |",
        "| TSA-Zeitstempel | Ein vertrauensw\u00FCrdiger Dritter hat den Hash zum erfassten Zeitpunkt bezeugt. | Die Echtheit des Inhalts. |",
        "| OTS-Verankerung | Der Hash wurde in der Bitcoin-Blockchain verankert. | Aussagen \u00FCber Herkunft oder Inhalt des Hashs. |",
        "| **Best\u00E4tigung der Beweismittelkette** | Der erfasste Signierer hat einen Hash der kanonischen Nutzdaten des Verwahrungsereignisses signiert. | Betreiberidentit\u00E4t, Berechtigung oder Echtheit der Beweismittel. |",
        "",
        "## 5. Aussagegrenzen",
        "",
        "- Dies ist KEINE Aussage zur rechtlichen Zul\u00E4ssigkeit. Die Best\u00E4tigungen vermitteln kryptografische Kontinuit\u00E4t zum erfassten Signierer, nichts dar\u00FCber hinaus.",
        "- Das \u00F6ffentliche Material des Signierers muss f\u00FCr die Pr\u00FCfung ver\u00F6ffentlicht bleiben. Vernichtet der Betreiber nach einem Schl\u00FCsselwechsel den \u00F6ffentlichen Schl\u00FCssel, k\u00F6nnen mit diesem Schl\u00FCssel signierte Best\u00E4tigungen nicht mehr gepr\u00FCft werden.",
        "- Fehlende Best\u00E4tigungen werden in `missingAttestations` ausdr\u00FCcklich erfasst. Eine unvollst\u00E4ndige Abdeckung wird NICHT stillschweigend verborgen.",
        "- Vor P3.1.1 erzeugte Pakete enthalten KEINE Best\u00E4tigungsdateien. Deren Fehlen ist kein Verifizierungsfehler.",
        "",
    ].join("\n");
}
export { buildReadme as buildReadmeDe, buildReadmeTimestampLine as buildReadmeTimestampLineDe, buildCustodianDeclarationTemplate as buildCustodianDeclarationTemplateDe, buildQualifiedPersonTemplate as buildQualifiedPersonTemplateDe, buildSystemProcessDeclaration as buildSystemProcessDeclarationDe, buildVerificationReadme as buildVerificationReadmeDe };
