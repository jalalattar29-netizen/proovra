import { useMobileCopy } from "../mobile-copy";
/**
 * EVIDENCE RECORD SECTIONS — the touch port of the web Evidence Detail
 * presentation that sits around and inside its tabs: the integrity banner,
 * the shared record rail, the Overview preview/summary, the Integrity
 * matrix, the grouped Custody timelines, the Artifacts lifecycle panel and
 * public-verification facts, and the Review hero / lifecycle card.
 *
 * Presentation only. Every value arrives already projected by
 * src/product/evidence-record.ts; nothing here decides a verdict.
 */
import React, { useState } from "react";
import { Image, Linking, Pressable, StyleSheet, View } from "react-native";

import { formatUserDateTime } from "../lib/date";
import type { RiskSignal } from "../product/evidence-detail";
import { custodyEventLabel, custodyLocalDayInstant, outputNoteCopy } from "@proovra/shared";
import {
  ARCHIVE_AS_ALTERNATIVE_COPY,
  CUSTODY_TIMELINE_COPY,
  DESTROYED_COPY,
  INTEGRITY_FAILED_COPY,
  INTEGRITY_FAILED_FREE_SLOT_NOTE,
  INTEGRITY_STATE_PRESENTATION,
  PREVIEW_COPY,
  REVIEWER_STATUS_DISCLAIMER,
  MANAGE_VERIFICATION_PAGE_ON_WEB,
  describePublicVerificationState,
  describeVerificationDisclosure,
  formatReviewerStatusLabel,
  groupCustodyByDay,
  outputPanelCopy,
  outputPanelNote,
  outputPanelShowsAction,
  packagePanelCopy,
  priorityTone,
  publicVerificationCounter,
  publicVerificationTone,
  retentionPosture,
  trashUnavailableMessage,
  workflowStatusTone,
  type CaptureTemplateView,
  type CustodyTimelineEvent,
  type LifecycleProjection,
  type MatrixRow,
  type OutputView,
  type PreviewItem,
  type PublicVerificationView,
  type RecordView,
  type SnapshotTiming,
} from "../product/evidence-record";
import { MANAGE_VERIFICATION_LINKS_ON_WEB, type VerificationManagementHandoff } from "../product/public-verify";
import { theme } from "../theme/theme";
import { ProovraBadge, ProovraButton, ProovraCard, ProovraSection, ProovraText } from "./index";

/* --------------------------------------------------------------- primitives */

/** A label/value grid — the web `evidence-detail-facts-grid`. */
export function FactsGrid({ items, testID }: { items: ReadonlyArray<{ label: string; value: string }>; testID?: string }) {
  return (
    <View style={styles.grid} testID={testID}>
      {items.map((it) => (
        <View key={it.label} style={styles.fact}>
          <ProovraText variant="label" color={theme.color.ink.muted}>{it.label}</ProovraText>
          <ProovraText variant="bodySm" weight="semibold">{it.value}</ProovraText>
        </View>
      ))}
    </View>
  );
}

/** The web BoundaryNote / BoundaryCallout — a titled, tinted note. */
export function BoundaryNote({ title, body, tone = "neutral", testID }: { title: string; body: string; tone?: "neutral" | "warn" | "danger"; testID?: string }) {
  const palette = tone === "danger" ? theme.color.status.risk : tone === "warn" ? theme.color.status.pending : theme.color.status.neutral;
  return (
    <View testID={testID} style={[styles.note, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      <ProovraText variant="label" weight="semibold" color={palette.fg}>{title}</ProovraText>
      <ProovraText variant="label" color={theme.color.ink.secondary}>{body}</ProovraText>
    </View>
  );
}

/** A native <details>: the header toggles, the body renders only when open. */
export function Disclosure({ title, children, testID, initiallyOpen = false }: { title: string; children: React.ReactNode; testID?: string; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View testID={testID} style={styles.disclosure}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        style={styles.disclosureHead}
      >
        <ProovraText variant="bodySm" weight="semibold" style={{ flex: 1 }}>{title}</ProovraText>
        <ProovraText variant="bodySm" color={theme.color.ink.muted}>{open ? "−" : "+"}</ProovraText>
      </Pressable>
      {open ? <View style={styles.disclosureBody}>{children}</View> : null}
    </View>
  );
}

function Alert({ title, body, tone, children, testID }: { title: string; body: string; tone: "warn" | "info" | "danger"; children?: React.ReactNode; testID?: string }) {
  const palette = tone === "danger" ? theme.color.status.risk : tone === "warn" ? theme.color.status.pending : theme.color.status.info;
  return (
    <View testID={testID} style={[styles.alert, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      <ProovraText variant="bodySm" weight="semibold" color={palette.fg}>{title}</ProovraText>
      <ProovraText variant="label" color={theme.color.ink.secondary}>{body}</ProovraText>
      {children}
    </View>
  );
}

/* ----------------------------------------------------------- integrity banner */

export function IntegrityFailedBanner({ freeSlotNote = false }: { freeSlotNote?: boolean } = {}) {
  return (
    <Alert testID="evidence-integrity-failed" tone="danger" title={INTEGRITY_FAILED_COPY.title} body={INTEGRITY_FAILED_COPY.body}>
      {freeSlotNote ? (
        <ProovraText variant="label" color={theme.color.ink.secondary} testID="evidence-integrity-failed-slot">
          {INTEGRITY_FAILED_FREE_SLOT_NOTE}
        </ProovraText>
      ) : null}
    </Alert>
  );
}

/* ------------------------------------------------------------------- rail */

/**
 * EvidenceRecordRail.tsx — ONE rail for every tab: Risk Signals (top four),
 * Review Workflow, Attributes, Public Verification. On a phone it sits below
 * the tab body rather than beside it.
 */
export function EvidenceRecordRail({
  signals,
  record,
  publicVerification,
  shareUrl,
}: {
  signals: RiskSignal[];
  record: RecordView;
  publicVerification: PublicVerificationView | null;
  shareUrl: string | null;
}) {
  const mobileCopy = useMobileCopy();
  const pv = describePublicVerificationState(publicVerification);
  const status = record.workflow.status;
  return (
    <ProovraCard testID="evidence-record-rail">
      <View style={styles.stack}>
        <View style={styles.stackTight}>
          <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>{mobileCopy("RISK SIGNALS")}</ProovraText>
          {signals.length === 0 ? (
            <ProovraText variant="label" color={theme.color.ink.muted}>{mobileCopy("No advisory risk signals in the current response.")}</ProovraText>
          ) : (
            signals.slice(0, 4).map((sig) => (
              <View
                key={`${sig.title}-${sig.detail}`}
                style={[
                  styles.signal,
                  { borderColor: (sig.severity === "danger" ? theme.color.status.risk : sig.severity === "warning" ? theme.color.status.pending : theme.color.status.neutral).border },
                ]}
              >
                <ProovraText variant="label" weight="semibold">{sig.title}</ProovraText>
                {sig.detail ? <ProovraText variant="label" color={theme.color.ink.secondary}>{sig.detail}</ProovraText> : null}
              </View>
            ))
          )}
        </View>
        <View style={styles.stackTight}>
          <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>{mobileCopy("REVIEW WORKFLOW")}</ProovraText>
          <ProovraText variant="label" color={theme.color.ink.muted}>{mobileCopy("Operational summary")}</ProovraText>
          <View style={styles.row} testID="evidence-record-rail-review">
            {/* The workflow STATE and the current round's DECISION, both from the
                server's labels — never a raw enum (2026-10-24, audit P2-5). */}
            <ProovraBadge tone={workflowStatusTone(status)} label={formatReviewerStatusLabel(status)} />
            <ProovraBadge tone="neutral" label={`Decision: ${record.workflow.decisionLabel}`} />
          </View>
          <View style={styles.railField}>
            <ProovraText variant="label" color={theme.color.ink.muted}>{mobileCopy("Priority")}</ProovraText>
            <ProovraBadge tone={priorityTone(record.workflow.priority)} label={record.workflow.priority || "Not configured"} />
          </View>
        </View>
        <View style={styles.stackTight}>
          <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>{mobileCopy("ATTRIBUTES")}</ProovraText>
          <View style={styles.railField}>
            <ProovraText variant="label" color={theme.color.ink.muted}>{mobileCopy("Case")}</ProovraText>
            <ProovraText variant="label" weight="semibold">{record.caseName || "Unassigned"}</ProovraText>
          </View>
          <View style={styles.railField}>
            <ProovraText variant="label" color={theme.color.ink.muted}>{mobileCopy("Due date")}</ProovraText>
            <ProovraText variant="label" weight="semibold">{record.workflow.dueAt ? formatUserDateTime(record.workflow.dueAt) : mobileCopy("Not available")}</ProovraText>
          </View>
        </View>
        <View style={styles.stackTight}>
          <View style={styles.railField}>
            <ProovraText variant="label" weight="semibold" color={theme.color.ink.secondary}>{mobileCopy("VERIFICATION PAGE")}</ProovraText>
            <ProovraBadge tone={publicVerificationTone(publicVerification?.state ?? null)} label={pv.label} />
          </View>
          {shareUrl ? (
            <ProovraButton label={mobileCopy("Open verification surface")} variant="ghost" fullWidth={false} onPress={() => void Linking.openURL(shareUrl)} />
          ) : (
            <ProovraText variant="label" color={theme.color.ink.muted}>{publicVerification ? pv.detail : mobileCopy("No verification page detail available.")}</ProovraText>
          )}
        </View>
      </View>
    </ProovraCard>
  );
}

/* --------------------------------------------------------------- overview */

export function CaptureNoteCard({ note }: { note: string }) {
  const mobileCopy = useMobileCopy();
  return (
    <ProovraSection title={mobileCopy("Capture note (private)")}>
      <ProovraCard testID="evidence-capture-note">
        <ProovraText variant="bodySm">{note}</ProovraText>
        <ProovraText variant="label" color={theme.color.ink.muted}>
          {mobileCopy("Visible only inside the signed-in app. Excluded from public verification, the fixed PDF report, and the verification package.")}
        </ProovraText>
      </ProovraCard>
    </ProovraSection>
  );
}

export function CaptureTemplateCard({ template }: { template: CaptureTemplateView }) {
  return (
    <ProovraCard testID="evidence-capture-template">
      <FactsGrid items={template.items.map((i) => ({ label: i.label, value: i.ok ? `${i.value} ✓` : i.value }))} />
      {template.missing.length > 0 ? (
        <Alert
          tone="warn"
          title={`Unmapped required step${template.missing.length === 1 ? "" : "s"}:`}
          body={template.missing.join(" · ")}
        />
      ) : null}
    </ProovraCard>
  );
}

/**
 * `_lib.tsx:780` PreviewWorkspace — the selected item's preview, the original
 * access action, and a card per file that switches the preview. Image items
 * render inline; every other kind points to the original, as the web's
 * placeholder does when it has no player.
 */
export function EvidencePreview({
  items,
  defaultId,
  onOpenOriginal,
  originalBusy,
  originalRefusal,
}: {
  items: PreviewItem[];
  defaultId: string | null;
  onOpenOriginal: () => void;
  originalBusy: boolean;
  originalRefusal: string | null;
}) {
  const mobileCopy = useMobileCopy();
  const [selectedId, setSelectedId] = useState<string | null>(defaultId);
  const selected = items.find((i) => i.id === selectedId) ?? items.find((i) => i.id === defaultId) ?? null;
  return (
    <ProovraSection title={PREVIEW_COPY.title}>
      <ProovraCard testID="evidence-preview">
        {!selected || !selected.viewUrl ? (
          <View style={styles.placeholder}>
            <ProovraText variant="bodySm" weight="semibold">{PREVIEW_COPY.noPreviewTitle}</ProovraText>
            <ProovraText variant="label" color={theme.color.ink.muted}>{PREVIEW_COPY.noPreviewBody}</ProovraText>
          </View>
        ) : selected.kind === "image" ? (
          <Image source={{ uri: selected.viewUrl }} style={styles.previewImage} resizeMode="contain" accessibilityLabel={selected.label} />
        ) : (
          <View style={styles.placeholder} testID="evidence-preview-unsupported">
            <ProovraText variant="bodySm" weight="semibold">{PREVIEW_COPY.unsupportedTitle}</ProovraText>
            <ProovraText variant="label" color={theme.color.ink.secondary}>
              {`${selected.originalFileName || selected.label} — ${selected.kind}${selected.sizeLabel !== "Not recorded" ? ` · ${selected.sizeLabel}` : ""}`}
            </ProovraText>
            <ProovraText variant="label" color={theme.color.ink.muted}>{PREVIEW_COPY.unsupportedBody}</ProovraText>
          </View>
        )}
        {originalRefusal ? (
          <ProovraText variant="label" color={theme.color.ink.muted}>{originalRefusal}</ProovraText>
        ) : (
          <ProovraButton label={mobileCopy("Open original")} accessibilityLabel={mobileCopy("Open original file")} variant="secondary" fullWidth={false} loading={originalBusy} onPress={onOpenOriginal} />
        )}
      </ProovraCard>
      {items.length > 0 ? (
        <View style={styles.stackTight} accessibilityLabel={mobileCopy("Evidence files")}>
          {items.map((it) => {
            const isSelected = it.id === selected?.id;
            return (
              <Pressable
                key={it.id}
                onPress={() => setSelectedId(it.id)}
                accessibilityRole="button"
                accessibilityLabel={`Preview ${it.label}`}
                accessibilityState={{ selected: isSelected }}
                style={[
                  styles.itemCard,
                  { borderColor: isSelected ? theme.color.accent.a500 : theme.color.border.default, backgroundColor: isSelected ? theme.color.accent.a050 : theme.color.surface.card },
                ]}
              >
                <View style={styles.railField}>
                  <ProovraText variant="bodySm" weight="semibold" style={{ flex: 1 }}>{it.label}</ProovraText>
                  <ProovraBadge tone={it.kind === "image" ? "governance" : it.kind === "pdf" ? "info" : it.kind === "video" ? "pending" : "neutral"} label={it.kind} />
                </View>
                <ProovraText variant="label" color={theme.color.ink.muted}>{it.originalFileName || "Original filename not recorded"}</ProovraText>
                <InlineFact label={mobileCopy("Size")} value={it.sizeLabel} />
                <InlineFact label={mobileCopy("Role")} value={it.role} />
                {it.privateRole ? <InlineFact label={mobileCopy("Capture role (private)")} value={it.privateRole} /> : null}
                {it.sourceLabel ? <InlineFact label={mobileCopy("Source")} value={it.sourceLabel} /> : null}
                {it.privateNote ? <InlineFact label={mobileCopy("Private item note")} value={it.privateNote} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </ProovraSection>
  );
}

function InlineFact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.railField}>
      <ProovraText variant="label" color={theme.color.ink.muted}>{label}</ProovraText>
      <ProovraText variant="label" weight="semibold" style={styles.inlineValue}>{value}</ProovraText>
    </View>
  );
}

export function RecordSummaryCard({ items }: { items: Array<{ label: string; value: string }> }) {
  const mobileCopy = useMobileCopy();
  return (
    <ProovraSection title={mobileCopy("Record Summary")}>
      <ProovraCard testID="evidence-record-summary">
        <FactsGrid items={items} />
      </ProovraCard>
    </ProovraSection>
  );
}

export function NextActionsCard({ actions }: { actions: string[] }) {
  const mobileCopy = useMobileCopy();
  return (
    <ProovraCard testID="evidence-next-actions" style={{ borderColor: theme.color.accent.a500 }}>
      <ProovraText variant="bodySm" weight="semibold" color={theme.color.accent.a600}>{mobileCopy("Recommended next actions")}</ProovraText>
      {actions.map((a) => (
        <ProovraText key={a} variant="label" color={theme.color.ink.secondary}>{`• ${a}`}</ProovraText>
      ))}
    </ProovraCard>
  );
}

/* --------------------------------------------------------------- integrity */

export function IntegritySection({ title, description, action, children, testID }: { title: string; description: string; action?: React.ReactNode; children: React.ReactNode; testID?: string }) {
  return (
    <ProovraCard testID={testID}>
      <View style={styles.stackTight}>
        <ProovraText variant="h3" weight="semibold">{title}</ProovraText>
        <ProovraText variant="label" color={theme.color.ink.muted}>{description}</ProovraText>
        {action}
      </View>
      <View style={styles.stack}>{children}</View>
    </ProovraCard>
  );
}

/** EvidenceIntegrityTab.tsx MatrixGrid — the state word as a tone badge beside each value. */
export function PreservationMatrix({ rows }: { rows: MatrixRow[] }) {
  return (
    <View testID="evidence-preservation-matrix">
      {rows.map((r) => {
        const pres = r.state ? INTEGRITY_STATE_PRESENTATION[r.state] : null;
        return (
          <View key={r.label} style={styles.matrixRow}>
            <View style={styles.railField}>
              <ProovraText variant="label" color={theme.color.ink.muted} style={{ flex: 1 }}>{r.label}</ProovraText>
              {pres ? <ProovraBadge tone={pres.tone} label={pres.label} /> : null}
            </View>
            <ProovraText variant="bodySm">{r.value}</ProovraText>
          </View>
        );
      })}
    </View>
  );
}

export function SnapshotTimingSection({ timing }: { timing: SnapshotTiming }) {
  const mobileCopy = useMobileCopy();
  return (
    <IntegritySection
      testID="evidence-snapshot-timing"
      title={mobileCopy("Snapshot timing")}
      description={mobileCopy("When the fixed materials were generated, and whether the custody chain recorded since then is continuous.")}
    >
      <FactsGrid items={timing.facts} />
      {timing.fixedArtifactNote ? <BoundaryNote title={mobileCopy("Record boundary noted")} body={timing.fixedArtifactNote} /> : null}
      {timing.divergence ? (
        <BoundaryNote
          testID="evidence-snapshot-divergence"
          title={mobileCopy("Boundary updated")}
          body={timing.divergence.body}
          tone={timing.divergence.tone === "danger" ? "danger" : timing.divergence.tone === "warn" ? "warn" : "neutral"}
        />
      ) : null}
    </IntegritySection>
  );
}

/* ----------------------------------------------------------------- custody */

function dayTitle(day: string): string {
  if (day === "Undated") return "Undated";
  // F-28 — the viewer's local day (groupCustodyByDay keys by it).
  const instant = custodyLocalDayInstant(day);
  return (instant ? formatUserDateTime(instant)?.split(",")[0] : null) ?? day;
}
function eventTime(atUtc: string | null): string {
  const full = atUtc ? formatUserDateTime(atUtc) : null;
  if (!full) return "Time not recorded";
  const parts = full.split(", ");
  return parts.length > 1 ? parts.slice(1).join(", ") : full;
}

/** EvidenceCustodyTab.tsx EventTimelineCard — grouped by day, raw list on demand. */
export function CustodyTimelineCard({ kind, events }: { kind: "forensic" | "access"; events: CustodyTimelineEvent[] }) {
  const mobileCopy = useMobileCopy();
  const copy = CUSTODY_TIMELINE_COPY[kind];
  const [raw, setRaw] = useState(false);
  const groups = groupCustodyByDay(events);
  const rail = kind === "forensic" ? theme.color.accent.a500 : theme.color.border.strong;
  return (
    <ProovraCard testID={`custody-timeline-${kind}`}>
      <ProovraText variant="h3" weight="semibold">{copy.title}</ProovraText>
      <ProovraText variant="label" color={theme.color.ink.muted}>{copy.description}</ProovraText>
      {events.length === 0 ? (
        <ProovraText variant="label" color={theme.color.ink.muted}>{copy.empty}</ProovraText>
      ) : (
        <View style={styles.stack}>
          {groups.map((g) => (
            <View key={g.day} style={[styles.dayGroup, { borderLeftColor: rail }]}>
              <View style={styles.railField}>
                <ProovraText variant="bodySm" weight="semibold">{dayTitle(g.day)}</ProovraText>
                <ProovraText variant="label" color={theme.color.ink.muted}>{`${g.total} ${g.total === 1 ? "event" : "events"}`}</ProovraText>
              </View>
              {g.rows.map((row) => (
                <View key={row.type} style={styles.railField}>
                  <ProovraText variant="label" style={{ flex: 1 }}>{`${custodyEventLabel(row.type)} × ${row.count}`}</ProovraText>
                  <ProovraText variant="label" color={theme.color.ink.muted}>{eventTime(row.lastAtUtc || null)}</ProovraText>
                </View>
              ))}
            </View>
          ))}
          <ProovraButton
            label={raw ? mobileCopy("Hide raw events") : mobileCopy("Show raw events")}
            accessibilityLabel={`${raw ? "Hide" : "Show"} raw ${kind} events`}
            variant="ghost"
            fullWidth={false}
            onPress={() => setRaw((v) => !v)}
          />
          {raw
            ? events.map((ev) => (
                <View key={`${ev.sequence}-${ev.eventType}`} style={styles.matrixRow}>
                  <View style={styles.railField}>
                    <ProovraText variant="label" weight="semibold" style={{ flex: 1 }}>{custodyEventLabel(ev.eventType)}</ProovraText>
                    <ProovraText variant="label" color={theme.color.ink.muted}>{(ev.atUtc && formatUserDateTime(ev.atUtc)) || "Time not recorded"}</ProovraText>
                  </View>
                  <ProovraText variant="label" color={theme.color.ink.secondary}>{ev.payloadSummary || "No event summary recorded."}</ProovraText>
                </View>
              ))
            : null}
        </View>
      )}
    </ProovraCard>
  );
}

/* --------------------------------------------------------------- artifacts */

/**
 * EvidenceArtifactsTab.tsx ArtifactLifecyclePanel — TOTAL over the canonical
 * state. The verb comes from the server's `action`; when the server offers
 * none, its reason is said (escalated to operators, a legal hold, a workspace
 * association) instead of a silent gap. `readyExtra` is what a READY report
 * carries beyond itself: a new version in flight, or the optional menu.
 */
export function ArtifactLifecyclePanel({
  output,
  actionNode,
  readyExtra,
}: {
  output: OutputView;
  actionNode: React.ReactNode;
  readyExtra?: React.ReactNode;
}) {
  const note = outputPanelNote(output);
  const action = (
    <>
      {actionNode}
      {note ? (
        <ProovraText variant="label" color={theme.color.ink.secondary} testID="artifact-action-unavailable">{note}</ProovraText>
      ) : null}
    </>
  );
  const copy = outputPanelCopy(output);
  const showAction = outputPanelShowsAction(output.state);
  if (!copy) {
    if (output.state === "READY" && (actionNode || note || readyExtra)) {
      return (
        <View testID="artifact-lifecycle-ready" style={{ gap: 8 }}>
          {action}
          {readyExtra}
        </View>
      );
    }
    return null;
  }
  return (
    <Alert testID={`artifact-lifecycle-${(output.state ?? "unknown").toLowerCase()}`} tone={copy.tone} title={copy.title} body={copy.body}>
      {showAction ? action : null}
    </Alert>
  );
}

/** The web's PackageRecoveryPanel: a package not paired with the current report. */
export function PackageRecoveryPanel({
  report,
  pkg,
  actionNode,
}: {
  report: OutputView;
  pkg: OutputView;
  actionNode: React.ReactNode;
}) {
  const copy = packagePanelCopy(report, pkg);
  if (!copy) return null;
  const note = outputNoteCopy(pkg);
  return (
    <Alert
      testID={copy.inFlight ? "package-recovery-in-flight" : "package-recovery"}
      tone={copy.tone}
      title={copy.title}
      body={copy.body ?? note ?? ""}
    >
      {copy.olderVersion != null ? (
        <ProovraText variant="label" color={theme.color.ink.secondary}>
          {`The earlier package (version ${copy.olderVersion}) stays downloadable from the version history.`}
        </ProovraText>
      ) : null}
      {copy.inFlight ? null : actionNode}
      {copy.body && note ? (
        <ProovraText variant="label" color={theme.color.ink.secondary} testID="package-action-unavailable">{note}</ProovraText>
      ) : null}
    </Alert>
  );
}

export function LatestVerificationLinkCard({ shareUrl, publicVerification }: { shareUrl: string | null; publicVerification: PublicVerificationView | null }) {
  const mobileCopy = useMobileCopy();
  const pv = describePublicVerificationState(publicVerification);
  return (
    <ProovraCard testID="latest-verification-link">
      <ProovraText variant="h3" weight="semibold">{mobileCopy("Latest verification link")}</ProovraText>
      {shareUrl ? (
        <ProovraButton label={mobileCopy("Open verification surface")} variant="secondary" fullWidth={false} onPress={() => void Linking.openURL(shareUrl)} />
      ) : (
        <>
          <ProovraText variant="bodySm" weight="semibold" color={theme.color.ink.secondary}>{publicVerification ? pv.label : mobileCopy("Not available")}</ProovraText>
          {publicVerification ? <ProovraText variant="label" color={theme.color.ink.muted}>{pv.detail}</ProovraText> : null}
        </>
      )}
    </ProovraCard>
  );
}

export function PublicVerificationSharing({ publicVerification, shareUrl }: { publicVerification: PublicVerificationView; shareUrl: string | null }) {
  const mobileCopy = useMobileCopy();
  const pv = describePublicVerificationState(publicVerification);
  const counter = (v: number) => publicVerificationCounter(publicVerification, v);
  return (
    <ProovraCard testID="public-verification-sharing">
      <ProovraText variant="h3" weight="semibold">{mobileCopy("Public verification & sharing")}</ProovraText>
      <ProovraText variant="label" color={theme.color.ink.muted}>{mobileCopy("External verification and export activity")}</ProovraText>
      <FactsGrid
        items={[
          { label: "Verification status", value: pv.label },
          { label: "Verification link", value: shareUrl ? "Available" : "Not available" },
          { label: "Page detail", value: pv.detail },
          { label: "Public views", value: counter(publicVerification.publicViewCount) },
          { label: "Report download links", value: counter(publicVerification.reportDownloadCount) },
          { label: "Package downloads", value: counter(publicVerification.verificationPackageDownloadCount) },
          { label: "Last public view", value: publicVerification.lastPublicViewAt ? (formatUserDateTime(publicVerification.lastPublicViewAt) ?? "Not recorded") : "Not recorded" },
        ]}
      />
    </ProovraCard>
  );
}

/**
 * THE VERIFICATION PAGE'S DISCLOSURE, read-only (2026-10-18). What anonymous
 * visitors of the record's permanent page see — Verification only / Content
 * preview, recorded location shown / hidden — from the review workspace's
 * summary. Editing it is web-only by design (step-up, version check, the
 * visitor preview): the phone states it and hands off explicitly; it never
 * changes it, and never silently diverges.
 */
export function VerificationDisclosureCard({
  publicVerification,
  manageUrl,
}: {
  publicVerification: PublicVerificationView | null;
  manageUrl: string | null;
}) {
  const mobileCopy = useMobileCopy();
  const d = describeVerificationDisclosure(publicVerification);
  return (
    <ProovraCard testID="verification-disclosure">
      <ProovraText variant="h3" weight="semibold">{mobileCopy("Verification page disclosure")}</ProovraText>
      {d ? (
        <>
          <View style={styles.row}>
            <ProovraBadge tone="governance" label={d.modeLabel} />
            <ProovraBadge tone="neutral" label={d.locationLabel} />
          </View>
          <ProovraText variant="label" color={theme.color.ink.secondary}>{d.sentence}</ProovraText>
        </>
      ) : (
        <ProovraText variant="label" color={theme.color.ink.muted}>{mobileCopy("The disclosure policy is not available in this response.")}</ProovraText>
      )}
      <ProovraText variant="label" color={theme.color.ink.muted}>{mobileCopy("What the page discloses is managed on the web record page.")}</ProovraText>
      {manageUrl ? (
        <ProovraButton label={MANAGE_VERIFICATION_PAGE_ON_WEB} variant="secondary" fullWidth={false} onPress={() => void Linking.openURL(manageUrl)} />
      ) : null}
    </ProovraCard>
  );
}

/**
 * B5B-F-105 — revoking reviewer links and withdrawing the verification page
 * are managed on the web (owner directive). The phone says so and hands off
 * to the web record's Verification page section, or — when it cannot confirm
 * the record's workspace — to the web workspaces entry, with what to do next.
 */
export function VerificationLinksHandoffCard({ handoff }: { handoff: VerificationManagementHandoff }) {
  const mobileCopy = useMobileCopy();
  return (
    <ProovraCard testID="verification-links-handoff">
      <ProovraText variant="h3" weight="semibold">{mobileCopy("Reviewer links and withdrawal")}</ProovraText>
      <ProovraText variant="label" color={theme.color.ink.muted}>{handoff.instructions}</ProovraText>
      {handoff.url ? (
        <ProovraButton
          label={MANAGE_VERIFICATION_LINKS_ON_WEB}
          variant="secondary"
          fullWidth={false}
          onPress={() => void Linking.openURL(handoff.url as string)}
        />
      ) : null}
    </ProovraCard>
  );
}

/**
 * PRO-R1-01 / DEC-01 — External Review (invite an outside reviewer, see and
 * revoke invitations, read their feedback) is managed on the web record page.
 * The phone says so and hands off there; it is never an unexplained dead end.
 */
export const MANAGE_EXTERNAL_REVIEW_ON_WEB = "Manage external review on the web";
export function ExternalReviewHandoffCard({ manageUrl }: { manageUrl: string | null }) {
  const mobileCopy = useMobileCopy();
  return (
    <ProovraCard testID="external-review-handoff">
      <ProovraText variant="h3" weight="semibold">{mobileCopy("External review")}</ProovraText>
      <ProovraText variant="label" color={theme.color.ink.muted}>
        {mobileCopy("Inviting someone outside the workspace to review this record, and seeing or revoking those invitations, is done on the web record page, on plans that include External Review. Sign in there with the same account.")}
      </ProovraText>
      {manageUrl ? (
        <ProovraButton label={MANAGE_EXTERNAL_REVIEW_ON_WEB} variant="secondary" fullWidth={false} onPress={() => void Linking.openURL(manageUrl)} />
      ) : null}
    </ProovraCard>
  );
}

/* ------------------------------------------------------------------ review */

/** EvidenceReviewTab.tsx:164-234 — the review hero. Identical layout for every status. */
export function ReviewHero({
  status,
  decisionLabel,
  canSeeReviewerOps,
  reportAvailable,
  reportPending,
  onAttachToCase,
  onAssignReviewer,
  onOpenReport,
}: {
  status: string | null;
  /** The current round's decision label (server). */
  decisionLabel?: string | null;
  canSeeReviewerOps: boolean;
  reportAvailable: boolean;
  reportPending: boolean;
  onAttachToCase: (() => void) | null;
  onAssignReviewer: () => void;
  onOpenReport: () => void;
}) {
  const mobileCopy = useMobileCopy();
  const st = status ?? "NOT_STARTED";
  return (
    <ProovraCard testID="review-hero">
      <View style={styles.railField}>
        <ProovraText variant="h3" weight="semibold" style={{ flex: 1 }}>{formatReviewerStatusLabel(st)}</ProovraText>
        {/* The DECISION, never the raw stored status (2026-10-24). */}
        <ProovraBadge tone={workflowStatusTone(st)} label={`Decision: ${decisionLabel ?? "No decision"}`} />
      </View>
      <ProovraText variant="label" color={theme.color.ink.muted}>{REVIEWER_STATUS_DISCLAIMER}</ProovraText>
      <View style={styles.actionsRow}>
        {onAttachToCase ? <ProovraButton label={mobileCopy("Attach to case")} fullWidth={false} onPress={onAttachToCase} /> : null}
        {canSeeReviewerOps ? <ProovraButton label={mobileCopy("Assign reviewer")} variant="secondary" fullWidth={false} onPress={onAssignReviewer} /> : null}
        <ProovraButton label={mobileCopy("Open report")} variant="secondary" fullWidth={false} disabled={!reportAvailable} onPress={onOpenReport} />
      </View>
      {!reportAvailable ? (
        <ProovraText variant="label" color={theme.color.ink.muted}>
          {reportPending ? mobileCopy("The report is still being generated.") : mobileCopy("No report has been generated for this record yet.")}
        </ProovraText>
      ) : null}
    </ProovraCard>
  );
}

/** EvidenceReviewTab.tsx:280-341 — the private-notes head, boundary and notes. */
export function PrivateNotesHead({ record, canSeeReviewerOps }: { record: RecordView; canSeeReviewerOps: boolean }) {
  const mobileCopy = useMobileCopy();
  return (
    <ProovraCard testID="private-notes-section">
      <ProovraText variant="h3" weight="semibold">{mobileCopy("Private notes & annotations")}</ProovraText>
      <BoundaryNote title={mobileCopy("Boundary")} body={mobileCopy("Private review notes are not included in public verification or external packages unless explicitly exported.")} />
      {record.governanceLabels && canSeeReviewerOps ? (
        <BoundaryNote
          title="Governance"
          body={`${record.governanceLabels.reviewerComments}, ${record.governanceLabels.legalNotes}, and ${record.governanceLabels.annotations} are internal workspace materials. They are not included in public verification, the fixed PDF report, or the verification package.`}
        />
      ) : null}
      {record.internalNotes ? <BoundaryNote title={mobileCopy("Private session note")} body={record.internalNotes} /> : null}
    </ProovraCard>
  );
}

/**
 * EvidenceReviewTab.tsx:369-560 — Lifecycle management. Facts, retention as a
 * FACT, and actions the lifecycle projection offers; a disabled trash states
 * the server's reason rather than opening a dialog that 409s.
 */
export function LifecycleManagementCard({
  lifecycle,
  actor,
  facts,
  busy,
  onRestoreArchive,
  onArchive,
  onRestoreTrash,
  onTrash,
}: {
  lifecycle: LifecycleProjection | null;
  /** B5A-F-03 / A2-14 — what the caller may do; absent = everything (server decides). */
  actor?: { canArchive: boolean; canTrash: boolean; canRestoreFromTrash: boolean };
  facts: Array<{ label: string; value: string }>;
  busy: boolean;
  onRestoreArchive: () => void;
  onArchive: () => void;
  onRestoreTrash: () => void;
  onTrash: () => void;
}) {
  const mobileCopy = useMobileCopy();
  const productState = lifecycle?.productState ?? "ACTIVE";
  const retention = retentionPosture(lifecycle);
  const trashDisabled = !lifecycle?.canTrash;
  const may = actor ?? { canArchive: true, canTrash: true, canRestoreFromTrash: true };
  return (
    <ProovraCard testID="lifecycle-management">
      <ProovraText variant="h3" weight="semibold">{mobileCopy("Lifecycle management")}</ProovraText>
      <FactsGrid items={facts} />
      {retention.retainedUntilLabel || retention.objectLockLabel || retention.legalHold ? (
        <View testID="retention-posture" style={styles.stackTight}>
          {retention.retainedUntilLabel ? <ProovraText variant="label">{retention.retainedUntilLabel}</ProovraText> : null}
          {retention.objectLockLabel ? <ProovraText variant="label">{retention.objectLockLabel}</ProovraText> : null}
          {retention.legalHold ? <ProovraText variant="label">{mobileCopy("Legal hold: active")}</ProovraText> : null}
          {retention.destructionNote ? <ProovraText variant="label" color={theme.color.ink.muted}>{retention.destructionNote}</ProovraText> : null}
        </View>
      ) : null}
      {productState === "DESTROYED" ? (
        <Alert testID="evidence-tombstone" tone="info" title={DESTROYED_COPY.title} body={DESTROYED_COPY.body} />
      ) : (
        <>
          <View style={styles.actionsRow}>
            {lifecycle?.canUnarchive && may.canArchive ? <ProovraButton label={mobileCopy("Restore to active")} variant="secondary" fullWidth={false} disabled={busy} onPress={onRestoreArchive} /> : null}
            {lifecycle?.canArchive && may.canArchive ? <ProovraButton label={mobileCopy("Archive evidence")} accessibilityLabel={mobileCopy("Archive evidence (lifecycle)")} variant="secondary" fullWidth={false} disabled={busy} onPress={onArchive} /> : null}
            {lifecycle?.canRestoreFromTrash && may.canRestoreFromTrash ? (
              <ProovraButton label={mobileCopy("Restore from trash")} accessibilityLabel={mobileCopy("Restore from trash (lifecycle)")} variant="secondary" fullWidth={false} disabled={busy} onPress={onRestoreTrash} />
            ) : productState !== "TRASHED" && may.canTrash ? (
              <ProovraButton label={mobileCopy("Move to trash")} accessibilityLabel={mobileCopy("Move to trash (lifecycle)")} variant="danger" fullWidth={false} disabled={trashDisabled || busy} onPress={onTrash} />
            ) : null}
          </View>
          {trashDisabled && productState !== "TRASHED" && may.canTrash ? (
            <Alert
              testID="lifecycle-trash-helper"
              tone="warn"
              title={lifecycle?.trashBlockReason === "LEGAL_HOLD_ACTIVE" ? mobileCopy("Lifecycle changes are unavailable") : mobileCopy("Move to trash is unavailable")}
              body={lifecycle ? trashUnavailableMessage(lifecycle.trashBlockReason) : mobileCopy("Record state is loading. Try again in a moment.")}
            >
              {lifecycle?.canArchive ? <ProovraText variant="label" color={theme.color.ink.secondary}>{ARCHIVE_AS_ALTERNATIVE_COPY}</ProovraText> : null}
            </Alert>
          ) : null}
        </>
      )}
    </ProovraCard>
  );
}

/* ------------------------------------------------------------ hero identity */

export function HeroIdentityLine({ record, statusLabel, statusTone }: { record: RecordView; statusLabel: string; statusTone: "verified" | "pending" | "risk" | "neutral" | "governance" | "info" }) {
  return (
    <View style={styles.identity} testID="evidence-identity">
      <ProovraBadge tone={statusTone} label={statusLabel} />
      {record.typeLabel ? <ProovraText variant="label" color={theme.color.ink.secondary}>{record.typeLabel}</ProovraText> : null}
      {record.id ? <ProovraText variant="label" mono color={theme.color.ink.secondary}>{`• Record ${record.id.slice(0, 8)}`}</ProovraText> : null}
      <ProovraText variant="label" color={theme.color.ink.secondary}>{`• ${record.multipart ? `${record.itemCount} items` : "Single item"}`}</ProovraText>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2 },
  fact: {
    flexGrow: 1,
    flexBasis: "45%",
    padding: theme.space.s2,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.color.border.subtle,
    backgroundColor: theme.color.surface.muted,
    gap: 2,
  },
  note: { padding: theme.space.s3, borderRadius: theme.radius.md, borderWidth: 1, gap: theme.space.s1 },
  alert: { padding: theme.space.s3, borderRadius: theme.radius.lg, borderWidth: 1, gap: theme.space.s2, marginBottom: theme.space.s3 },
  disclosure: { borderWidth: 1, borderColor: theme.color.border.default, borderRadius: theme.radius.lg, marginTop: theme.space.s2 },
  disclosureHead: { flexDirection: "row", alignItems: "center", padding: theme.space.s3, minHeight: 44 },
  disclosureBody: { paddingHorizontal: theme.space.s3, paddingBottom: theme.space.s3, gap: theme.space.s2 },
  stack: { gap: theme.space.s3, marginTop: theme.space.s2 },
  stackTight: { gap: theme.space.s1 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2 },
  railField: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.s2 },
  signal: { borderLeftWidth: 3, paddingLeft: theme.space.s2, paddingVertical: theme.space.s1, gap: 2 },
  placeholder: { padding: theme.space.s4, borderRadius: theme.radius.md, backgroundColor: theme.color.surface.muted, gap: theme.space.s1, marginBottom: theme.space.s2 },
  previewImage: { width: "100%", height: 240, borderRadius: theme.radius.md, backgroundColor: theme.color.surface.muted, marginBottom: theme.space.s2 },
  itemCard: { borderWidth: 1, borderRadius: theme.radius.lg, padding: theme.space.s3, gap: theme.space.s1, marginTop: theme.space.s2 },
  inlineValue: { flexShrink: 1, textAlign: "right" },
  matrixRow: { paddingVertical: theme.space.s2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.color.border.subtle, gap: 2 },
  dayGroup: { borderLeftWidth: 3, paddingLeft: theme.space.s3, gap: theme.space.s1 },
  actionsRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.s2, marginTop: theme.space.s2 },
  identity: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.space.s2, marginTop: theme.space.s2 },
});
