/**
 * 2026-12-02 — the schema audit names the drift that refused production's first
 * saved Review view and first review policy (P2011, Sentry 165133362 /
 * 165134509). Before this, the audit compared no defaults and never looked at a
 * column the model does not map, and rated "NOT NULL in the database, optional in
 * the schema" as LOW ("over-strict but reads work") — so the exact production
 * shape passed with nothing CRITICAL.
 *
 * The catalog below is the production one read on 2026-12-02
 * (services/api/scripts/diagnose-insert-defaults.cjs), reduced to what matters.
 */
import { describe, expect, it } from "vitest";

// @ts-expect-error — plain ESM script without types
import { buildFindings, classifyFinding, parsePrismaSchema, suggestRepair } from "../scripts/full-production-schema-audit.mjs";

const SCHEMA = `
model SavedSearchView {
  id              String  @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  teamId          String  @map("team_id") @db.Uuid
  createdByUserId String  @map("created_by_user_id") @db.Uuid
  name            String  @db.VarChar(120)
  queryJson       Json    @map("query_json")
  createdAt       DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt       DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)
  @@map("saved_search_views")
}

model WorkspaceGovernancePolicy {
  id                       String  @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  teamId                   String  @unique @map("team_id") @db.Uuid
  metadataRedactionDefault Json?   @map("metadata_redaction_default")
  version                  Int     @default(1)
  @@map("workspace_governance_policies")
}
`;

type Col = { name: string; data_type: string; udt_name: string; is_nullable: boolean; column_default: string | null; self_filled: boolean };
const col = (name: string, data_type: string, is_nullable: boolean, column_default: string | null = null): Col => ({
  name,
  data_type,
  udt_name: data_type === "uuid" ? "uuid" : data_type === "jsonb" ? "jsonb" : data_type === "integer" ? "int4" : data_type === "character varying" ? "varchar" : "timestamptz",
  is_nullable,
  column_default,
  self_filled: false,
});

/** The production catalog (2026-12-02), reduced. */
function productionCatalog() {
  return {
    tables: new Set(["saved_search_views", "workspace_governance_policies"]),
    enumsByName: new Map(),
    columnsByTable: new Map<string, Col[]>([
      [
        "saved_search_views",
        [
          col("id", "uuid", false, "gen_random_uuid()"),
          col("teamId", "uuid", false),
          col("createdByUserId", "uuid", false),
          col("name", "character varying", false),
          col("queryJson", "jsonb", false),
          col("createdAt", "timestamp with time zone", false, "CURRENT_TIMESTAMP"),
          col("updatedAt", "timestamp with time zone", false, "CURRENT_TIMESTAMP"),
          col("team_id", "uuid", false),
          col("created_by_user_id", "uuid", false),
          col("query_json", "jsonb", false),
          col("created_at", "timestamp with time zone", false),
          col("updated_at", "timestamp with time zone", false),
        ],
      ],
      [
        "workspace_governance_policies",
        [
          col("id", "uuid", false, "gen_random_uuid()"),
          col("team_id", "uuid", false),
          col("metadata_redaction_default", "jsonb", false),
          col("version", "integer", false, "1"),
        ],
      ],
    ]),
  };
}

const critical = (r: { findings: Array<{ kind: string; risk: string; table: string; column?: string }> }) =>
  r.findings.filter((f) => f.risk === "CRITICAL").map((f) => `${f.kind} ${f.table}.${f.column}`).sort();

describe("schema audit — insert blockers", () => {
  it("the production catalog of 2026-12-02 yields exactly the four insert blockers as CRITICAL", () => {
    const result = buildFindings(parsePrismaSchema(SCHEMA), productionCatalog());
    expect(critical(result)).toEqual([
      "EXTRA_REQUIRED_COLUMN saved_search_views.createdByUserId",
      "EXTRA_REQUIRED_COLUMN saved_search_views.queryJson",
      "EXTRA_REQUIRED_COLUMN saved_search_views.teamId",
      "REQUIRED_DB_OPTIONAL_PRISMA_NO_DEFAULT workspace_governance_policies.metadata_redaction_default",
    ]);
    // A legacy column WITH a default does not block an insert and is not flagged.
    expect(result.findings.some((f: { column?: string }) => f.column === "createdAt")).toBe(false);
  });

  it("the repaired catalog has none", () => {
    const db = productionCatalog();
    db.columnsByTable.set(
      "saved_search_views",
      db.columnsByTable.get("saved_search_views")!.filter((c) => !["teamId", "createdByUserId", "queryJson", "createdAt", "updatedAt"].includes(c.name)),
    );
    db.columnsByTable.get("workspace_governance_policies")!.find((c) => c.name === "metadata_redaction_default")!.is_nullable = true;
    expect(critical(buildFindings(parsePrismaSchema(SCHEMA), db))).toEqual([]);
  });

  it("a dbgenerated id without its database default is CRITICAL; an identity column is not", () => {
    const db = productionCatalog();
    db.columnsByTable.get("workspace_governance_policies")!.find((c) => c.name === "id")!.column_default = null;
    expect(critical(buildFindings(parsePrismaSchema(SCHEMA), db))).toContain("MISSING_DB_DEFAULT workspace_governance_policies.id");
    const id = db.columnsByTable.get("workspace_governance_policies")!.find((c) => c.name === "id")!;
    id.self_filled = true;
    expect(critical(buildFindings(parsePrismaSchema(SCHEMA), db))).not.toContain("MISSING_DB_DEFAULT workspace_governance_policies.id");
  });

  it("NOT NULL with a default while optional in the schema stays LOW (an insert still works)", () => {
    const db = productionCatalog();
    db.columnsByTable.get("workspace_governance_policies")!.find((c) => c.name === "metadata_redaction_default")!.column_default = "'{}'::jsonb";
    const kinds = buildFindings(parsePrismaSchema(SCHEMA), db).findings.filter((f: { column?: string }) => f.column === "metadata_redaction_default");
    expect(kinds.map((f: { kind: string; risk: string }) => `${f.kind}:${f.risk}`)).toEqual(["NULLABLE_DB_NOT_NULL_PRISMA_OPTIONAL:LOW"]);
  });

  it("every new kind is CRITICAL and its suggestion asks the operator, never an automatic fix", () => {
    for (const kind of ["REQUIRED_DB_OPTIONAL_PRISMA_NO_DEFAULT", "EXTRA_REQUIRED_COLUMN", "MISSING_DB_DEFAULT"]) {
      expect(classifyFinding({ kind })).toBe("CRITICAL");
      const text = suggestRepair({ kind, table: "t", column: "c", model: "M", expectedDefault: "x" }) as string;
      expect(text.startsWith("--")).toBe(true);
      expect(text).toMatch(/Operator decision/);
    }
  });
});
