"use client";
import { useAssuranceCopy as useExpansionCopy } from "../../../../lib/assurance-copy/use-assurance-copy";

import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { TrustCenterSectionList } from "../_section-list";

export default function SecurityCenterPage() {
  const expansionCopy = useExpansionCopy();
  return (
    <PageRouteGate routeId="workspace.trust_center">
      <TrustCenterSectionList
        kind="SECURITY"
        title={expansionCopy.text("Security Documentation Center")}
        description={expansionCopy.text("Authentication, authorisation, RBAC, MFA, SAML, SCIM, encryption, KMS, audit logging, evidence immutability, object lock, access controls, monitoring, incident response, disaster recovery, retention, deletion, security contacts.")}
        anchor="security"
        relatedLinks={[
          { label: "Security & Responsible Disclosure", href: "/settings/legal/security" },
          { label: "Incident Response Policy", href: "/settings/legal/incident-response" },
          {
            label: "Technical & Organizational Measures",
            href: "/settings/legal/toms",
          },
        ]}
      />
    </PageRouteGate>
  );
}
