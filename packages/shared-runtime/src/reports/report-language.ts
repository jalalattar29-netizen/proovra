import type { PrismaClient } from "@prisma/client";
import { normalizeReportLanguage, type ReportLanguage } from "@proovra/shared";
export type { ReportLanguage } from "@proovra/shared";
/** Resolve only while creating a fresh durable request. Replays and claims use the saved value. */
export async function resolveNewReportLanguage(client: Pick<PrismaClient, "report" | "user">, input: { artifactType: string; reportLocale?: ReportLanguage; forceRegenerate: boolean; evidenceId: string; ownerUserId: string | null }): Promise<ReportLanguage | null> {
 if(input.artifactType !== "REPORT") return null;
 if(input.reportLocale !== undefined) return normalizeReportLanguage(input.reportLocale);
 if(input.forceRegenerate && client.report?.findFirst) { const prior = await client.report.findFirst({where:{evidenceId:input.evidenceId},orderBy:{version:"desc"},select:{languageSnapshot:true}}); if(prior) return normalizeReportLanguage(prior.languageSnapshot); }
 if(input.ownerUserId && client.user?.findUnique) { const owner=await client.user.findUnique({where:{id:input.ownerUserId},select:{locale:true}});return normalizeReportLanguage(owner?.locale); }
 return "en";
}
