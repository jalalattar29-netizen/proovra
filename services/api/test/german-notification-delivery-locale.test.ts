import {describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import * as ts from 'typescript';
import * as crypto from 'node:crypto';
import {snapshotRecipientPresentation} from '../src/services/notifications/presentation-locale.js';
function fixture(){
 let locale='de',row:Record<string,unknown>={},enabled=true,choice='IMMEDIATE';
 const send=vi.fn(async()=>({ok:true,providerMessageId:'provider-1'})),render=vi.fn((_type:string,ctx:{data:{presentationLocale?:string}})=>({subject:ctx.data.presentationLocale==='de'?'Deutscher Betreff':'English subject',html:'<p>fixture</p>',text:'fixture',plaintextPreview:'fixture'}));
 const user=vi.fn(async()=>({locale})),create=vi.fn(async({data}:{data:Record<string,unknown>})=>{row={retryCount:0,...data};return row;}),update=vi.fn(async({data}:{data:Record<string,unknown>})=>{row={...row,...data};return row;});
 const db={user:{findUnique:user},notificationDelivery:{create,update,updateMany:vi.fn(async()=>({count:1})),findUnique:vi.fn(async()=>row)}};
 const fakeProcess={env:new Proxy({}, {get:(_target,key)=>key==='NOTIFICATIONS_ENABLED'?(enabled?'true':'false'):undefined})};
 const req=(name:string):unknown=>{
  if(name.endsWith('presentation-locale.js'))return{snapshotRecipientPresentation};
  if(name.endsWith('notification-preferences.service.js'))return{resolveEmailDeliveryChoice:async()=>choice};
  if(name==='@proovra/shared')return{NotificationEventType:{},classifyNotificationProviderError:()=> 'transient',notificationRetryDelaySeconds:()=>60,NOTIFICATION_RETRY_MAX_ATTEMPTS:3,maskEmail:(s:string)=>s,maskPhonePreview:(s:string)=>s,sanitizeIntakeMessagePreview:(s:string)=>s};
  if(name==='node:crypto')return crypto;
  if(name==='@prisma/client')return{Prisma:{JsonNull:null}};
  if(name==='@proovra/shared-runtime')return{mintEmailIdempotencyKey:(operation:string,id:string)=>operation+':'+id,readStoredIdempotencyKey:(value:{emailKey?:string})=>value?.emailKey??null,STORED_IDEMPOTENCY_KEY_FIELD:'emailKey'};
  if(name.endsWith('/db.js'))return{prisma:db};
  if(name.endsWith('accessible-workspaces.js'))return{resolveAccessibleWorkspace:async()=>({})};
  if(name.endsWith('webhook-dispatcher.js'))return{emitWebhookEvent:vi.fn()};
  if(name.endsWith('templates.js'))return{renderTransactionalTemplate:render};
  if(name.endsWith('resend-provider.js'))return{sendViaResend:send};
  throw Error('Unexpected dependency '+name);
 };
 const module={exports:{} as {sendEmailNotification:(input:unknown,client:unknown)=>Promise<unknown>;enqueueEmailNotificationTx:(client:unknown,input:unknown)=>Promise<string>;dispatchEnqueuedEmailNotifications:(ids:string[],client:unknown)=>Promise<void>}};
 const code=ts.transpileModule(readFileSync(fileURLToPath(new URL('../src/services/notifications/index.ts',import.meta.url)),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports','module','process',code)(req,module.exports,module,fakeProcess);
 const input={eventType:'WORKSPACE_ROLE_CHANGED',recipientEmail:'recipient@example.test',recipientUserId:'recipient-1',teamId:'workspace-1',template:{kind:'MembershipLifecycle',data:{workspaceName:'Original workspace',roleLabel:'Original role',actionUrl:null}}};
 return{api:module.exports,db,input,user,render,send,create,row:()=>row,setLocale:(value:string)=>{locale=value;},disable:()=>{enabled=false;},block:()=>{choice='OFF';}};
}
describe('notification delivery locale snapshots use the existing delivery authority',()=>{
 it('renders and stores the recipient locale before immediate dispatch',async()=>{const f=fixture();await f.api.sendEmailNotification(f.input,f.db);expect(f.user).toHaveBeenCalledWith({where:{id:'recipient-1'},select:{locale:true}});expect(f.render.mock.calls[0]![1].data.presentationLocale).toBe('de');expect((f.row().templateContextJson as {data:{presentationLocale:string}}).data.presentationLocale).toBe('de');expect(f.send).toHaveBeenCalledTimes(1);expect(f.send.mock.calls[0]).toBeDefined();expect(f.input.template.data).not.toHaveProperty('presentationLocale');});
 it('freezes the same context in the transactional outbox and retries it after a profile change',async()=>{const f=fixture(),id=await f.api.enqueueEmailNotificationTx(f.db,f.input);const context=f.row().templateContextJson,key=f.row().metadata;expect(f.send).not.toHaveBeenCalled();f.setLocale('en');await f.api.dispatchEnqueuedEmailNotifications([id],f.db);expect(f.user).toHaveBeenCalledTimes(1);expect(f.render.mock.calls.at(-1)![1]).toBe(context);expect(f.row().metadata).toEqual(key);expect(f.send).toHaveBeenCalledTimes(1);});
 it('does not read locale or send when the feature is disabled',async()=>{const f=fixture();f.disable();await f.api.sendEmailNotification(f.input,f.db);expect(f.user).not.toHaveBeenCalled();expect(f.send).not.toHaveBeenCalled();});
 it('keeps recipient notification refusal ahead of localization and dispatch',async()=>{const f=fixture();f.block();await f.api.sendEmailNotification({...f.input,eventType:'REVIEW_REQUEST_ASSIGNED'},f.db);expect(f.user).not.toHaveBeenCalled();expect(f.send).not.toHaveBeenCalled();});
});
