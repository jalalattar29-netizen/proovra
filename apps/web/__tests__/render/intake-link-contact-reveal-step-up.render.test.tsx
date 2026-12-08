import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const TEAM = "11111111-1111-4111-8111-111111111111";
const LINK = "44444444-4444-4444-8444-444444444444";

vi.mock("../../lib/sentry", () => ({ captureException: () => {} }));
vi.mock("../../lib/platform-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/platform-context")>()),
  useActiveWorkspaceId: () => "11111111-1111-4111-8111-111111111111",
  useTeamId: () => "11111111-1111-4111-8111-111111111111",
}));

import { RecordsSurface } from "../../app/(app)/intake-links/_components/RecordsSurface";
import type { IntakeLinkListItem } from "../../app/(app)/intake-links/_lib/types";

const ISO = "2026-11-20T10:00:00.000Z";
const RAW_EMAIL = "recipient@contact.example.test";
const RAW_PHONE = "+447700900123";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const item: IntakeLinkListItem = {
  link: {
    id: LINK,
    teamId: TEAM,
    workflowTemplateSlug: "general-evidence-record",
    workflowTemplateVersion: 1,
    workflowTemplateName: "General evidence record",
    intakeMode: "EXTERNAL_ONE_TIME",
    caseId: null,
    recipientLabel: "Dana",
    customerId: null,
    recipientEmailPreview: "r***@contact.example.test",
    recipientPhonePreview: "+44 ••• 23",
    recipientEmail: null,
    recipientPhone: null,
    hasRecipientEmail: true,
    hasRecipientPhone: true,
    recipientContactRevealAuthorized: true,
    maxUses: 1,
    usedCount: 0,
    status: "ACTIVE",
    expiresAtUtc: "2026-12-20T10:00:00.000Z",
    revokedAtUtc: null,
    revokedReason: null,
    archivedAtUtc: null,
    createdAt: ISO,
    updatedAt: ISO,
  },
  delivery: {
    latestStatus: null,
    latestChannel: "MANUAL",
    latestAtUtc: null,
    latestSentAtUtc: null,
    latestDeliveredAtUtc: null,
    latestFailedAtUtc: null,
    latestErrorCode: null,
    attemptCount: 0,
    channelsAttempted: [],
    latestProviderMessageId: null,
  },
  activity: {
    firstOpenedAtUtc: null,
    lastOpenedAtUtc: null,
    firstStartedAtUtc: null,
    lastStartedAtUtc: null,
    firstSubmittedAtUtc: null,
    lastSubmittedAtUtc: null,
    sessionsCreated: 0,
    sessionsOpened: 0,
    sessionsStarted: 0,
    sessionsSubmitted: 0,
    sessionsExpired: 0,
    sessionsRevoked: 0,
    evidenceCount: 0,
  },
  computedLifecycle: "CREATED",
} as IntakeLinkListItem;

const handlers = {
  onOpenDetails: () => {},
  onOpenDelivery: () => {},
  onOpenSubmissions: () => {},
  onDisable: () => {},
  onArchive: () => {},
  pendingArchiveId: null,
};

const fetchMock = vi.fn();
const revealCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes(`/v1/workflow/intake-links/${LINK}/recipient-contact`));
const stepUpCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/step-up/"));

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input: unknown) => {
    if (String(input).includes(`/v1/workflow/intake-links/${LINK}/recipient-contact`)) {
      return json({ recipientContact: { recipientEmail: RAW_EMAIL, recipientPhone: RAW_PHONE } });
    }
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("intake contact display without mandatory MFA", () => {
  it("shows contact directly when the API authorized it; no per-row reveal or step-up", () => {
    const authorized = { ...item, link: { ...item.link, recipientEmail: RAW_EMAIL, recipientPhone: RAW_PHONE } };
    render(<RecordsSurface items={[authorized]} handlers={handlers} now={Date.parse(ISO)} />);
    expect(screen.getAllByText(RAW_EMAIL).length).toBeGreaterThan(0);
    expect(screen.getAllByText(RAW_PHONE).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Show full contact" })).toBeNull();
    expect(revealCalls()).toHaveLength(0);
    expect(stepUpCalls()).toHaveLength(0);
  });

  it("an authorized masked legacy response can be revealed without MFA enrollment", async () => {
    render(<RecordsSurface items={[item]} handlers={handlers} now={Date.parse(ISO)} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Show full contact" })[0]!);
    await waitFor(() => expect(screen.getAllByText(RAW_PHONE).length).toBeGreaterThan(0));
    expect(revealCalls()).toHaveLength(1);
    expect(stepUpCalls()).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a reader without contact authority sees only the mask and cannot ask for disclosure", () => {
    const masked = { ...item, link: { ...item.link, recipientContactRevealAuthorized: false } };
    render(<RecordsSurface items={[masked]} handlers={handlers} now={Date.parse(ISO)} />);
    expect(screen.queryByText(RAW_PHONE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Show full contact" })).toBeNull();
    expect(revealCalls()).toHaveLength(0);
  });

  it("a refused fallback request does not show contact or start an MFA ceremony", async () => {
    fetchMock.mockImplementation(async () => json({ error: { code: "FORBIDDEN", message: "Contact access denied" } }, 403));
    render(<RecordsSurface items={[item]} handlers={handlers} now={Date.parse(ISO)} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Show full contact" })[0]!);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Show full contact" })[0]!.hasAttribute("disabled")).toBe(false));
    expect(screen.queryByText(RAW_PHONE)).toBeNull();
    expect(stepUpCalls()).toHaveLength(0);
  });
});
