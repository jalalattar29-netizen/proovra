/**
 * OA-33 — /admin/provisioning, the invitations section.
 *
 * It used to call the organization's OWN invitation routes
 * (`/v1/orgs/:id/invites…`), which authorize on organization membership. A
 * platform operator is not a member, so the section always ended in its own
 * denial. It now states the scope, makes NO request, and links only to what
 * the platform supports.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import {
  InvitationGovernanceSection,
  organizationMembersAdminPath,
} from "../../app/(app)/admin/provisioning/_sections/InvitationGovernanceSection";
import { ROUTE_REGISTRY } from "../../lib/navigation/routeRegistry";

const ORG = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OA-33 — invitations on the provisioning page", () => {
  it("makes no request at all, with or without a target organization", async () => {
    render(<InvitationGovernanceSection organizationId={ORG} />);
    cleanup();
    render(<InvitationGovernanceSection organizationId="" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says who manages member invitations and that the platform does not", () => {
    render(<InvitationGovernanceSection organizationId={ORG} />);
    const statement = screen.getByTestId("invite-governance-scope-statement").textContent ?? "";
    expect(statement).toMatch(/Member invitations belong to the organization, not to the platform/);
    expect(statement).toMatch(/does not list, resend or revoke a\s+customer's member invitations/);
    // The old controls are gone.
    expect(screen.queryByTestId("invite-governance-denied")).toBeNull();
    expect(screen.queryByTestId("invite-governance-org-id")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("links to the platform capability that exists: the customer record (owner invitation)", () => {
    render(<InvitationGovernanceSection organizationId={ORG} />);
    const link = screen.getByTestId("invite-governance-open-customer");
    expect(link.getAttribute("href")).toBe(`/admin/customers/${ORG}`);
    expect(link.textContent).toMatch(/Open this customer's record/);
    expect(screen.getByTestId("invite-governance-owner-invite").textContent).toMatch(/reissue it there/);
    const support = screen.getByRole("link", { name: "Support access" });
    expect(support.getAttribute("href")).toBe("/admin/support-access");
    // Both destinations are real platform-admin routes.
    for (const href of ["/admin/support-access", "/admin/customers"]) {
      expect(ROUTE_REGISTRY.some((r) => r.href === href && r.domain === "PLATFORM_ADMIN")).toBe(true);
    }
  });

  it("names the organization's own workflow as text, not as a link the operator cannot open", () => {
    render(<InvitationGovernanceSection organizationId={ORG} />);
    const path = screen.getByTestId("invite-governance-members-path");
    expect(path.textContent).toBe(organizationMembersAdminPath(ORG));
    expect(path.textContent).toBe(`/organizations/${ORG}/admin/members`);
    // Not a link: no anchor on the page points into /organizations.
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.some((h) => h.startsWith("/organizations"))).toBe(false);
    expect(screen.getByTestId("invite-governance-customer-workflow").textContent).toMatch(
      /will not open for a platform operator/,
    );
  });

  it("without a valid target it points at the customer list and invents no id", () => {
    render(<InvitationGovernanceSection organizationId="not-a-uuid" />);
    expect(screen.getByTestId("invite-governance-open-customers").getAttribute("href")).toBe("/admin/customers");
    expect(screen.queryByTestId("invite-governance-members-path")).toBeNull();
    expect(screen.getByTestId("invite-governance-no-target")).toBeTruthy();
  });

  it("the source calls no tenant invitation route and no API at all", () => {
    const src = readFileSync(
      resolve(__dirname, "../../app/(app)/admin/provisioning/_sections/InvitationGovernanceSection.tsx"),
      "utf8",
    );
    // Strip the header comment, which quotes the routes it stopped calling.
    const code = src.slice(src.indexOf('import Link from "next/link";'));
    expect(code).not.toMatch(/apiFetch/);
    expect(code).not.toMatch(/\/v1\//);
    expect(code).not.toMatch(/fetch\(/);
    // And the platform did not grow a tenant-invitation route to compensate.
    const adminRoutes = readFileSync(
      resolve(__dirname, "../../../../services/api/src/routes/admin-provisioning.routes.ts"),
      "utf8",
    );
    expect(adminRoutes).not.toMatch(/\/v1\/admin\/orgs\/:id\/invites/);
    expect(adminRoutes).toMatch(/\/v1\/admin\/orgs\/:id\/owner-invite\/reissue/);
  });
});
