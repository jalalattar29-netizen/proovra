import { useMobileCopy } from "../mobile-copy";
/**
 * HOME SECTIONS (T-14) — the touch rendering of web Home cards:
 * Active matters, Public verification links and Team work. Models come from
 * `src/product/home-sections.ts`; Report production lives in
 * `home-overview.tsx` with its row actions.
 */
import React from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";

import { describeRelativeTime } from "../lib/relative-time";
import type { CaseHealthSummary } from "../product/home-dashboard";
import {
  MATTER_VERDICT_LABEL,
  matterChainLabel,
  middleTruncate,
  type ActiveMatters,
  type MatterVerdict,
  type TeamWork,
  type VerificationHealth,
} from "../product/home-sections";
import { theme } from "../theme/theme";
import { ProovraBadge, ProovraButton, ProovraCard, ProovraListRow, ProovraSection, ProovraText } from "./index";
import { ProovraEmpty, ProovraKpiGrid } from "./patterns";

const VERDICT_TONE: Record<MatterVerdict, "risk" | "pending" | "verified"> = {
  action_required: "risk",
  needs_work: "pending",
  healthy: "verified",
};

/** The web shows three rows and a "View all N →" link (HOME_PREVIEW_LIMIT). */
const PREVIEW = 3;

function Link({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  return (
    <ProovraText variant="label" weight="semibold" color={theme.color.accent.a600} accessibilityRole="link"
      accessibilityLabel={label} onPress={onPress} testID={testID}>
      {label}
    </ProovraText>
  );
}

export function HomeActiveMattersSection({
  matters,
  summary = null,
}: {
  matters: ActiveMatters;
  /** web CaseHealthSummary — header chips, each hidden at 0. */
  summary?: CaseHealthSummary | null;
}) {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const chips = summary
    ? [
        summary.gapsCount > 0 ? { key: "gaps", label: `${summary.gapsCount} with evidence gaps`, tone: "pending" as const } : null,
        summary.blockersCount > 0 ? { key: "blocked", label: `${summary.blockersCount} blocked`, tone: "risk" as const } : null,
        summary.unlinkedCount > 0
          ? { key: "unlinked", label: `${summary.unlinkedCount} unlinked record${summary.unlinkedCount === 1 ? "" : "s"}`, tone: "info" as const }
          : null,
        summary.unreviewedCount > 0 ? { key: "unreviewed", label: `${summary.unreviewedCount} not reviewed`, tone: "pending" as const } : null,
      ].filter((c): c is NonNullable<typeof c> => c !== null)
    : [];
  return (
    <ProovraSection title={mobileCopy("Active cases")}>
      {chips.length > 0 ? (
        <View testID="home-case-health-summary" style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space.s1, marginBottom: theme.space.s2 }}>
          {chips.map((c) => (
            <ProovraBadge key={c.key} label={c.label} tone={c.tone} />
          ))}
        </View>
      ) : null}
      {!matters.available ? (
        // An unavailable projection is not an empty workspace.
        <ProovraText variant="bodySm" color={theme.color.ink.muted}>{mobileCopy("Matters could not be loaded right now.")}</ProovraText>
      ) : matters.rows.length === 0 ? (
        <ProovraEmpty
          presence="inline"
          title={mobileCopy("No active matters yet")}
          purpose="Group related evidence into a case to track a matter end-to-end."
          action={<ProovraButton label={mobileCopy("Create case")} fullWidth={false} onPress={() => router.push("/cases" as never)} />}
        />
      ) : (
        <ProovraCard testID="home-active-matters">
          {matters.rows.slice(0, PREVIEW).map((r) => (
            <View key={r.caseId} style={{ gap: 4, paddingVertical: theme.space.s1 }}>
              <ProovraListRow
                title={r.caseName}
                subtitle={[
                  r.statusLabel !== "On track" ? r.statusLabel : null,
                  matterChainLabel(r),
                  `${r.evidenceCount} ${r.evidenceCount === 1 ? "record" : "records"}`,
                  r.lastActivityAtUtc ? describeRelativeTime(r.lastActivityAtUtc) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                accessibilityHint={mobileCopy("Opens the matter")}
                testID={`home-matter-${r.caseId}`}
                onPress={() => router.push(`/case/${r.caseId}` as never)}
              />
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.space.s1 }}>
                <ProovraBadge label={MATTER_VERDICT_LABEL[r.verdict]} tone={VERDICT_TONE[r.verdict]} />
                {r.hasActiveLegalHold ? <ProovraBadge label={mobileCopy("Legal hold")} tone="neutral" /> : null}
                <Link label={mobileCopy("Open matter →")} onPress={() => router.push(`/case/${r.caseId}` as never)} />
              </View>
            </View>
          ))}
          {matters.rows.length > PREVIEW ? (
            <Link label={`View all ${matters.rows.length} →`} testID="home-matters-view-all" onPress={() => router.push("/cases" as never)} />
          ) : null}
        </ProovraCard>
      )}
    </ProovraSection>
  );
}

export function HomeVerificationHealthSection({ health }: { health: VerificationHealth }) {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  const openVerify = (verificationRef: string) => router.push(`/verify?id=${encodeURIComponent(verificationRef)}` as never);
  return (
    <ProovraSection title={mobileCopy("Verification pages")}>
      {health.empty ? (
        <ProovraText variant="bodySm" color={theme.color.ink.secondary}>
          {mobileCopy("Every finalized record gets a permanent verification page — letting anyone independently confirm your evidence.")}
        </ProovraText>
      ) : null}
      {/* Counts by disclosure (the server's verificationPages); nothing here is "published". */}
      <ProovraKpiGrid
        items={[
          { key: "verificationOnly", label: "Verification only", value: String(health.verificationOnly) },
          { key: "contentPreview", label: "Content preview", value: String(health.contentPreview) },
          { key: "unavailable", label: "Unavailable", value: String(health.unavailable), tone: health.unavailable > 0 ? "pending" : undefined },
        ]}
      />
      {health.recentDisclosureChanges.length > 0 ? (
        <ProovraCard testID="home-verify-recent-disclosure">
          <ProovraText variant="label" weight="bold" color={theme.color.ink.muted}>
            {mobileCopy("RECENT DISCLOSURE CHANGES")}
          </ProovraText>
          {health.recentDisclosureChanges.map((pub) => (
            <ProovraListRow
              key={pub.href + pub.occurredAt}
              title={pub.label}
              subtitle={describeRelativeTime(pub.occurredAt)}
              onPress={() => router.push(pub.href as never)}
            />
          ))}
        </ProovraCard>
      ) : null}
      {health.verifiable.length > 0 ? (
        <ProovraCard testID="home-verifiable">
          {health.verifiable.slice(0, PREVIEW).map((v) => {
            const hasTitle = Boolean(v.title && v.title !== v.evidenceId);
            return (
              <View
                key={v.evidenceId}
                testID={`home-verifiable-${v.evidenceId}`}
                style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: theme.space.s2, paddingVertical: 4 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space.s1, flex: 1 }}>
                  <ProovraText variant="bodySm" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {hasTitle ? v.title : middleTruncate(v.evidenceId)}
                  </ProovraText>
                  <ProovraText variant="label" weight="semibold" color={theme.color.status.verified.fg}>
                    {mobileCopy("Live")}
                  </ProovraText>
                </View>
                <Link label={mobileCopy("Open verify →")} onPress={() => openVerify(v.verificationRef)} />
              </View>
            );
          })}
          {health.verifiable.length > PREVIEW ? (
            <Link label={mobileCopy("View all links →")} testID="home-verify-view-all" onPress={() => router.push("/evidence" as never)} />
          ) : null}
        </ProovraCard>
      ) : null}
    </ProovraSection>
  );
}

export function HomeTeamWorkSection({ team }: { team: TeamWork }) {
  const mobileCopy = useMobileCopy();
  const router = useRouter();
  // T-121 — "Team" names the plan only; the action opens the Collaboration Teams screen.
  return (
    <ProovraSection
      title={mobileCopy("Team work")}
      action={<ProovraButton label={mobileCopy("Collaboration Teams")} variant="ghost" fullWidth={false} onPress={() => router.push("/teams" as never)} />}
    >
      <ProovraKpiGrid
        items={[
          { key: "review", label: "Awaiting review", value: String(team.submissionsAwaitingReview) },
          { key: "today", label: "Reports today", value: String(team.reportsToday) },
          { key: "members", label: "Members", value: String(team.members) },
          // An invitation count the envelope does not carry is not zero.
          ...(team.pendingInvites === null ? [] : [{ key: "invites", label: "Pending invites", value: String(team.pendingInvites) }]),
        ]}
      />
    </ProovraSection>
  );
}
