import { AsyncLocalStorage } from "node:async_hooks";
import type { FastifyInstance } from "fastify";
import { normalizeReportLanguage, type ReportLanguage } from "@proovra/shared";
const scope = new AsyncLocalStorage<{ locale?: ReportLanguage }>();
export function reportLanguageFromHeader(value: unknown): ReportLanguage {
 if(typeof value !== "string") return "en";
 const choices=value.slice(0,512).split(",").map((part,index)=>{const [tag,...parameters]=part.trim().split(";");const q=parameters.find(p=>p.trim().startsWith("q="));return{tag:tag.trim(),weight:q===undefined?1:Number(q.trim().slice(2)),index};}).filter(c=>Number.isFinite(c.weight)&&c.weight>0&&c.weight<=1&&/^(en|de)(-|$)/i.test(c.tag)).sort((a,b)=>b.weight-a.weight||a.index-b.index);
 return normalizeReportLanguage(choices[0]?.tag);
}
export function currentReportLanguage(): ReportLanguage | undefined {return scope.getStore()?.locale;}
/** Presentation context cannot grant authority. Operator actions inherit the customer report language. */
export function installReportLocaleContext(app: FastifyInstance): void {app.addHook("onRequest",(request,_reply,done)=>{scope.run({locale:/^\/v1\/admin(?:\/|\?|$)/.test(request.url)?undefined:reportLanguageFromHeader(request.headers["accept-language"])},done);});}
