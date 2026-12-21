import type { Metadata } from "next";
import { cookies } from "next/headers";
import { localeFromCookies } from "../lib/i18n";
import "../components/marketing/home-german.css";
import { MarketingHeader } from "../components/marketing/MarketingHeader";
import { HeroV2 } from "../components/marketing/hero-v2/HeroV2";
import { TrustedStandards } from "../components/marketing/TrustedStandards";
import { VerifyInstantly } from "../components/marketing/VerifyInstantly";
import { EvidenceLifecycle } from "../components/marketing/EvidenceLifecycle";
import { EvidenceOperations } from "../components/marketing/EvidenceOperations";
import { IndustriesGrid } from "../components/marketing/IndustriesGrid";
import { SecurityMethodology } from "../components/marketing/SecurityMethodology";
import { ProofInAction } from "../components/marketing/ProofInAction";
import { EnterpriseOperationsPlatform } from "../components/marketing/EnterpriseOperationsPlatform";
import { EnterpriseGovernanceSecurity } from "../components/marketing/EnterpriseGovernanceSecurity";
import { IntegrationsComplianceSection } from "../components/marketing/IntegrationsComplianceSection";
import { ImportantClarification } from "../components/marketing/ImportantClarification";
import { EnterpriseFooter } from "../components/marketing/EnterpriseFooter";
import { RevealSection } from "../components/motion";

export async function generateMetadata(): Promise<Metadata> {
  const jar = await cookies();
  const { locale } = localeFromCookies((name) => jar.get(name)?.value);
  return { description: locale === "de"
    ? "Digitale Beweisinfrastruktur für verlässliche Abläufe."
    : "Digital evidence infrastructure for high-trust operations." };
}

export default function HomePage() {
  return (
    <main
      className="min-h-screen w-full bg-[var(--proovra-page-bg)] text-[#0F172A]"
      style={{ fontFamily: "var(--font-jakarta), Inter, system-ui, sans-serif", overflowX: "clip" }}
    >
      <MarketingHeader />
      <HeroV2 />
      <RevealSection direction="up"><TrustedStandards /></RevealSection>
      <RevealSection direction="right"><VerifyInstantly /></RevealSection>
      <RevealSection direction="left"><EvidenceLifecycle /></RevealSection>
      <RevealSection direction="up"><EvidenceOperations /></RevealSection>
      <RevealSection direction="right"><IndustriesGrid /></RevealSection>
      <RevealSection direction="left"><SecurityMethodology /></RevealSection>
      <RevealSection direction="up"><ProofInAction /></RevealSection>
      <RevealSection direction="right"><EnterpriseOperationsPlatform /></RevealSection>
      <RevealSection direction="left"><EnterpriseGovernanceSecurity /></RevealSection>
      <RevealSection direction="up"><IntegrationsComplianceSection /></RevealSection>
      <RevealSection direction="right"><ImportantClarification /></RevealSection>
      <EnterpriseFooter />
    </main>
  );
}
