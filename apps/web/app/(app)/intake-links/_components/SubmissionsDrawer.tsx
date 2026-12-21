"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../../../lib/intake-verify-copy/use-intake-verify-copy";

/**
 * Intake links — submissions for one link.
 *
 * Counts are derived from the SAME session list rendered below, never from a
 * second server aggregate, so the number in the summary can never disagree
 * with the rows the operator can see.
 */

import * as React from "react";

import { AppStatusBadge } from "../../../../components/app-primitives/AppStatusBadge";
import { apiFetch } from "../../../../lib/api";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { canOpenEvidence } from "../../../../lib/intake-links/state-model";
import type { IntakeSubmissionsPayload } from "../_lib/types";
import { describeRelativeTime } from "../_lib/rowModel";
import { Drawer } from "./Drawer";

/** Session status → the same tone contract the rest of the surface uses. */
function sessionTone(status: string): "green" | "indigo" | "slate" | "red" {
  switch (String(status).toUpperCase()) {
    case "SUBMITTED":
      return "green";
    case "UPLOAD_STARTED":
    case "UPLOAD_COMPLETED":
      return "indigo";
    case "REVOKED":
      return "red";
    default:
      return "slate";
  }
}

function sessionLabel(status: string): string {
  switch (String(status).toUpperCase()) {
    case "SUBMITTED":
      return "Submitted";
    case "OPENED":
      return "Opened";
    case "UPLOAD_STARTED":
      return "Upload started";
    case "UPLOAD_COMPLETED":
      return "Upload complete";
    case "ABANDONED":
      return "Abandoned";
    case "EXPIRED":
      return "Expired";
    case "REVOKED":
      return "Revoked";
    default:
      return "Created";
  }
}

export function SubmissionsDrawer({
  linkId,
  onClose,
}: {
  linkId: string;
  onClose: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  const [payload, setPayload] = React.useState<IntakeSubmissionsPayload | null>(
    null,
  );
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    apiFetch(
      `/v1/workflow/intake-links/${encodeURIComponent(linkId)}/submissions`,
      { method: "GET" },
    )
      .then((res) => {
        if (!cancelled) setPayload(res as IntakeSubmissionsPayload);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            toSafeUserError(err, {
              message: "Couldn't load submissions.",
            }).message,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [linkId]);

  const sessions = payload?.sessions ?? [];
  const submitted = sessions.filter(
    (s) => String(s.status).toUpperCase() === "SUBMITTED",
  ).length;
  const inProgress = sessions.filter((s) => {
    const u = String(s.status).toUpperCase();
    return u === "OPENED" || u === "UPLOAD_STARTED" || u === "UPLOAD_COMPLETED";
  }).length;
  const withEvidence = sessions.filter((s) => Boolean(s.evidenceId)).length;

  return (
    <Drawer
      title={expansionCopy.text("Submissions")}
      subtitle={payload ? payload.link.workflowTemplateName : undefined}
      onClose={onClose}
      testId="intake-link-submissions-drawer"
    >
      {expansionCopy.text(error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="app-alert app-alert--danger" role="alert">
          {expansionCopy.text(error)}
        </p>
      ) : null)}

      {expansionCopy.text(!payload && !error ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note" aria-busy="true">{expansionCopy.text("Loading submissions…")}</p>
      ) : null)}

      {payload ? (
        <>
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ilk-note" data-intake-link-submissions-counts="true">
            {sessions.length}{expansionCopy.text(" total · ")}{submitted}{expansionCopy.text(" submitted · ")}{inProgress}{expansionCopy.text(" in progress · ")}{withEvidence}{expansionCopy.text(" evidence ")}{expansionCopy.plural("record", withEvidence === 1)}
          </p>

          {sessions.length === 0 ? (
            <div className="app-empty" data-intake-link-submissions-empty="true">
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("No submissions yet")}</strong>
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("The link is ready. Nothing has been uploaded through it so far.")}</p>
            </div>
          ) : (
            <ul className="ilk-submissions">
              {sessions.map((s, idx) => {
                const contributor = s.pseudonym
                  ? `Alias: ${s.pseudonym}`
                  : (s.submitterDisplayName ??
                    s.submitterEmailPreview ??
                    s.submitterPhonePreview ??
                    "Anonymous");
                const openability = canOpenEvidence(s);
                return (
                  <li
                    key={s.id}
                    className="ilk-history__item"
                    data-intake-link-submission-row={s.id}
                  >
                    <div className="ilk-history__head">
                      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-intake-link-submission-title={idx + 1}>{expansionCopy.text("Submission #")}{expansionCopy.text(idx + 1)}
                      </strong>
                      <AppStatusBadge tone={sessionTone(s.status)} fill="solid">
                        {expansionCopy.text(sessionLabel(s.status))}
                      </AppStatusBadge>
                    </div>
                    <dl className="ilk-card__facts">
                      <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Contributor")}</dt>
                      <dd className="ilk-ltr">{contributor}</dd>
                      <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Opened")}</dt>
                      <dd>
                        {expansionCopy.text(s.openedAtUtc
                          ? describeRelativeTime(s.openedAtUtc)
                          : "Not opened")}
                      </dd>
                      <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Submitted")}</dt>
                      <dd>
                        {expansionCopy.text(s.submittedAtUtc
                          ? describeRelativeTime(s.submittedAtUtc)
                          : "—")}
                      </dd>
                    </dl>
                    {openability.canOpen ? (
                      <div>
                        <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          className="app-secondary-action"
                          href={`/evidence/${encodeURIComponent(s.evidenceId as string)}`}
                          data-intake-link-submission-open-evidence={s.evidenceId}
                        >{expansionCopy.text("Open evidence")}</a>
                      </div>
                    ) : (
                      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        className="ilk-note"
                        data-intake-link-submission-waiting={
                          openability.reason === "no_evidence_yet"
                            ? "true"
                            : undefined
                        }
                        data-intake-link-submission-terminal={
                          openability.reason === "session_terminal"
                            ? "true"
                            : undefined
                        }
                      >
                        {expansionCopy.text(openability.reason === "no_evidence_yet"
                          ? "Waiting for files — no evidence record yet."
                          : "This session is closed; no evidence record was produced.")}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : null}
    </Drawer>
  );
}

export default SubmissionsDrawer;
