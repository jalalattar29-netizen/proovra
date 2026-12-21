"use client";
import {PublicCompletionSurface} from "../../lib/public-completion-copy/PublicCompletionSurface";
import {usePublicCompletionCopy as useExpansionCopy} from "../../lib/public-completion-copy/use-public-completion-copy";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Briefcase,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  FileText,
  Landmark,
  Link2,
  Lock,
  ShieldCheck,
  Sparkles,
  Users,
  type LucideIcon,
} from "lucide-react";
import { MarketingHeader } from "../../components/marketing/MarketingHeader";
import { EnterpriseFooter } from "../../components/marketing/EnterpriseFooter";
import { RequestDemoForm } from "../../components/request-demo-form";
import { SALES_ASSETS } from "../../lib/sales-assets";
import { MARKETING_BTN } from "../../lib/marketing-buttons";
import { RevealSection } from "../../components/motion";

/* ─── Shared primitives ───────────────────────────────────────────────── */

function SectionBadge({ children }: { children: ReactNode }) {
  return (
    <div className="flex justify-center">
      <span className="inline-flex items-center gap-2 rounded-full border border-[#E0E7FF] bg-white px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.06)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#7C3AED]" />
        {children}
      </span>
    </div>
  );
}

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h2 className="mx-auto mt-4 max-w-[860px] text-center text-[1.8rem] font-bold leading-[1.12] tracking-[-0.02em] text-[#0F172A] md:text-[2.2rem]">
      {children}
    </h2>
  );
}

function SectionSubheading({ children }: { children: ReactNode }) {
  return (
    <p className="mx-auto mt-4 max-w-[760px] text-center text-[14.5px] leading-[1.65] text-[#475569]">
      {children}
    </p>
  );
}

/* ─── Hero ────────────────────────────────────────────────────────────── */

function HeroSection({ isEnterpriseTrack }: { isEnterpriseTrack: boolean }) {
  const expansionCopy = useExpansionCopy();
  // Each chip's icon badge uses a filled circular gradient that matches the
  // brand's PROOVRA hero-scene workflow icons — light-to-dark gradient inside,
  // white glyph, soft outer glow tied to the brand color.
  const chips: {
    label: string;
    Icon: LucideIcon;
    gradient: string;
    glow: string;
  }[] = [
    {
      label: "Capture",
      Icon: Camera,
      gradient: "linear-gradient(135deg,#FB923C 0%,#EA580C 100%)",
      glow: "rgba(234,88,12,0.32)",
    },
    {
      label: "Intake",
      Icon: Link2,
      gradient: "linear-gradient(135deg,#22D3EE 0%,#0891B2 100%)",
      glow: "rgba(8,145,178,0.32)",
    },
    {
      label: "Verify",
      Icon: ShieldCheck,
      gradient: "linear-gradient(135deg,#3B82F6 0%,#1E40AF 100%)",
      glow: "rgba(30,64,175,0.32)",
    },
    {
      label: "Review",
      Icon: Users,
      gradient: "linear-gradient(135deg,#2DD4BF 0%,#0F766E 100%)",
      glow: "rgba(15,118,110,0.32)",
    },
    {
      label: "Govern",
      Icon: Landmark,
      gradient: "linear-gradient(135deg,#F472B6 0%,#EC4899 100%)",
      glow: "rgba(236,72,153,0.34)",
    },
    {
      label: "AI Assist",
      Icon: Sparkles,
      gradient: "linear-gradient(135deg,#A78BFA 0%,#7C3AED 100%)",
      glow: "rgba(124,58,237,0.34)",
    },
  ];

  const trustBullets = [
    "Personalized walkthrough for your use case",
    "Secure intake, verification, and reporting review",
    "Governance, audit, retention, and legal hold walkthrough",
    "Enterprise deployment, integrations, and security discussion",
  ];

  const sourcePath = isEnterpriseTrack
    ? "/request-demo?track=enterprise"
    : "/request-demo";

  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          backgroundImage: "url('/assets/backgrounds/proovra-page-hero-bg.png')",
          backgroundRepeat: "no-repeat",
          backgroundPosition: "center center",
          backgroundSize: "100% 100%",
        }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.44) 52%, rgba(255,255,255,0.22) 100%)",
        }}
      />

      <div className="relative mx-auto grid max-w-7xl gap-10 px-6 pb-12 pt-24 md:px-8 md:pb-16 md:pt-18 lg:grid-cols-[1fr_1.05fr] lg:items-start lg:pt-20">
        <div className="lg:pt-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#E0E7FF] bg-white/95 px-4 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.06)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#7C3AED]" />
            {isEnterpriseTrack ? expansionCopy.text("Enterprise Inquiry") : expansionCopy.text("Request a Demo")}
          </div>

          <h1 className="mt-5 max-w-[620px] text-[2rem] font-bold leading-[1.06] tracking-[-0.03em] text-[#07132B] md:text-[2.4rem] lg:text-[2.7rem]">{expansionCopy.text("See the complete PROOVRA platform")}{" "}
            <span
              className="bg-clip-text text-transparent"
              style={{
                backgroundImage:
                  "linear-gradient(90deg,#2563EB 0%,#4F46E5 50%,#7C3AED 100%)",
              }}
            >{expansionCopy.text("in action.")}</span>
          </h1>

          <p className="mt-5 max-w-[600px] text-[0.96rem] leading-[1.7] text-[#475569] md:text-[1rem]">{expansionCopy.text("Book a personalized walkthrough of PROOVRA's evidence operations platform — from secure intake and capture to verification, review, reporting, governance, and enterprise deployment.")}</p>

          {/* Platform coverage chips — filled-gradient icon badges.
              Fixed 3 × 2 grid at all breakpoints so the row stays balanced:
              Capture | Intake | Verify  /  Review | Govern | AI Assist. */}
          <div className="mt-7 grid grid-cols-3 gap-2.5">
            {chips.map(({ label, Icon, gradient, glow }) => (
              <span
                key={label}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-[#E5E7EB] bg-white py-1 pl-1 pr-3.5 text-[12.5px] font-semibold text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
              >
                <span
                  className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                  style={{
                    background: gradient,
                    boxShadow: `0 4px 10px ${glow}, inset 0 1px 0 rgba(255,255,255,0.35)`,
                  }}
                >
                  <Icon size={12} strokeWidth={2.4} className="text-white" />
                </span>
                {expansionCopy.text(label)}
              </span>
            ))}
          </div>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {trustBullets.map((b) => (
              <div
                key={b}
                className="flex items-start gap-2 text-[13px] text-[#475569]"
              >
                <CheckCircle2
                  size={16}
                  className="mt-[1px] shrink-0 text-[#15803D]"
                  strokeWidth={2.4}
                />
                {expansionCopy.text(b)}
              </div>
            ))}
          </div>
        </div>

        <div>
          <RequestDemoFormCard sourcePath={sourcePath} />
        </div>
      </div>
    </section>
  );
}

function RequestDemoFormCard({ sourcePath }: { sourcePath: string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <div
      id="request-demo-form"
      className="request-demo-card overflow-hidden rounded-[22px] border border-white/50 bg-white/[0.86] p-5 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-lg md:p-6"
    >
      <div className="text-[1.15rem] font-bold tracking-[-0.02em] text-[#07132B] md:text-[1.25rem]">{expansionCopy.text("Request a Demo")}</div>
      <p className="mt-1.5 text-[13px] leading-[1.55] text-[#475569]">{expansionCopy.text("Tell us what you want to evaluate and our team will prepare a relevant walkthrough.")}</p>

      <RequestDemoForm sourcePath={sourcePath} submitLabelKey="leadDemoRequestSubmit" />

      <p className="mt-3 inline-flex items-center gap-2 text-[11.5px] text-[#64748B]">
        <Lock size={12} />{expansionCopy.text("Your information is secure and will never be shared.")}</p>

      <style jsx>{`
        .request-demo-card :global(.input),
        .request-demo-card :global(input.input),
        .request-demo-card :global(textarea.input),
        .request-demo-card :global(select.input) {
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          color: #0f172a;
          font-size: 13.5px;
          padding: 8px 12px;
          box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .request-demo-card :global(.input:hover) {
          border-color: #cbd5e1;
        }
        .request-demo-card :global(.input:focus),
        .request-demo-card :global(.input:focus-visible) {
          outline: none;
          border-color: #2563eb;
          box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.18);
        }
        .request-demo-card :global(.input-has-error) {
          border-color: #ef4444;
        }
        .request-demo-card :global(.input-error) {
          color: #be123c;
          font-size: 12px;
          margin-top: 4px;
        }
      `}</style>
    </div>
  );
}

/* ─── Section 2 — What you can evaluate ───────────────────────────────── */

type EvaluateCard = {
  title: string;
  body: string;
  shows: string[];
  accent: string;
  accentSoft: string;
  Icon: LucideIcon;
  disclaimer?: string;
};

const EVALUATE_CARDS: EvaluateCard[] = [
  {
    title: "Capture & Secure Intake",
    body: "Collect evidence from uploads, devices, staff, clients, witnesses, vendors, or external contributors through controlled intake workflows.",
    shows: [
      "Mobile and web capture",
      "Secure intake links",
      "External submission requests",
      "Upload workflows",
      "Intake review before evidence enters the record",
    ],
    accent: "#EA580C",
    accentSoft: "rgba(234,88,12,0.10)",
    Icon: Camera,
  },
  {
    title: "Verification & Integrity",
    body: "Review integrity signals, timestamps, signatures, custody context, and independent verification results across each evidence record.",
    shows: [
      "SHA-256 integrity checks",
      "RFC 3161 timestamps",
      "OpenTimestamps anchoring",
      "Digital signatures",
      "Verification records",
      "Public verification pages",
    ],
    accent: "#1E40AF",
    accentSoft: "rgba(30,64,175,0.10)",
    Icon: ShieldCheck,
  },
  {
    title: "Reports & Verification Packages",
    body: "Generate review-ready reports and portable verification packages that include records, manifests, hashes, metadata, and audit context.",
    shows: [
      "Review-ready reports",
      "Verification packages",
      "Exportable evidence outputs",
      "Audit context",
      "Package verification workflow",
    ],
    accent: "#DB2777",
    accentSoft: "rgba(219,39,119,0.10)",
    Icon: FileText,
  },
  {
    title: "Cases & Reviewer Operations",
    body: "Organize evidence around claims, incidents, investigations, legal matters, reviewers, assignments, and operational review queues.",
    shows: [
      "Cases and matters",
      "Reviewer assignments",
      "Task workflows",
      "Review queues",
      "Investigation context",
      "Operational dashboards",
    ],
    accent: "#0F766E",
    accentSoft: "rgba(15,118,110,0.10)",
    Icon: Users,
  },
  {
    title: "Governance & Compliance",
    body: "Control retention, legal hold, access, policy enforcement, audit logs, and governance decisions across the evidence lifecycle.",
    shows: [
      "Retention policies",
      "Legal hold",
      "Audit logs",
      "Access controls",
      "Governance workflows",
      "Compliance-ready activity history",
    ],
    accent: "#047857",
    accentSoft: "rgba(4,120,87,0.10)",
    Icon: Landmark,
  },
  {
    title: "AI-Assisted Workflows",
    body: "Where enabled, use AI assistance to guide evidence collection, detect missing context, prepare reviewers, and support workflow decisions without replacing human judgment.",
    shows: [
      "Capture guidance",
      "Submission review assistance",
      "Missing context detection",
      "Reviewer preparation",
      "Suggested next actions",
      "Advisory AI workflow support",
    ],
    accent: "#7C3AED",
    accentSoft: "rgba(124,58,237,0.10)",
    Icon: Sparkles,
    disclaimer:
      "AI assistance is advisory and does not determine truth, authorship, authenticity, identity, or legal admissibility.",
  },
];

function WhatYouCanEvaluate() {
  const expansionCopy = useExpansionCopy();
  return (
    <section className="bg-[var(--proovra-page-bg)] py-16 md:py-20">
      <div className="mx-auto max-w-7xl px-6 md:px-8">
        <SectionBadge>{expansionCopy.text("Platform Areas Available For Demo")}</SectionBadge>
        <SectionHeading>{expansionCopy.text("Choose the workflows that matter to your team.")}</SectionHeading>
        <SectionSubheading>{expansionCopy.text("PROOVRA demos are tailored around the evidence workflows, review needs, governance requirements, and enterprise systems your organization uses.")}</SectionSubheading>

        <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {EVALUATE_CARDS.map((c) => {
            const Icon = c.Icon;
            return (
              <div
                key={c.title}
                className="relative flex flex-col overflow-hidden rounded-[22px] border border-[#E5E7EB] bg-white p-6 shadow-[0_2px_8px_rgba(15,23,42,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_40px_rgba(15,23,42,0.06)]"
              >
                <div className="flex items-center gap-3">
                  <span
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px]"
                    style={{ background: c.accentSoft, color: c.accent }}
                  >
                    <Icon size={20} strokeWidth={2} />
                  </span>
                  <h3 className="text-[17px] font-extrabold tracking-[-0.005em] text-[#07132B]">
                    {expansionCopy.text(c.title)}
                  </h3>
                </div>

                <p className="mt-4 text-[13.5px] leading-[1.6] text-[#475569]">
                  {expansionCopy.text(c.body)}
                </p>

                <div className="mt-5">
                  <div className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-[#64748B]">{expansionCopy.text("What we can show")}</div>
                  <ul className="mt-2.5 space-y-1.5 pl-0">
                    {c.shows.map((s) => (
                      <li
                        key={s}
                        className="flex items-start gap-2 text-[12.5px] leading-[1.55] text-[#0F172A]"
                        style={{ listStyle: "none" }}
                      >
                        <span
                          className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ background: c.accent }}
                        />
                        {expansionCopy.text(s)}
                      </li>
                    ))}
                  </ul>
                </div>

                {c.disclaimer ? (
                  <div className="mt-5 rounded-[10px] border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-[11px] leading-[1.5] text-[#64748B]">
                    {expansionCopy.text(c.disclaimer)}
                  </div>
                ) : null}

                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[3px]"
                  style={{ background: c.accent, opacity: 0.85 }}
                />
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* ─── Section 3 — Demo Scenarios ──────────────────────────────────────── */

type DemoScenario = {
  name: string;
  teams: string[];
  focus: string;
  capabilities: string[];
  accent: string;
  accentSoft: string;
  accentBorder: string;
  accentTint: string;
};

const DEMO_SCENARIOS: DemoScenario[] = [
  {
    name: "Claims Investigation",
    teams: ["Claims", "SIU", "Reviewers", "External contributors"],
    focus: "Evidence intake, verification, review preparation, reporting.",
    capabilities: [
      "Secure intake links",
      "Verification records",
      "Reviewer workflows",
      "Verification packages",
    ],
    accent: "#1D4ED8",
    accentSoft: "rgba(29,64,175,0.10)",
    accentBorder: "rgba(29,64,175,0.22)",
    accentTint: "rgba(29,64,175,0.04)",
  },
  {
    name: "Internal Investigation",
    teams: ["Corporate investigations", "HR", "Compliance"],
    focus: "Evidence collection, review coordination, governance controls.",
    capabilities: [
      "Cases",
      "Reviewer assignments",
      "Audit history",
      "Governance records",
    ],
    accent: "#0F766E",
    accentSoft: "rgba(15,118,110,0.10)",
    accentBorder: "rgba(15,118,110,0.22)",
    accentTint: "rgba(15,118,110,0.04)",
  },
  {
    name: "Legal Matter Review",
    teams: ["Legal operations", "Counsel", "Litigation support"],
    focus: "Matter-based evidence organization and review readiness.",
    capabilities: [
      "Cases",
      "Reports",
      "Verification packages",
      "Custody visibility",
    ],
    accent: "#4338CA",
    accentSoft: "rgba(67,56,202,0.10)",
    accentBorder: "rgba(67,56,202,0.22)",
    accentTint: "rgba(67,56,202,0.04)",
  },
  {
    name: "Public Sector Evidence Intake",
    teams: ["Government agencies", "Investigators", "Public records teams"],
    focus: "Public submissions, review processes, accountability workflows.",
    capabilities: [
      "Intake",
      "Verification",
      "Access history",
      "Governance controls",
    ],
    accent: "#0891B2",
    accentSoft: "rgba(8,145,178,0.10)",
    accentBorder: "rgba(8,145,178,0.22)",
    accentTint: "rgba(8,145,178,0.04)",
  },
  {
    name: "Compliance Review",
    teams: ["Compliance officers", "Governance teams", "Auditors"],
    focus: "Retention, auditability, legal hold, oversight.",
    capabilities: [
      "Retention policies",
      "Audit logs",
      "Legal hold",
      "Governance workflows",
    ],
    accent: "#059669",
    accentSoft: "rgba(5,150,105,0.10)",
    accentBorder: "rgba(5,150,105,0.22)",
    accentTint: "rgba(5,150,105,0.04)",
  },
  {
    name: "Media Verification",
    teams: ["Journalists", "Editors", "Newsroom reviewers"],
    focus: "Media preservation, verification visibility, transparent review.",
    capabilities: [
      "Verification records",
      "Reports",
      "Public verification",
      "Integrity signals",
    ],
    accent: "#C026D3",
    accentSoft: "rgba(192,38,211,0.10)",
    accentBorder: "rgba(192,38,211,0.22)",
    accentTint: "rgba(192,38,211,0.04)",
  },
];

function DemoScenarios() {
  const expansionCopy = useExpansionCopy();
  return (
    <section className="bg-white py-16 md:py-20">
      <div className="mx-auto max-w-7xl px-6 md:px-8">
        <SectionBadge>{expansionCopy.text("Real-World Workflows")}</SectionBadge>
        <SectionHeading>{expansionCopy.text("See PROOVRA through the workflow that matches your organization.")}</SectionHeading>
        <SectionSubheading>{expansionCopy.text("Most organizations do not evaluate software by feature lists alone. They evaluate whether the platform fits real operational workflows, review processes, governance requirements, and evidence-handling responsibilities.")}</SectionSubheading>
        <p className="mx-auto mt-3 max-w-[760px] text-center text-[14px] leading-[1.65] text-[#475569]">{expansionCopy.text("PROOVRA demonstrations are tailored around the scenarios that matter most to your team.")}</p>

        <div className="mt-12 grid gap-5 md:grid-cols-2 lg:gap-6">
          {DEMO_SCENARIOS.map((s, i) => (
            <div
              key={s.name}
              className="relative overflow-hidden rounded-[22px] border bg-white shadow-[0_2px_8px_rgba(15,23,42,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_40px_rgba(15,23,42,0.06)]"
              style={{ borderColor: s.accentBorder }}
            >
              {/* Top accent stripe */}
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-1.5"
                style={{
                  background: `linear-gradient(90deg, ${s.accent} 0%, ${s.accent}AA 100%)`,
                }}
              />
              {/* Soft tinted underlay */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-32"
                style={{
                  background: `linear-gradient(180deg, ${s.accentTint}, transparent)`,
                }}
              />

              <div className="relative p-6 md:p-7">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-[18px] font-extrabold tracking-[-0.005em] text-[#07132B]">
                    {expansionCopy.text(s.name)}
                  </h3>
                  <span
                    className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.16em]"
                    style={{ background: s.accentSoft, color: s.accent }}
                  >{expansionCopy.text("Scenario ")}{String(i + 1).padStart(2, "0")}
                  </span>
                </div>

                <div className="mt-5">
                  <div className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-[#64748B]">{expansionCopy.text("Demo focus")}</div>
                  <p className="mt-1.5 text-[13.5px] leading-[1.6] text-[#0F172A]">
                    {expansionCopy.text(s.focus)}
                  </p>
                </div>

                <div className="mt-5">
                  <div className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-[#64748B]">{expansionCopy.text("Teams involved")}</div>
                  <ul className="mt-2 flex flex-wrap gap-1.5 pl-0">
                    {s.teams.map((t) => (
                      <li key={t} style={{ listStyle: "none" }}>
                        <span
                          className="inline-flex items-center rounded-full border bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#0F172A]"
                          style={{ borderColor: s.accentBorder }}
                        >
                          {expansionCopy.text(t)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-5">
                  <div className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-[#64748B]">{expansionCopy.text("Key capabilities demonstrated")}</div>
                  <ul className="mt-2 flex flex-wrap gap-1.5 pl-0">
                    {s.capabilities.map((c) => (
                      <li key={c} style={{ listStyle: "none" }}>
                        <span
                          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-semibold"
                          style={{
                            background: s.accentSoft,
                            color: s.accent,
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="block h-1 w-1 rounded-full"
                            style={{ background: s.accent }}
                          />
                          {expansionCopy.text(c)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ─── Section 6 — What happens next ───────────────────────────────────── */

const NEXT_STEPS: { Icon: LucideIcon; title: string; body: string; color: string }[] = [
  {
    Icon: FileText,
    title: "Request",
    body: "Submit your use case, organization type, and primary interest.",
    color: "#EA580C",
  },
  {
    Icon: Eye,
    title: "Review",
    body: "Our team reviews your workflow, security needs, and demo priorities.",
    color: "#2563EB",
  },
  {
    Icon: ClipboardCheck,
    title: "Prepare",
    body: "We tailor the walkthrough around your evidence operations, governance, and review needs.",
    color: "#7C3AED",
  },
  {
    Icon: Briefcase,
    title: "Live Demo",
    body: "See the platform in action and discuss next steps, deployment, and pricing.",
    color: "#0F766E",
  },
];

function WhatHappensNext() {
  const expansionCopy = useExpansionCopy();
  return (
    <section className="bg-[var(--proovra-page-bg)] py-16 md:py-20">
      <div className="mx-auto max-w-7xl px-6 md:px-8">
        <SectionBadge>{expansionCopy.text("What Happens Next")}</SectionBadge>
        <SectionHeading>{expansionCopy.text("From request to relevant demo in four steps.")}</SectionHeading>

        <div className="relative mt-12">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-0 right-0 top-8 hidden border-t border-dashed border-[#E2E8F0] lg:block"
          />
          <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
            {NEXT_STEPS.map((s, i) => {
              const Icon = s.Icon;
              return (
                <div
                  key={s.title}
                  className="relative flex flex-col items-center text-center"
                >
                  <span
                    className="flex h-16 w-16 items-center justify-center rounded-2xl text-white shadow-[0_12px_24px_rgba(15,23,42,0.10)] ring-4 ring-[var(--proovra-page-bg)]"
                    style={{ background: s.color }}
                  >
                    <Icon size={26} strokeWidth={2.2} />
                  </span>
                  <div className="mt-5 text-[13.5px] font-extrabold text-[#07132B]">
                    {i + 1}{expansionCopy.text(". ")}{expansionCopy.text(s.title)}
                  </div>
                  <p className="mt-1.5 max-w-[220px] text-[12.5px] leading-[1.55] text-[#475569]">
                    {expansionCopy.text(s.body)}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Section 7 — Bottom CTA ──────────────────────────────────────────── */

function BottomCTA() {
  const expansionCopy = useExpansionCopy();
  return (
    <section className="bg-[var(--proovra-page-bg)] pb-16 md:pb-20">
      <div className="mx-auto max-w-7xl px-6 md:px-8">
        <div
          className="relative overflow-hidden rounded-[24px] p-7 shadow-[0_20px_44px_rgba(15,23,42,0.10)] md:p-9"
          style={{
            background:
              "linear-gradient(135deg,#1F8E8E 0%,#64717A 48%,#D83A3A 100%)",
            border: "1px solid rgba(255,255,255,0.10)",
          }}
        >
          {/* Subtle tone-down layer so the gradient feels calm rather than neon. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(ellipse at 70% 110%, rgba(15,23,42,0.18), transparent 55%)",
              mixBlendMode: "soft-light",
            }}
          />
          <div className="relative grid gap-5 md:grid-cols-[1.1fr_0.9fr] md:items-center">
            <div>
              <h2 className="text-[1.5rem] font-bold tracking-[-0.02em] md:text-[1.85rem]" style={{ color: "#FFFFFF" }}>{expansionCopy.text("Modernize how your organization handles evidence.")}</h2>
              <p className="mt-2.5 max-w-[520px] text-[13.5px] leading-[1.65]" style={{ color: "#E2E8F0" }}>{expansionCopy.text("See how PROOVRA connects intake, verification, review, reporting, governance, and enterprise operations in one secure platform.")}</p>
            </div>
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-end">
              {/* CTA cleanup: removed duplicate "Request demo" button — the
                  whole /request-demo page IS the request-demo flow. The
                  remaining "Talk to sales" button inherits the original
                  primary white-pill treatment. */}
              <Link
                href={SALES_ASSETS.contactSalesUrl}
                className={MARKETING_BTN.purpleSecondary}
              >{expansionCopy.text("Talk to sales")}<ArrowRight size={14} />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Page composition ────────────────────────────────────────────────── */

function RequestDemoPageContent() {
  const searchParams = useSearchParams();
  const isEnterpriseTrack = searchParams.get("track") === "enterprise";

  return (
    <div className="page landing-page bg-[var(--proovra-page-bg)]">
      <MarketingHeader />
      <HeroSection isEnterpriseTrack={isEnterpriseTrack} />
      <RevealSection direction="up"><WhatYouCanEvaluate /></RevealSection>
      <RevealSection direction="right"><DemoScenarios /></RevealSection>
      <RevealSection direction="left"><WhatHappensNext /></RevealSection>
      <RevealSection direction="up"><BottomCTA /></RevealSection>
      <EnterpriseFooter />
    </div>
  );
}

export default function RequestDemoPage() {
  return (<PublicCompletionSurface>(
    <Suspense
      fallback={
        <div className="page landing-page bg-[var(--proovra-page-bg)]">
          <MarketingHeader />
          <div className="mx-auto max-w-7xl px-6 py-20 md:px-8">
            <div className="h-8 w-40 animate-pulse rounded bg-[#E2E8F0]" />
            <div className="mt-4 h-12 w-3/4 animate-pulse rounded bg-[#E2E8F0]" />
          </div>
          <EnterpriseFooter />
        </div>
      }
    >
      <RequestDemoPageContent />
    </Suspense>
  )</PublicCompletionSurface>);
}

