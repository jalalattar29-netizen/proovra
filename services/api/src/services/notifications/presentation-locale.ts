/** Human presentation only. Protocol keys, dates and submitted content are not translated. */
export function normalizeNotificationLocale(value: unknown): 'en' | 'de' {
 return typeof value==='string' && /^de(?:[-_][a-z0-9]+)*$/i.test(value) ? 'de' : 'en';
}
export function notificationCadence(value: string,locale: 'en'|'de'):string {
 if(locale!=='de')return value;
 const labels:Readonly<Record<string,string>>={hourly:'Stündliche',daily:'Tägliche',weekly:'Wöchentliche'};
 return labels[value.toLowerCase()]??value;
}

import type {Prisma} from '@prisma/client';
import type {TemplateContext} from './templates.js';
/** Snapshot only the addressee's saved preference; never use the initiating operator's language. */
export async function snapshotRecipientPresentation(
 client:Pick<Prisma.TransactionClient,'user'>,
 recipientUserId:string|null|undefined,
 template:TemplateContext,
):Promise<TemplateContext>{
 const base=template.data.presentationLocale ? {...template,data:{...template.data}} as TemplateContext : template;
 if(base!==template)delete base.data.presentationLocale;
 if(!recipientUserId)return base;
 const recipient=await client.user.findUnique({where:{id:recipientUserId},select:{locale:true}});
 if(normalizeNotificationLocale(recipient?.locale)!=='de')return base;
 return {...base,data:{...base.data,presentationLocale:'de'}} as TemplateContext;
}
