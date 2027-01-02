import { describe, it, expect, vi } from "vitest";
import Fastify from "fastify";
import { withdrawalRoutes } from "../src/routes/withdrawals.routes.js";
import { deliverWithdrawal, registerDeclaration } from "../src/services/consumer-withdrawal.js";

const mocks = vi.hoisted(() => ({
  db: { createMany:vi.fn(), findUniqueOrThrow:vi.fn(), update:vi.fn(), updateMany:vi.fn(), findMany:vi.fn() },
  mail:vi.fn(), limit:vi.fn(), admin:vi.fn(),
}));
vi.mock("../src/db.js",()=>({ prisma:{ consumerWithdrawal:mocks.db } }));
vi.mock("../src/services/rate-limit.js",()=>({ enforceRateLimit:mocks.limit }));
vi.mock("../src/middleware/require-platform-admin.js",()=>({ requirePlatformAdmin:mocks.admin }));
vi.mock("../src/middleware/client-ip.js",()=>({ trustedClientIpKey:()=>"test" }));
vi.mock("../src/services/email.service.js",()=>({
  getEmailFromHeader:()=>"noreply@example.org", escapeEmailHtml:(s:string)=>s.replaceAll("<","&lt;"),
  sendCustomEmailViaResend:mocks.mail,
  deterministicEmailKey:(key:string,id:string)=>{expect(key).toMatch(/^[a-z0-9_]{1,48}$/);return key+id;},
}));
const input = { id:"493a850e-e40c-48be-8eba-c419d05ac690", locale:"de" as const, name:"Person", email:"test@example.org", contract:"Storage 500 GB" };
const row = { ...input, receivedAt:new Date(), attempts:1 };
describe("consumer withdrawals",()=>{
  it("blocks forged payment actions and protects both admin operations",async()=>{
    const app = Fastify();
    mocks.admin.mockImplementation(async () => { throw Object.assign(new Error("Forbidden"),{statusCode:403}); });
    await app.register(withdrawalRoutes);
    try {
      expect((await app.inject({method:"POST",url:"/v1/withdrawals",payload:{...input,refund:true}})).statusCode).toBe(400);
      expect((await app.inject({method:"GET",url:"/v1/admin/withdrawals"})).statusCode).toBe(403);
      expect((await app.inject({method:"POST",url:"/v1/admin/withdrawals/review",payload:{id:input.id,caseRef:"C1"}})).statusCode).toBe(403);
      expect(mocks.db.createMany).not.toHaveBeenCalled();
      expect(mocks.db.findMany).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it("acknowledges only durable declarations, without exposing payer information",async()=>{
    const app = Fastify();
    mocks.limit.mockResolvedValue({ allowed:true });
    mocks.db.findUniqueOrThrow.mockResolvedValue(row);
    mocks.db.updateMany.mockResolvedValue({count:0});
    await app.register(withdrawalRoutes);
    try {
      const result = await app.inject({method:"POST",url:"/v1/withdrawals",payload:input});
      expect(result.statusCode).toBe(201);
      expect(result.json()).toEqual({id:input.id,receivedAt:row.receivedAt.toISOString()});
      expect((await app.inject({method:"POST",url:"/v1/withdrawals",payload:{...input,email:"different@example.org"}})).statusCode).toBe(409);
      mocks.limit.mockResolvedValueOnce({allowed:false});
      expect((await app.inject({method:"POST",url:"/v1/withdrawals",payload:input})).statusCode).toBe(429);
    } finally { await app.close(); }
  });
  it("preserves received time across retries and rejects altered requests",async()=>{
    mocks.db.findUniqueOrThrow.mockResolvedValue(row);
    expect(await registerDeclaration(input)).toEqual(row);
    expect(await registerDeclaration({...input,contract:"Other"})).toBeNull();
    expect(mocks.db.createMany).toHaveBeenCalledWith({data:[input],skipDuplicates:true});
  });
  it("leases once and retries only missing receipts under a stable key",async()=>{
    mocks.db.findUniqueOrThrow.mockResolvedValue({...row,notifiedAt:new Date()});
    mocks.db.updateMany.mockResolvedValue({count:1});
    mocks.mail.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ok:true});
    await deliverWithdrawal(input.id);
    await deliverWithdrawal(input.id);
    mocks.db.updateMany.mockResolvedValueOnce({count:0});
    await deliverWithdrawal(input.id);
    expect(mocks.mail).toHaveBeenCalledTimes(2);
    expect(mocks.mail.mock.calls[0]![0]).toEqual(mocks.mail.mock.calls[1]![0]);
    expect(mocks.mail.mock.calls[1]![0].text).toContain(row.receivedAt.toISOString());
    expect(mocks.mail.mock.calls[1]![0].text).toContain(input.contract);
    expect(mocks.db.update).toHaveBeenCalledTimes(1);
  });
});

it("records anonymous cancellation separately, rejects malformed or changed declarations", async()=>{
  const app = Fastify();
  await app.register(withdrawalRoutes);
  const notice = {...input,terminationKind:"ordinary",submittedAt:"2027-01-02T00:00:00.000Z",requestedEnd:"earliest"};
  const submit = (payload:Record<string,unknown>)=>app.inject({method:"POST",url:"/v1/withdrawals",payload});
  mocks.limit.mockResolvedValue({allowed:true});
  mocks.db.updateMany.mockResolvedValue({count:0});
  mocks.db.findUniqueOrThrow.mockResolvedValue({...row,...notice});
  try {
    expect((await submit({...notice,subscriptionId:input.id})).statusCode).toBe(400);
    expect((await submit({...notice,requestedEnd:"2027-02-29"})).statusCode).toBe(400);
    expect((await submit({...notice,terminationKind:"extraordinary"})).statusCode).toBe(400);
    expect((await submit(notice)).json()).toEqual({id:input.id,receivedAt:row.receivedAt.toISOString()});
    expect((await submit(input)).statusCode).toBe(409);
    expect((await submit({...notice,requestedEnd:"2027-03-01"})).statusCode).toBe(409);
    const special = {...notice,id:"afdd5552-a407-4381-a94f-fe630d47d118",terminationKind:"extraordinary",terminationReason:"Service unavailable"};
    mocks.db.findUniqueOrThrow.mockResolvedValue({...row,...special});
    expect((await submit(special)).statusCode).toBe(201);
  } finally { await app.close(); }
});
