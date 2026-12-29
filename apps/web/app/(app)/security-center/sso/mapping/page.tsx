"use client";
import { filterOptionLabel } from "../../../../../lib/filter-option-copy";
import {useClosureCopy} from "../../../../../lib/closure-copy/use-closure-copy";
import { useAssuranceCopy as useExpansionCopy } from "../../../../../lib/assurance-copy/use-assurance-copy";

/**
 * Phase P1.1 — Visual SAML Attribute Mapping Builder.
 *
 * Operator-facing UI to edit the SAML attribute mapping for a single
 * SsoConnection. Drives four backend endpoints (P1.1):
 *
 *   GET  /v1/saml/mapping/schema          — describes mapping fields
 *   GET  /v1/saml/mapping/current         — current persisted mapping
 *   POST /v1/saml/mapping/preview         — diff + warnings + sample
 *   PUT  /v1/saml/mapping                 — persist; step-up if priv
 *
 * Hard rules:
 *   * No save without preview.
 *   * Privilege-affecting saves (group→OWNER/ADMIN, external ID
 *     override, default role downgrade) route through step-up.
 *   * Operator-facing warnings, no raw assertion contents.
 *   * SCIM overlap warning when SCIM is authoritative for this
 *     connection (mapping changes are inert).
 */

import { identifierLabel } from "@proovra/shared";
import { AppListbox } from "../../../../../components/app-primitives/AppListbox";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { useTeamId } from "../../../../../lib/platform-context";
import { PageRouteGate } from "../../../../../components/navigation/PageRouteGate";
import { AccessGate } from "../../../../../components/access/AccessGate";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../../components/identity-security/StepUpModal";
import { PageShell, PageHeader } from "../../../../../components/ui/PageShell";
import { Badge } from "../../../../../components/ui/Badge";
import { Card } from "../../../../../components/ui/Card";
import { Button } from "../../../../../components/ui/Button";
import { EmptyState } from "../../../../../components/ui/EmptyState";
import { OrganizationIdentityScopeNote } from "../../../../../components/identity-security/OrganizationIdentityScopeNote";
import {
  identityProviderLabel,
  samlMappingWarningLabel,
  workspaceRoleLabel,
} from "../../../../../lib/labels/identityOrgLabels";

type SamlMappingFieldDescriptor = {
  key: string;
  label: string;
  description: string;
  kind: "string" | "enum" | "group_role_map";
  required: boolean;
  suggestions: ReadonlyArray<string>;
  enumValues?: ReadonlyArray<string>;
  privilegeAffecting: boolean;
};

type SamlMappingSchema = {
  version: 1;
  fields: ReadonlyArray<SamlMappingFieldDescriptor>;
  notes: ReadonlyArray<string>;
};

type GroupRoleEntry = {
  group: string;
  role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
};

type MappingPayload = {
  email?: string | null;
  name?: string | null;
  externalId?: string | null;
  groupClaim?: string | null;
  defaultRole?: "MEMBER" | "VIEWER" | null;
  groupRoleMap?: ReadonlyArray<GroupRoleEntry> | null;
};

type CurrentSamlMapping = {
  connectionId: string;
  teamId: string;
  provider: string;
  status: string;
  scimManaged: boolean;
  mapping: MappingPayload;
  jitDefaultRole: string | null;
};

type SamlMappingPreview = {
  privilegeAffecting: boolean;
  changes: ReadonlyArray<{
    field: string;
    before: string | null;
    after: string | null;
  }>;
  warnings: ReadonlyArray<{
    code:
      | "GROUP_ROLE_INCLUDES_OWNER_OR_ADMIN"
      | "GROUP_ROLE_OVERLAPS_SCIM"
      | "DEFAULT_ROLE_DOWNGRADED"
      | "EMAIL_MAPPING_REMOVED"
      | "EXTERNAL_ID_OVERRIDE_RISKY";
    message: string;
  }>;
  sampleResolution: {
    email: string | null;
    name: string | null;
    externalId: string | null;
    role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
    matchedGroup: string | null;
  } | null;
};

type SsoProvider = {
  id: string;
  provider: string;
};

export default function SamlMappingPage() {
  return (
    <PageRouteGate routeId="security_center.sso">
      <SamlMappingContent />
    </PageRouteGate>
  );
}

function SamlMappingContent() {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  const stepUp = useStepUpAction({ teamId });
  const [providers, setProviders] = useState<SsoProvider[] | null>(null);
  const [connectionId, setConnectionId] = useState<string | null>(null);
  const [schema, setSchema] = useState<SamlMappingSchema | null>(null);
  const [current, setCurrent] = useState<CurrentSamlMapping | null>(null);
  const [mapping, setMapping] = useState<MappingPayload>({});
  const [preview, setPreview] = useState<SamlMappingPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  // PRO-A2U-06 (closure) — the preview answer that may land: the newest request
  // for the CURRENT mapping. An edit, a connection change or a newer preview
  // bumps it, so an older answer resolving later is ignored.
  const previewSeq = useRef(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [sampleAttrs, setSampleAttrs] = useState<Record<string, string>>({});
  const [sampleRaw, setSampleRaw] = useState("");

  // Load schema once.
  useEffect(() => {
    apiFetch("/v1/saml/mapping/schema", { method: "GET" })
      .then((r: { schema: SamlMappingSchema }) => setSchema(r.schema))
      .catch((err: { message?: string }) =>
        setError(toSafeUserError(err, { message: "Could not load mapping schema." }).message),
      );
  }, []);

  // Load the Organization's providers (any of its workspaces addresses them) — filtered to SAML-capable (GENERIC_SAML).
  useEffect(() => {
    if (!teamId) return;
    apiFetch(
      `/v1/admin/identity/providers?teamId=${encodeURIComponent(teamId)}`,
      { method: "GET" },
    )
      .then((r: { providers: Array<{ id: string; provider: string }> }) => {
        const samlOnly = (r.providers ?? []).filter(
          (p) => p.provider === "GENERIC_SAML",
        );
        setProviders(samlOnly);
        if (samlOnly.length > 0 && !connectionId)
          setConnectionId(samlOnly[0].id);
      })
      .catch(() => setProviders([]));
  }, [teamId, connectionId]);

  // Load current mapping when connection changes.
  const loadCurrent = useCallback(() => {
    if (!teamId || !connectionId) return;
    apiFetch(
      `/v1/saml/mapping/current?teamId=${encodeURIComponent(
        teamId,
      )}&connectionId=${encodeURIComponent(connectionId)}`,
      { method: "GET" },
    )
      .then((r: { current: CurrentSamlMapping }) => {
        setCurrent(r.current);
        setMapping({
          email: r.current.mapping.email ?? null,
          name: r.current.mapping.name ?? null,
          externalId: r.current.mapping.externalId ?? null,
          groupClaim: r.current.mapping.groupClaim ?? null,
          defaultRole: r.current.mapping.defaultRole ?? "MEMBER",
          groupRoleMap: r.current.mapping.groupRoleMap ?? [],
        });
        setPreview(null);
        setError(null);
        setSuccess(null);
      })
      .catch((err: { message?: string }) =>
        setError(toSafeUserError(err, { message: "Could not load current mapping." }).message),
      );
  }, [teamId, connectionId]);

  useEffect(() => {
    loadCurrent();
  }, [loadCurrent]);

  // Parse a sample assertion JSON paste into a flat map.
  useEffect(() => {
    if (!sampleRaw.trim()) {
      setSampleAttrs({});
      return;
    }
    try {
      const parsed = JSON.parse(sampleRaw);
      if (parsed && typeof parsed === "object") {
        const flat: Record<string, string> = {};
        for (const [k, v] of Object.entries(
          parsed as Record<string, unknown>,
        )) {
          if (typeof v === "string") flat[k] = v;
          else if (typeof v === "number" || typeof v === "boolean")
            flat[k] = String(v);
        }
        setSampleAttrs(flat);
      }
    } catch {
      // Soft-fail — operator sees no resolution; explicit error not
      // helpful here since they may still be typing.
    }
  }, [sampleRaw]);

  const runPreview = useCallback(async () => {
    if (!teamId || !connectionId) return;
    const seq = ++previewSeq.current;
    setPreviewing(true);
    setError(null);
    setSuccess(null);
    try {
      const r = (await apiFetch("/v1/saml/mapping/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId,
          connectionId,
          mapping,
          sampleAttributes: sampleAttrs,
        }),
      })) as { preview: SamlMappingPreview };
      if (seq !== previewSeq.current) return;
      setPreview(r.preview);
    } catch (err) {
      if (seq !== previewSeq.current) return;
      setError(
        toSafeUserError(err, { message: "Preview failed." }).message,
      );
    } finally {
      if (seq === previewSeq.current) setPreviewing(false);
    }
  }, [teamId, connectionId, mapping, sampleAttrs]);

  const save = useCallback(async () => {
    if (!teamId || !connectionId) return;
    if (!preview) {
      setError("Run preview before saving.");
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await stepUp.runStepUpAction(async (headers) => {
        return await apiFetch("/v1/saml/mapping", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            ...(headers ?? {}),
          },
          body: JSON.stringify({
            teamId,
            connectionId,
            mapping,
            acknowledgePrivilegeImpact: preview.privilegeAffecting,
          }),
        });
      });
      setSuccess(
        "Mapping saved. Applies to future logins only — existing sessions keep their current role.",
      );
      setPreview(null);
      loadCurrent();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "STEP_UP_CANCEL") {
        setError("Step-up cancelled — mapping was not saved.");
      } else {
        setError(toSafeUserError(err, { message: "Save failed." }).message);
      }
    } finally {
      setSaving(false);
    }
  }, [teamId, connectionId, mapping, preview, stepUp, loadCurrent]);

  // PRO-A2U-06 — the preview describes ONE mapping: any edit invalidates it,
  // so Save is not offered until the edited mapping is previewed again.
  useEffect(() => {
    previewSeq.current += 1;
    setPreview(null);
    setPreviewing(false);
  }, [mapping, connectionId, teamId]);

  const updateField = (key: keyof MappingPayload, value: unknown) =>
    setMapping((prev) => ({ ...prev, [key]: value }));

  const groupRoleMap = useMemo(
    () => mapping.groupRoleMap ?? [],
    [mapping.groupRoleMap],
  );

  const connectionSelect = (
    <div>
      <span id="sso-mapping-connection-label" className="app-field-help" style={{ marginRight: 8 }}>{expansionCopy.text("Connection")}</span>
      <AppListbox
        ariaLabelledby="sso-mapping-connection-label"
        value={connectionId ?? ""}
        placeholder={expansionCopy.text(providers === null ? "Loading…" : "No SAML connections")}
        options={(providers ?? []).map((p) => ({
          value: p.id,
          label: identityProviderLabel(p.provider),
        }))}
        onChange={(next) => setConnectionId(next || null)}
        style={{ maxWidth: 360 }}
      />
    </div>
  );

  if (!teamId) {
    return (
      <PageShell
        header={
          expansionCopy.text(<PageHeader
            eyebrow={expansionCopy.text("Security Center · SSO")}
            title={expansionCopy.text("SAML Attribute Mapping")}
            subtitle={closureCopy.text("Visual builder for SAML attribute → operator-field mappings.")}
          />)
        }
      >
        <AccessGate
          kind="WORKSPACE_REQUIRED"
          surface="SAML Mapping"
          headline="Switch to a workspace to configure SAML attribute mapping"
          reason="SAML attribute mappings belong to your organization's SAML connections. Open any workspace of an organization with a SAML connection."
          actions={[
            { label: closureCopy.text("Open workspaces"), href: "/workspaces", variant: "primary" },
          ]}
          testid="saml-mapping-access-gate-no-workspace"
        />
      </PageShell>
    );
  }

  return (
    <PageShell
      header={
        expansionCopy.text(<PageHeader
          eyebrow={expansionCopy.text("Security Center · SSO")}
          title={expansionCopy.text("SAML Attribute Mapping")}
          subtitle={closureCopy.text("Visual builder for SAML attribute → operator-field mappings. Preview shows the diff vs. the current mapping and surfaces privilege-impact warnings. Saves that grant OWNER/ADMIN via group claims or change the external subject attribute require step-up.")}
          secondaryActions={connectionSelect}
        />)
      }
    >
      <OrganizationIdentityScopeNote subject="SAML attribute mappings" />
      {expansionCopy.text(error ? (
        <Card variant="status" tone="risk">
          {expansionCopy.text(error)}
        </Card>
      ) : null)}
      {expansionCopy.text(success ? (
        <Card variant="status" tone="verified">
          {success}
        </Card>
      ) : null)}

      {expansionCopy.text(current?.scimManaged ? (
        <Card variant="status" tone="pending">
          <strong>{expansionCopy.text("SCIM is authoritative")}</strong>{expansionCopy.text(" for this connection. SAML group claims are ignored at assertion time — group role mappings below are inert until SCIM is disabled.")}</Card>
      ) : null)}

      {!schema || !current ? (
        connectionId ? (
          <p className="app-field-help" style={{ marginTop: 16 }}>{expansionCopy.text("Loading mapping…")}</p>
        ) : (
          <EmptyState
            framed
            title={expansionCopy.text("No SSO connection selected")}
            purpose="Select a SAML connection from the picker above to view and edit its attribute mapping. If none are listed, configure a SAML connection first."
          />
        )
      ) : (
        <>
          <Card variant="admin">
            <h3 className="app-subhead" style={{ marginTop: 0 }}>{expansionCopy.text("Attribute fields")}</h3>
            <div style={{ display: "grid", gap: 16 }}>
              {expansionCopy.text(schema.fields
                .filter((f) => f.kind !== "group_role_map")
                .map((f) => (
                  <FieldEditor
                    key={f.key}
                    descriptor={f}
                    value={
                      (mapping as Record<string, unknown>)[f.key] as
                        | string
                        | null
                        | undefined
                    }
                    onChange={(v) =>
                      updateField(f.key as keyof MappingPayload, v)
                    }
                  />
                )))}
            </div>
          </Card>

          <Card variant="admin">
            <h3 className="app-subhead" style={{ marginTop: 0 }}>{expansionCopy.text("Group → Role mapping")}</h3>
            <p className="app-field-help" style={{ marginTop: 0 }}>{expansionCopy.text("Per-group role override. The first matching group wins; if no group claim matches, the default role is used. Adding OWNER/ADMIN mappings requires step-up at save time.")}</p>
            <GroupRoleMapEditor
              entries={groupRoleMap}
              onChange={(next) => updateField("groupRoleMap", next)}
            />
          </Card>

          <Card variant="admin">
            <h3 className="app-subhead" style={{ marginTop: 0 }}>{expansionCopy.text("Sample assertion (optional)")}</h3>
            <p className="app-field-help" style={{ marginTop: 0 }}>{expansionCopy.text("Paste a JSON object of attribute → value pairs from a real IdP assertion. The preview will resolve email / role using the current mapping. Sample is never persisted.")}</p>
            <textarea
              className="app-input" style={{ fontFamily:
                  "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                fontSize: 12,
                minHeight: 80,
                resize: "vertical" }}
              value={sampleRaw}
              onChange={(e) => setSampleRaw(e.target.value)}
              placeholder={expansionCopy.text("{\"email\": \"ops@acme.com\", \"groups\": \"platform-admins\"}")}
            />
          </Card>

          <Card
            variant="summary"
            style={{
              display: "flex",
              gap: 8,
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={runPreview}
              loading={previewing}
              disabled={previewing}
            >
              {expansionCopy.text(previewing ? "Previewing…" : "Preview changes")}
            </Button>
            <Button
              variant="enterprise"
              size="sm"
              onClick={save}
              loading={saving}
              disabled={!preview || saving}
            >
              {expansionCopy.text(saving
                ? "Saving…"
                : preview?.privilegeAffecting
                  ? "Save (requires step-up)"
                  : "Save mapping")}
            </Button>
            <span className="app-field-help" style={{ marginLeft: "auto" }}>
              {expansionCopy.text(preview
                ? preview.privilegeAffecting
                  ? "⚠ Privilege-affecting change detected"
                  : "Preview ready"
                : "Preview required before save")}
            </span>
          </Card>

          {expansionCopy.text(preview ? <PreviewPanel preview={preview} /> : null)}
        </>
      )}

      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

// ============================================================================
// Sub-components
// ============================================================================

function FieldEditor({
  descriptor,
  value,
  onChange,
}: {
  descriptor: SamlMappingFieldDescriptor;
  value: string | null | undefined;
  onChange: (v: string | null) => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginBottom: 4,
        }}
      >
        <span id={`sso-mapping-${descriptor.key}-label`} style={{ fontWeight: 600, fontSize: 13 }}>
          {descriptor.label}
        </span>
        {expansionCopy.text(descriptor.privilegeAffecting ? (
          <Badge tone="pending">{expansionCopy.text("PRIV")}</Badge>
        ) : null)}
      </div>
      <p className="app-field-help" style={{ marginTop: 0, marginBottom: 6 }}>
        {descriptor.description}
      </p>
      {expansionCopy.text(descriptor.kind === "enum" && descriptor.enumValues ? (
        <AppListbox
          ariaLabelledby={`sso-mapping-${descriptor.key}-label`}
          value={value ?? ""}
          options={[
            { value: "", label: filterOptionLabel("— default —", expansionCopy.locale) },
            ...descriptor.enumValues.map((v) => ({ value: v, label: identifierLabel(v) })),
          ]}
          onChange={(next) => onChange(next || null)}
        />
      ) : (
        <input
          className="app-input"
          aria-labelledby={`sso-mapping-${descriptor.key}-label`}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || null)}
          placeholder={expansionCopy.text(descriptor.suggestions[0] ?? "")}
          list={`suggestions-${descriptor.key}`}
        />
      ))}
      {expansionCopy.text(descriptor.suggestions.length > 0 && descriptor.kind !== "enum" ? (
        <datalist id={`suggestions-${descriptor.key}`}>
          {expansionCopy.text(descriptor.suggestions.map((s) => (
            <option key={s} value={s} />
          )))}
        </datalist>
      ) : null)}
    </div>
  );
}

function GroupRoleMapEditor({
  entries,
  onChange,
}: {
  entries: ReadonlyArray<GroupRoleEntry>;
  onChange: (next: GroupRoleEntry[]) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const update = (idx: number, patch: Partial<GroupRoleEntry>) => {
    const next = entries.map((e, i) => (i === idx ? { ...e, ...patch } : e));
    onChange(next);
  };
  const remove = (idx: number) =>
    onChange(entries.filter((_, i) => i !== idx));
  const add = () =>
    onChange([...entries, { group: "", role: "MEMBER" as const }]);

  return (
    <div data-assurance-ui={expansionCopy.locale === "de" ? "de" : undefined}>
      {entries.length === 0 ? (
        <EmptyState
          compact
          title={expansionCopy.text("No group → role mappings configured")}
          purpose="Add a mapping to grant a role based on an IdP group claim. Without a mapping, the default role applies to every user."
        />
      ) : (
        <table className="app-table">
          <thead>
            <tr>
              <th >{expansionCopy.text("Group claim value")}</th>
              <th >{expansionCopy.text("Role")}</th>
              <th >{expansionCopy.text("Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {expansionCopy.text(entries.map((e, i) => (
              <tr key={i}>
                <td >
                  <input
                    className="app-input"
                    aria-label={expansionCopy.text(`Group claim value, row ${i + 1}`)}
                    value={e.group}
                    onChange={(ev) => update(i, { group: ev.target.value })}
                  />
                </td>
                <td >
                  <AppListbox
                    ariaLabel={expansionCopy.text(`Role for group claim, row ${i + 1}`)}
                    value={e.role}
                    options={[
                      { value: "OWNER", label: filterOptionLabel("Owner", expansionCopy.locale) },
                      { value: "ADMIN", label: expansionCopy.locale === "de" ? "Administrator" : "Admin" },
                      { value: "MEMBER", label: filterOptionLabel("Member", expansionCopy.locale) },
                      { value: "VIEWER", label: filterOptionLabel("Viewer", expansionCopy.locale) },
                    ]}
                    onChange={(next) => update(i, {
                                            role: next as GroupRoleEntry["role"],
                                          })}
                  />
                </td>
                <td >
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => remove(i)}
                  >{expansionCopy.text("Remove")}</Button>
                </td>
              </tr>
            )))}
          </tbody>
        </table>
      )}
      <Button
        variant="ghost"
        size="sm"
        style={{ marginTop: 8 }}
        onClick={add}
      >{expansionCopy.text("Add mapping")}</Button>
    </div>
  );
}

function PreviewPanel({ preview }: { preview: SamlMappingPreview }) {
  const expansionCopy = useExpansionCopy();
  return (
    <Card variant="summary">
      <h3 className="app-subhead" style={{ marginTop: 0 }}>{expansionCopy.text("Preview")}</h3>
      {expansionCopy.text(preview.warnings.length > 0 ? (
        <ul style={{ margin: "0 0 12px", padding: "0 0 0 18px" }}>
          {expansionCopy.text(preview.warnings.map((w) => (
            <li key={w.code} style={{ marginBottom: 6 }}>
              <Badge
                tone={
                  w.code === "GROUP_ROLE_INCLUDES_OWNER_OR_ADMIN" ||
                  w.code === "EXTERNAL_ID_OVERRIDE_RISKY"
                    ? "risk"
                    : "pending"
                }
              >
                {expansionCopy.text(samlMappingWarningLabel(w.code))}
              </Badge>{expansionCopy.text(" ")}
              <span style={{ fontSize: 13 }}>{w.message}</span>{expansionCopy.text(" ")}
              <code
                data-identifier
                style={{ fontSize: 11, color: "var(--ink-muted)" }}
              >
                {w.code}
              </code>
            </li>
          )))}
        </ul>
      ) : (
        <p className="app-field-help" style={{ marginTop: 0 }}>{expansionCopy.text("No warnings. Mapping change is operationally safe.")}</p>
      ))}

      <h4 className="app-subhead" style={{ marginTop: 16 }}>{expansionCopy.text("Diff")}</h4>
      {expansionCopy.text(preview.changes.length === 0 ? (
        <p className="app-field-help">{expansionCopy.text("No changes vs. current mapping.")}</p>
      ) : (
        <table className="app-table">
          <thead>
            <tr>
              <th >{expansionCopy.text("Field")}</th>
              <th >{expansionCopy.text("Before")}</th>
              <th >{expansionCopy.text("After")}</th>
            </tr>
          </thead>
          <tbody>
            {expansionCopy.text(preview.changes.map((c) => (
              <tr key={c.field}>
                <td >
                  <code style={{ fontFamily: "monospace", fontSize: 12 }}>
                    {c.field}
                  </code>
                </td>
                <td >
                  <span style={{ fontSize: 12 }}>{expansionCopy.text(c.before ?? "—")}</span>
                </td>
                <td >
                  <span style={{ fontSize: 12, color: "var(--ink-primary)" }}>
                    {expansionCopy.text(c.after ?? "—")}
                  </span>
                </td>
              </tr>
            )))}
          </tbody>
        </table>
      ))}

      {preview.sampleResolution ? (
        <>
          <h4 className="app-subhead" style={{ marginTop: 16 }}>{expansionCopy.text("Sample resolution")}</h4>
          <table className="app-table">
            <tbody>
              <tr>
                <td >{expansionCopy.text("email")}</td>
                <td >
                  {preview.sampleResolution.email ?? "—"}
                </td>
              </tr>
              <tr>
                <td >{expansionCopy.text("name")}</td>
                <td >
                  {preview.sampleResolution.name ?? "—"}
                </td>
              </tr>
              <tr>
                <td >{expansionCopy.text("externalId")}</td>
                <td >
                  {expansionCopy.text(preview.sampleResolution.externalId ?? "—")}
                </td>
              </tr>
              <tr>
                <td >{expansionCopy.text("resolved role")}</td>
                <td >
                  <strong>
                    {expansionCopy.text(workspaceRoleLabel(preview.sampleResolution.role))}
                  </strong>
                  {expansionCopy.text(preview.sampleResolution.matchedGroup ? (
                    <span className="app-field-help" style={{ marginLeft: 8 }}>{expansionCopy.text("(via group ")}{preview.sampleResolution.matchedGroup}{expansionCopy.text(")")}</span>
                  ) : (
                    <span className="app-field-help" style={{ marginLeft: 8 }}>{expansionCopy.text("(default fallback)")}</span>
                  ))}
                </td>
              </tr>
            </tbody>
          </table>
        </>
      ) : null}
    </Card>
  );
}
