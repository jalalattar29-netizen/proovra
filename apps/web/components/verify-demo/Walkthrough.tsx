"use client";
import { useIntakeVerifyCopy as useExpansionCopy } from "../../lib/intake-verify-copy/use-intake-verify-copy";

import { useState } from "react";
import {
  ArrowRight,
  ChevronRight,
  Copy,
  Download,
  Share2,
  Archive as PArchive,
  BadgeCheck as PSealCheck,
  FileText as PFilePdf,
  FileText as PFileText,
  History as PClock,
  Package as PPackage,
} from "lucide-react";
import {
  DEMO_RECORD,
  SectionEyebrow,
  SectionTitle,
  StatusPill,
  TABS,
  type StatusTone,
  type TabId,
} from "./_shared";

function OverviewPanel(_props: { onCopyLink: () => void }) {
  const expansionCopy = useExpansionCopy();
  const summary: { label: string; value: string }[] = [
    { label: "File Name", value: DEMO_RECORD.fileName },
    { label: "File Size", value: DEMO_RECORD.fileSize },
    { label: "Created", value: DEMO_RECORD.createdAt },
    { label: "Verification ID", value: DEMO_RECORD.verificationId },
    { label: "Verified On", value: DEMO_RECORD.verifiedAt },
  ];
  const signals: { label: string; tone: StatusTone; value: string }[] = [
    { label: "Integrity State", tone: "valid", value: "Valid" },
    { label: "Signatures", tone: "valid", value: "Valid" },
    { label: "TSA Timestamp", tone: "verified", value: "Verified" },
    { label: "OpenTimestamp", tone: "published", value: "Published" },
    { label: "Custody", tone: "consistent", value: "Consistent" },
    { label: "Storage Protection", tone: "protected", value: "Protected" },
  ];
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="grid gap-4 lg:grid-cols-3">
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Verification Summary")}</h4>
        <dl className="mt-3 divide-y divide-[#E2E8F0]">
          {summary.map((r) => (
            <div
              key={r.label}
              className="flex items-center justify-between gap-3 py-2.5"
            >
              <dt className="text-[12.5px] text-[#475569]">{r.label}</dt>
              <dd className="text-right text-[12.5px] font-medium text-[#0F172A]">
                {r.value}
              </dd>
            </div>
          ))}
          <div className="flex items-center justify-between py-2.5">
            <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[12.5px] text-[#475569]">{expansionCopy.text("Status")}</dt>
            <dd>
              <StatusPill tone="verified" label={expansionCopy.text("Verified")} />
            </dd>
          </div>
        </dl>
      </div>

      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Key Signals")}</h4>
        <dl className="mt-3 divide-y divide-[#E2E8F0]">
          {expansionCopy.text(signals.map((s) => (
            <div
              key={s.label}
              className="flex items-center justify-between gap-3 py-2.5"
            >
              <dt className="text-[12.5px] text-[#475569]">{s.label}</dt>
              <dd className="flex items-center gap-1.5">
                <StatusPill tone={s.tone} label={s.value} />
                <ChevronRight size={12} className="text-[#94A3B8]" />
              </dd>
            </div>
          )))}
        </dl>
      </div>

      <div
        className="rounded-2xl border border-[#E2E8F0] bg-white p-5"
        aria-label={expansionCopy.text("Quick actions — demo only, not interactive")}
      >
        <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Quick Actions")}</h4>
        <div className="mt-3 grid gap-2.5">
          <div
            role="presentation"
            className="inline-flex h-10 cursor-default items-center justify-center gap-2 rounded-lg bg-[#081A3D] text-[12.5px] font-semibold text-white select-none"
          >
            <Download size={13} />{expansionCopy.text("Download sample report")}</div>
          <div
            role="presentation"
            className="inline-flex h-10 cursor-default items-center justify-center gap-2 rounded-lg border border-[#E2E8F0] bg-white text-[12.5px] font-semibold text-[#0F172A] select-none"
          >
            <Download size={13} />{expansionCopy.text("Download evidence package")}</div>
          <div
            role="presentation"
            className="inline-flex h-10 cursor-default items-center justify-center gap-2 rounded-lg border border-[#E2E8F0] bg-white text-[12.5px] font-semibold text-[#0F172A] select-none"
          >
            <Copy size={13} />{expansionCopy.text("Copy verification link")}</div>
          <div
            role="presentation"
            className="inline-flex h-10 cursor-default items-center justify-center gap-2 rounded-lg border border-[#E2E8F0] bg-white text-[12.5px] font-semibold text-[#0F172A] select-none"
          >
            <Share2 size={13} />{expansionCopy.text("Share with reviewer")}</div>
        </div>
      </div>
    </div>
  );
}

function IntegrityPanel() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Recorded Integrity State")}</h4>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="mt-1 text-[12.5px] text-[#475569]">{expansionCopy.text("Cryptographic fingerprint captured at evidence intake. Compared on each verification request.")}</p>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        {[
          { label: "Algorithm", value: "SHA-256" },
          { label: "Digest", value: DEMO_RECORD.hash, mono: true },
          { label: "File Size", value: DEMO_RECORD.fileSize },
          { label: "Captured At", value: DEMO_RECORD.createdAt },
          { label: "Status", value: "Valid" },
          { label: "Last Check", value: DEMO_RECORD.verifiedAt },
        ].map((r) => (
          <div key={r.label} className="rounded-xl bg-[#F8FAFC] p-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">
              {r.label}
            </div>
            <div
              className={`mt-1 text-[12.5px] text-[#0F172A] ${
                r.mono ? "font-mono break-all" : "font-medium"
              }`}
            >
              {r.label === "Status" ? (
                <StatusPill tone="valid" label={expansionCopy.text("Valid")} />
              ) : (
                r.value
              )}
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}

function SignaturesPanel() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Digital Signature Review")}</h4>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="mt-1 text-[12.5px] text-[#475569]">{expansionCopy.text("Signature materials, signer identity, and trust chain associated with the record.")}</p>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        {[
          { label: "Signer", value: DEMO_RECORD.signer },
          { label: "Algorithm", value: "RSA-PSS / SHA-256" },
          { label: "Signed At", value: DEMO_RECORD.tsaTime },
          { label: "Certificate Authority", value: "Demo CA · Org Trust" },
          { label: "Chain Status", value: "Trusted" },
          { label: "Verification Result", value: "Valid" },
        ].map((r) => (
          <div key={r.label} className="rounded-xl bg-[#F8FAFC] p-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">
              {r.label}
            </div>
            <div className="mt-1 text-[12.5px] font-medium text-[#0F172A]">
              {r.label === "Verification Result" ? (
                <StatusPill tone="valid" label={r.value} />
              ) : (
                r.value
              )}
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}

function TimestampsPanel() {
  const expansionCopy = useExpansionCopy();
  const events = [
    { source: "TSA · trusted-time-1.example", time: "May 17, 2026 09:15:22 UTC", status: "verified" as const },
    { source: "TSA · trusted-time-2.example", time: "May 17, 2026 09:15:24 UTC", status: "verified" as const },
    { source: "Internal sealing record", time: "May 17, 2026 09:15:28 UTC", status: "verified" as const },
  ];
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("TSA Timestamp Evidence")}</h4>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="mt-1 text-[12.5px] text-[#475569]">{expansionCopy.text("Timestamps issued by trusted RFC 3161 time authorities and matched at verification time.")}</p>
      <div className="mt-4 overflow-hidden rounded-xl border border-[#E2E8F0]">
        <table className="w-full border-collapse text-left">
          <thead className="bg-[#F8FAFC]">
            <tr>
              <th className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">{expansionCopy.text("Source")}</th>
              <th className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">{expansionCopy.text("Time")}</th>
              <th className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">{expansionCopy.text("Status")}</th>
            </tr>
          </thead>
          <tbody>
            {expansionCopy.text(events.map((e) => (
              <tr key={e.source} className="border-t border-[#E2E8F0]">
                <td className="px-4 py-2.5 text-[12.5px] text-[#0F172A]">
                  {e.source}
                </td>
                <td className="px-4 py-2.5 text-[12.5px] text-[#475569]">
                  {e.time}
                </td>
                <td className="px-4 py-2.5">
                  <StatusPill tone={e.status} label={expansionCopy.text("Verified")} />
                </td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function OpenTimestampPanel() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("OpenTimestamps Anchoring")}</h4>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="mt-1 text-[12.5px] text-[#475569]">{expansionCopy.text("Public blockchain anchoring snapshot for independent timing context.")}</p>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        {[
          { label: "Status", value: "Published" },
          { label: "Calendars", value: "alice.btc.calendar.opentimestamps.org · finney.calendar.eternitywall.com" },
          { label: "Submitted", value: "May 17, 2026 09:16 UTC" },
          { label: "Confirmed Block Height", value: "841,927" },
          { label: "Network", value: "Bitcoin" },
          { label: "Result", value: "Bitcoin attestation recorded" },
        ].map((r) => (
          <div key={r.label} className="rounded-xl bg-[#F8FAFC] p-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">
              {r.label}
            </div>
            <div className="mt-1 text-[12.5px] font-medium text-[#0F172A]">
              {r.label === "Status" ? (
                <StatusPill tone="published" label={r.value} />
              ) : (
                r.value
              )}
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}

function CustodyPanel() {
  const expansionCopy = useExpansionCopy();
  const events = [
    { event: "Captured", actor: "intake.service", time: "May 17, 09:14 UTC" },
    { event: "Hash Generated", actor: "fingerprint.engine", time: "May 17, 09:15 UTC" },
    { event: "TSA Recorded", actor: "tsa.publisher", time: "May 17, 09:15 UTC" },
    { event: "Signature Applied", actor: "signing.service", time: "May 17, 09:16 UTC" },
    { event: "Sealed", actor: "storage.attestation", time: "May 17, 09:16 UTC" },
    { event: "Report Generated", actor: "reports.service", time: "May 18, 14:36 UTC" },
  ];
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Custody Trail (sample of ")}{DEMO_RECORD.custodyEvents}{expansionCopy.text(" events)")}</h4>
      <div className="mt-4 overflow-hidden rounded-xl border border-[#E2E8F0]">
        <table className="w-full border-collapse text-left">
          <thead className="bg-[#F8FAFC]">
            <tr>
              <th className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">{expansionCopy.text("Event")}</th>
              <th className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">{expansionCopy.text("Actor")}</th>
              <th className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">{expansionCopy.text("Time")}</th>
            </tr>
          </thead>
          <tbody>
            {expansionCopy.text(events.map((e) => (
              <tr key={e.event} className="border-t border-[#E2E8F0]">
                <td className="px-4 py-2.5 text-[12.5px] font-medium text-[#0F172A]">{e.event}</td>
                <td className="px-4 py-2.5 text-[12.5px] text-[#475569]">{e.actor}</td>
                <td className="px-4 py-2.5 text-[12.5px] text-[#475569]">{e.time}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AccessPanel() {
  const expansionCopy = useExpansionCopy();
  // B5B-F-504 — the public page aggregates access: a count and the latest
  // time. It never lists reviewer emails or what each reviewer did.
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rounded-2xl border border-[#E2E8F0] bg-white p-5" data-demo-access-aggregated>
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Access Activity")}</h4>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="mt-1 text-[12.5px] text-[#475569]">{expansionCopy.text("Access activity is recorded separately from forensic custody events and shown here only in aggregate.")}</p>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-[#E2E8F0] px-4 py-3">
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">{expansionCopy.text("Access events")}</dt>
          <dd className="mt-1 text-[13px] font-medium text-[#0F172A]">{DEMO_RECORD.accessEventCount}</dd>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] px-4 py-3">
          <dt data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#64748B]">{expansionCopy.text("Latest access")}</dt>
          <dd className="mt-1 text-[13px] font-medium text-[#0F172A]">{DEMO_RECORD.latestAccessAt}</dd>
        </div>
      </dl>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="mt-3 text-[12px] text-[#64748B]">{expansionCopy.text("Who opened the page is withheld by the record's disclosure policy.")}</p>
    </div>
  );
}

function ResourcesPanel() {
  const expansionCopy = useExpansionCopy();
  const files: { name: string; type: string; size: string; role: string; icon: typeof PFilePdf }[] = [
    { name: "Document_Contract.pdf", type: "PDF", size: "2.4 MB", role: "Original file", icon: PFilePdf },
    { name: "verification-package.zip", type: "ZIP", size: "3.1 MB", role: "Disclosure package", icon: PArchive },
    { name: "signature.p7s", type: "PKCS#7", size: "8 KB", role: "Signature blob", icon: PSealCheck },
    { name: "tsa-response.tsr", type: "TSR", size: "5 KB", role: "TSA response", icon: PClock },
  ];
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Supporting Materials")}</h4>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {expansionCopy.text(files.map((f) => {
          const Icon = f.icon;
          return (
            <div key={f.name} className="flex items-start gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]">
                <Icon size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-semibold text-[#0F172A]">{f.name}</div>
                <div className="text-[11.5px] text-[#475569]">{f.role}{expansionCopy.text(" · ")}{f.type}{expansionCopy.text(" · ")}{f.size}</div>
              </div>
            </div>
          );
        }))}
      </div>
    </div>
  );
}

function ReportsPanel() {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
      <h4 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-[13.5px] font-semibold text-[#0F172A]">{expansionCopy.text("Generated Reports")}</h4>
      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="mt-1 text-[12.5px] text-[#475569]">{expansionCopy.text("Reviewer-facing report outputs for ")}{DEMO_RECORD.fileName}{expansionCopy.text(".")}</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {[
          { title: "Verification Report", body: "Reviewer-ready PDF summarizing integrity state, timestamps, custody, and access.", icon: PFileText, cta: "View PDF" },
          { title: "Verification Package", body: "Disclosure ZIP containing the original file, signature blob, TSA response, and audit trail.", icon: PPackage, cta: "View package" },
        ].map((r) => {
          const Icon = r.icon;
          return (
            <div key={r.title} role="presentation" aria-label={expansionCopy.text("Sample record — not interactive")} className="rounded-xl border border-[#E2E8F0] bg-white p-4 select-none">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
                  <Icon size={16} />
                </span>
                <span className="text-[13px] font-semibold text-[#0F172A]">{r.title}</span>
              </div>
              <p className="mt-2 text-[12px] leading-[1.55] text-[#475569]">{r.body}</p>
              <span className="mt-3 inline-flex cursor-default items-center gap-1 text-[12.5px] font-semibold text-[#2563EB]">
                {r.cta}
                <ArrowRight size={12} />
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Walkthrough({ onCopyLink }: { onCopyLink: () => void }) {
  const expansionCopy = useExpansionCopy();
  const [active, setActive] = useState<TabId>("overview");

  return (
    <section data-intake-verify-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} id="interactive-walkthrough" className="bg-[#F8FAFC] py-16 md:py-20">
      <div className="mx-auto max-w-7xl px-6 md:px-8">
        <SectionEyebrow>{expansionCopy.text("Interactive record walkthrough")}</SectionEyebrow>
        <SectionTitle>{expansionCopy.text("Explore a verification record step by step.")}</SectionTitle>

        <div className="mt-10 grid gap-4 lg:grid-cols-[220px_1fr]">
          <nav className="h-fit rounded-2xl border border-[#E2E8F0] bg-white p-2">
            <ul className="space-y-1">
              {expansionCopy.text(TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = tab.id === active;
                return (
                  <li key={tab.id}>
                    <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                      type="button"
                      onClick={() => setActive(tab.id)}
                      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] transition ${
                        isActive
                          ? "bg-[#EFF6FF] font-semibold text-[#2563EB]"
                          : "text-[#475569] hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <Icon size={14} strokeWidth={isActive ? 2.6 : 2.2} />
                      {expansionCopy.text(tab.label)}
                    </button>
                  </li>
                );
              }))}
            </ul>
          </nav>

          <div>
            <div className="mb-3 flex items-center justify-between">
              <div className="text-[13.5px] font-semibold text-[#0F172A]">
                {TABS.find((t) => t.id === active)?.label}
              </div>
              <div className="text-[11.5px] text-[#64748B]">{expansionCopy.text("Demo record · ")}{DEMO_RECORD.verificationId}
              </div>
            </div>

            {expansionCopy.text(active === "overview" && <OverviewPanel onCopyLink={onCopyLink} />)}
            {expansionCopy.text(active === "integrity" && <IntegrityPanel />)}
            {expansionCopy.text(active === "signatures" && <SignaturesPanel />)}
            {expansionCopy.text(active === "timestamps" && <TimestampsPanel />)}
            {expansionCopy.text(active === "opentimestamp" && <OpenTimestampPanel />)}
            {expansionCopy.text(active === "custody" && <CustodyPanel />)}
            {expansionCopy.text(active === "access" && <AccessPanel />)}
            {expansionCopy.text(active === "resources" && <ResourcesPanel />)}
            {expansionCopy.text(active === "reports" && <ReportsPanel />)}
          </div>
        </div>
      </div>
    </section>
  );
}
