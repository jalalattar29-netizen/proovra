/**
 * OA-24 — an account's EFFECTIVE platform authority and where it comes from.
 *
 * Two authorities make a platform administrator: the database role, and the
 * deployment allow-list (PLATFORM_ADMIN_USER_IDS). The page used to read the
 * role alone, so an administrator granted by configuration looked like an
 * ordinary user. The API now states both (`platformAuthority`); an older API
 * that does not is read through the role, which is all it knows.
 */
export type PlatformAuthoritySource = "database" | "environment";

export type PlatformAuthorityView = {
  effective: boolean;
  sources: PlatformAuthoritySource[];
};

export function platformAuthorityOf(detail: {
  platformRole: string | null;
  platformAuthority?: { effective: boolean; sources: PlatformAuthoritySource[] } | null;
}): PlatformAuthorityView {
  if (detail.platformAuthority && Array.isArray(detail.platformAuthority.sources)) {
    return {
      effective: detail.platformAuthority.effective === true,
      sources: detail.platformAuthority.sources,
    };
  }
  return detail.platformRole === "admin"
    ? { effective: true, sources: ["database"] }
    : { effective: false, sources: [] };
}

const SOURCE_LABEL: Record<PlatformAuthoritySource, string> = {
  database: "database role",
  environment: "deployment configuration",
};

/** "Source: database role" / "Source: database role and deployment configuration". */
export function platformAuthoritySourceLabel(sources: PlatformAuthoritySource[]): string {
  const named = sources.map((s) => SOURCE_LABEL[s]).filter(Boolean);
  if (named.length === 0) return "Source not reported";
  return `Source: ${named.join(" and ")}`;
}
