/**
 * B8-F-001 — Sign-out reports success only when the server ended the session.
 *
 * The real (app) layout and the REAL apiFetch run; only `fetch` is mocked, so
 * the overload gate's nested 503 SERVER_BUSY, the handler's 503
 * `logout_incomplete` and a network failure reach the layout exactly as they
 * would in production.
 */
import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  pathname: "/home",
  push: vi.fn(),
  setToken: vi.fn(),
  updateUser: vi.fn(),
  clearCaches: vi.fn(async () => {}),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => spies.pathname,
  useRouter: () => ({ push: spies.push, replace: vi.fn() }),
}));
vi.mock("../../app/providers", () => ({
  useAuth: () => ({ authReady: true, hasSession: true, setToken: spies.setToken, updateUser: spies.updateUser }),
}));
vi.mock("../../components/app-shell-v2/AppShellV2", () => ({
  AppShellV2: ({ children, onLogout }: { children: React.ReactNode; onLogout: () => void }) => (
    <div data-testid="shell">
      <button type="button" onClick={() => void onLogout()}>
        Sign out
      </button>
      {children}
    </div>
  ),
}));
vi.mock("../../components/ai/ProovraChatWidget", () => ({ ProovraChatWidget: () => null }));
vi.mock("../../components/legal/LegalAcceptanceStep", () => ({ LegalAcceptanceStep: () => null }));
vi.mock("../../lib/platform-context", () => ({
  PlatformContextProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  usePlatformContext: () => ({ state: { name: "READY" } }),
}));
vi.mock("../../lib/pwa/serviceWorkerClient", () => ({ clearServiceWorkerCaches: spies.clearCaches }));

import {LocaleContext} from '../../lib/locale-context';
import {dict} from '@proovra/shared/i18n';
import AppLayout from "../../app/(app)/layout";

type Reply = { status: number; body: unknown } | "network";
let replies: Reply[] = [];

beforeEach(() => {
  replies = [];
  spies.push.mockClear();
  spies.setToken.mockClear();
  spies.updateUser.mockClear();
  spies.clearCaches.mockClear();
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    if (String(url).includes("/v1/auth/logout")) {
      const next = replies.shift() ?? { status: 200, body: { ok: true } };
      if (next === "network") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(next.body), {
        status: next.status,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
});

afterEach(() => cleanup());

async function signOut() {
  render(
    <LocaleContext.Provider value={{locale:"de",mode:"manual",setLocale:vi.fn(),setLocaleMode:vi.fn(),t:(key:keyof typeof dict.en)=>dict.de[key],isRTL:false}}><AppLayout>
      <p>home</p>
    </AppLayout></LocaleContext.Provider>,
  );
  await act(async () => {
    screen.getByRole("button", { name: "Sign out" }).click();
  });
}

describe('German sign-out preserves server refusal and owner English',()=>{
 it.each([{reply:'network' as const,text:'PROOVRA war nicht erreichbar'},{reply:{status:503,body:{error:{code:'SERVER_BUSY'}}},text:'PROOVRA ist ausgelastet'},{reply:{status:503,body:{code:'logout_incomplete'}},text:'Der Server konnte das Ende'},{reply:{status:500,body:{}},text:'Diese Sitzung wurde nicht beendet'}])('refusal is honest and retry still works: $text',async row=>{spies.pathname='/home';replies=[row.reply];await signOut();expect(await screen.findByText('Abmeldung nicht abgeschlossen')).toBeTruthy();expect(screen.getByText(new RegExp(row.text))).toBeTruthy();expect(spies.setToken).not.toHaveBeenCalled();expect(spies.push).not.toHaveBeenCalled();replies=[{status:200,body:{ok:true}}];await act(async()=>screen.getByRole('button',{name:'Abmeldung erneut versuchen'}).click());await waitFor(()=>expect(spies.push).toHaveBeenCalledWith('/login'));expect(spies.setToken).toHaveBeenCalledWith(null);});
 it('keeps the owner admin boundary in English under a German account preference',async()=>{spies.pathname='/admin';replies=['network'];await signOut();expect(await screen.findByText('Sign-out did not complete')).toBeTruthy();expect(screen.queryByText('Abmeldung nicht abgeschlossen')).toBeNull();expect(screen.getByRole('button',{name:'Retry sign-out'})).toBeTruthy();});
});
