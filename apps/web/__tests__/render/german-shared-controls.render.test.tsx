import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { dict, type Locale } from "@proovra/shared/i18n";
import { LocaleContext } from "../../lib/locale-context";
import { SHARED_UI_COPY, sharedUiCopyFor } from "../../lib/shared-ui-copy";
import { ConfirmActionProvider, useConfirmAction } from "../../components/ui/ConfirmActionModal";
import { AppListbox } from "../../components/app-primitives/AppListbox";
import { AppRowMenu } from "../../components/app-primitives/AppRowMenu";
import { ProovraToast } from "../../components/feedback/ProovraToast";
import { ProovraSupportReference } from "../../components/feedback/ProovraSupportReference";
import { ProovraSystemState, SYSTEM_STATE_PRESETS, SYSTEM_STATE_PRESETS_DE } from "../../components/feedback/ProovraSystemState";
import { Modal } from "../../components/cases-experience/matter-modals/Modal";
import { Modal as LegacyModal, ToastProvider } from "../../components/ui-legacy";
import { LanguageSwitcher } from "../../components/language-switcher";
import { MarketingLanguageSwitcher } from "../../components/marketing/MarketingLanguageSwitcher";

const marketingRoute = vi.hoisted(() => ({ pathname: "/for-lawyers" }));
vi.mock("next/navigation", () => ({ usePathname: () => marketingRoute.pathname }));

vi.mock("../../app/providers", async () => {
  const ctx = await import("../../lib/locale-context");
  return { useLocale: ctx.useLocale, useT: ctx.useT, useOptionalLocale: ctx.useOptionalLocale };
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); marketingRoute.pathname = "/for-lawyers"; });

function LocaleFrame({ locale = "de", children }: { locale?: Locale; children: React.ReactNode }) {
  return <LocaleContext.Provider value={{
    locale, mode: "manual", isRTL: locale === "ar", setLocale: () => undefined, setLocaleMode: () => undefined,
    t: (key) => dict[locale][key] || dict.en[key],
  }}>{children}</LocaleContext.Provider>;
}

function OpenConfirm({ onResult, phrase, confirmLabel, cancelLabel, noticeOnly }: {
  onResult: (value: boolean) => void; phrase?: string; confirmLabel?: string; cancelLabel?: string; noticeOnly?: boolean;
}) {
  const { confirm: request } = useConfirmAction();
  return <button onClick={() => { void request({ title: "record-id: 123", requireConfirmText: phrase, confirmLabel, cancelLabel, noticeOnly }).then(onResult); }}>open</button>;
}

async function openConfirm(props: React.ComponentProps<typeof OpenConfirm> = { onResult: () => undefined }) {
  render(<LocaleFrame><ConfirmActionProvider><OpenConfirm {...props} /></ConfirmActionProvider></LocaleFrame>);
  fireEvent.click(screen.getByText("open"));
  await screen.findByRole("dialog");
}

describe("German shared controls: labels change, decisions and payloads do not", () => {
  it("has the same non-empty shared-copy keys in EN and DE; other locales retain the previous English defaults", () => {
    expect(Object.keys(SHARED_UI_COPY.de).sort()).toEqual(Object.keys(SHARED_UI_COPY.en).sort());
    for (const text of Object.values(SHARED_UI_COPY.de)) expect(text.trim().length).toBeGreaterThan(0);
    expect(sharedUiCopyFor("fr")).toBe(SHARED_UI_COPY.en);
    expect(sharedUiCopyFor(undefined)).toBe(SHARED_UI_COPY.en);
  });

  it("translates confirm/cancel, preserves the exact confirmation phrase and confirms once", async () => {
    const result = vi.fn();
    await openConfirm({ onResult: result, phrase: "DELETE-123" });
    const submit = screen.getByRole("button", { name: "Bestätigen" });
    const input = screen.getByRole("textbox");
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "delete-123" } });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "DELETE-123" } });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("DELETE-123").tagName).toBe("CODE");
    expect(screen.getByRole("button", { name: "Abbrechen" })).toBeTruthy();
    fireEvent.click(submit);
    await waitFor(() => expect(result).toHaveBeenCalledExactlyOnceWith(true));
  });

  it("focuses Cancel and Escape still cancels rather than confirming", async () => {
    const result = vi.fn();
    await openConfirm({ onResult: result });
    const cancel = screen.getByRole("button", { name: "Abbrechen" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.keyDown(cancel, { key: "Escape" });
    await waitFor(() => expect(result).toHaveBeenCalledExactlyOnceWith(false));
  });

  it("does not translate explicit caller labels or opaque titles", async () => {
    await openConfirm({ onResult: () => undefined, confirmLabel: "DELETE EXACTLY", cancelLabel: "KEEP EXACTLY" });
    expect(screen.getByRole("button", { name: "DELETE EXACTLY" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "KEEP EXACTLY" })).toBeTruthy();
    expect(screen.getByRole("dialog").textContent).toContain("record-id: 123");
  });

  it("keeps notice mode non-confirming and exposes a German close name", async () => {
    const result = vi.fn();
    await openConfirm({ onResult: result, noticeOnly: true });
    expect(screen.queryByRole("button", { name: "Abbrechen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(result).toHaveBeenCalledExactlyOnceWith(false));
  });

  it("updates default labels when locale changes without resetting a typed phrase", async () => {
    const content = <ConfirmActionProvider><OpenConfirm onResult={() => undefined} phrase="EXACT-KEY" /></ConfirmActionProvider>;
    const view = render(<LocaleFrame locale="en">{content}</LocaleFrame>);
    fireEvent.click(screen.getByText("open"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "EXACT-KEY" } });
    view.rerender(<LocaleFrame locale="de">{content}</LocaleFrame>);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("EXACT-KEY");
    expect((screen.getByRole("button", { name: "Bestätigen" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("localizes the listbox default and emits the original option value", async () => {
    const change = vi.fn();
    render(<LocaleFrame><AppListbox value={null} options={[{ value: "CODE_123", label: "Option label" }]} onChange={change} ariaLabel="field-id" /></LocaleFrame>);
    const trigger = screen.getByRole("combobox");
    expect(trigger.textContent).toContain("Auswählen …");
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("option", { name: "Option label" }));
    expect(change).toHaveBeenCalledExactlyOnceWith("CODE_123");
  });

  it("preserves an explicitly supplied listbox placeholder", () => {
    render(<LocaleFrame><AppListbox value={null} options={[]} onChange={() => undefined} placeholder="Caller wording" ariaLabel="field-id" /></LocaleFrame>);
    expect(screen.getByRole("combobox").textContent).toContain("Caller wording");
  });

  it("localizes pending menu text without enabling the pending action", async () => {
    const action = vi.fn();
    render(<LocaleFrame><AppRowMenu actions={[{ key: "RAW_ACTION", label: "Custom action", pending: true, onSelect: action }]} label="row-id" dataPrefix="test" icon={<span>…</span>} /></LocaleFrame>);
    fireEvent.click(screen.getByRole("button", { name: "row-id" }));
    const pending = await screen.findByRole("menuitem", { name: "Wird bearbeitet …" });
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(pending);
    expect(action).not.toHaveBeenCalled();
  });

  it("localizes toast dismissal but keeps the supplied message and action", () => {
    const close = vi.fn(), action = vi.fn();
    render(<LocaleFrame><ProovraToast toast={{ id: "toast-id", message: "Caller message 123", severity: "warning", duration: 0, action: { label: "Caller action", onClick: action } }} onClose={close} /></LocaleFrame>);
    expect(screen.getByText("Caller message 123")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Caller action" }));
    expect(action).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Benachrichtigung schließen" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it("preserves the English toast close name without a locale provider", () => {
    render(<ProovraToast toast={{ id: "toast-id", message: "Caller message", severity: "info", duration: 0 }} onClose={() => undefined} />);
    expect(screen.getByRole("button", { name: "Dismiss notification" })).toBeTruthy();
  });

  it("copies the exact support identifier, with German control labels", async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    try {
      render(<LocaleFrame><ProovraSupportReference reference="request-ABC-0123" /></LocaleFrame>);
      expect(screen.getByText("Supportreferenz")).toBeTruthy();
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Supportreferenz kopieren" })));
      expect(write).toHaveBeenCalledExactlyOnceWith("request-ABC-0123");
      expect(screen.getByText("Kopiert")).toBeTruthy();
    } finally {
      if (previous) Object.defineProperty(navigator, "clipboard", previous);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("localizes the common modal close control without changing its callback", async () => {
    const close = vi.fn();
    render(<LocaleFrame><Modal open title="Caller title" onClose={close} testid="shared-modal"><p>Caller body</p></Modal></LocaleFrame>);
    fireEvent.click(await screen.findByRole("button", { name: "Schließen" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it("localizes the legacy modal close name and toast region", () => {
    const close = vi.fn();
    render(<LocaleFrame><ToastProvider><LegacyModal isOpen title="Caller title" onClose={close}><p>Caller body</p></LegacyModal></ToastProvider></LocaleFrame>);
    expect(screen.getByRole("region", { name: "Benachrichtigungen" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dialog schließen" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it("localizes the language menu chrome and preserves the language names", async () => {
    render(<LocaleFrame><LanguageSwitcher /></LocaleFrame>);
    fireEvent.click(screen.getByTitle("Sprachauswahl"));
    const menu = await screen.findByRole("menu", { name: "Menü zur Sprachauswahl" });
    expect(menu.textContent).toContain("Deutsch");
    expect(menu.textContent).toContain("English");
    expect(screen.getAllByRole("menuitem").map(item => item.textContent)).toEqual(["ENEnglish", "DEDeutsch"]);
  });

  it("keeps the marketing menu honest about English-only pages in German", () => {
    marketingRoute.pathname = "/legal/unavailable-current-policy";
    render(<LocaleFrame><MarketingLanguageSwitcher variant="desktop" /></LocaleFrame>);
    fireEvent.click(screen.getByRole("button", { name: "Sprache — Deutsch" }));
    expect(screen.getAllByRole("menuitem")).toHaveLength(2);
    expect(screen.getByText(SHARED_UI_COPY.de.englishOnlyPage)).toBeTruthy();
  });

  it.each(["/pricing","/for-lawyers","/for-insurance","/for-investigations","/for-journalism","/for-compliance","/for-government","/trust","/legal/security","/legal/verification-methodology","/legal/verification-disclaimer","/legal/evidence-handling","/legal/direct-web-capture","/legal/screen-capture","/legal/ai-use-policy","/legal/privacy","/legal/terms","/legal/cookies","/legal/dpa","/legal/subprocessors","/legal/legal-changelog"])("does not label translated %s as English-only", (pathname) => {
    marketingRoute.pathname = pathname;
    render(<LocaleFrame><MarketingLanguageSwitcher variant="desktop" /></LocaleFrame>);
    fireEvent.click(screen.getByRole("button", { name: "Sprache — Deutsch" }));
    expect(screen.queryByText(SHARED_UI_COPY.de.englishOnlyPage)).toBeNull();
    expect(screen.getAllByRole("menuitem")).toHaveLength(2);
  });

  it.each(Object.keys(SYSTEM_STATE_PRESETS) as Array<keyof typeof SYSTEM_STATE_PRESETS>)("renders the %s German preset without changing the state kind", (kind) => {
    render(<LocaleFrame><ProovraSystemState kind={kind} context="authenticated" presentation="contained" /></LocaleFrame>);
    expect(screen.getByRole("heading").textContent).toBe(SYSTEM_STATE_PRESETS_DE[kind].title);
    expect(screen.getByText(SYSTEM_STATE_PRESETS_DE[kind].message)).toBeTruthy();
    expect(document.querySelector("[data-system-state-kind]")?.getAttribute("data-system-state-kind")).toBe(kind);
  });

  it("keeps English presets unchanged without a provider and preserves explicit overrides", () => {
    const view = render(<ProovraSystemState kind="forbidden" context="public" />);
    expect(screen.getByRole("heading").textContent).toBe(SYSTEM_STATE_PRESETS.forbidden.title);
    view.rerender(<LocaleFrame><ProovraSystemState kind="forbidden" context="public" title="Caller title" message="Caller message" statusLabel="" /></LocaleFrame>);
    expect(screen.getByRole("heading").textContent).toBe("Caller title");
    expect(screen.getByText("Caller message")).toBeTruthy();
    expect(screen.queryByText("Zugriff · 403")).toBeNull();
  });

  it("keeps external link protection and adds the German accessible hint", () => {
    render(<LocaleFrame><ProovraSystemState kind="unavailable" context="public" actions={[{ label: "Hilfe", href: "/support", variant: "secondary", external: true }]} /></LocaleFrame>);
    const link = screen.getByRole("link", { name: "Hilfe — öffnet in einem neuen Tab" });
    expect(link.getAttribute("href")).toBe("/support");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});

it("localizes a complete sign-in notice without changing the login link or custom content", () => {
  const toast = {
    id: "session", duration: 0, severity: "warning" as const,
    title: "Your session expired",
    message: "For your security you've been signed out. Sign in again to continue.",
    action: { label: "Sign in", href: "/login" },
  };
  const view = (locale: Locale, message: string) => (
    <LocaleFrame locale={locale}>
      <ProovraToast toast={{ ...toast, message }} onClose={() => {}} />
    </LocaleFrame>
  );
  const { rerender } = render(view("de", toast.message));
  expect(screen.getByText("Sitzung abgelaufen")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Anmelden" }).getAttribute("href")).toBe("/login");
  rerender(view("en", toast.message));
  expect(screen.getByText(toast.message)).toBeTruthy();
  rerender(view("de", "Northwind – Archive 42"));
  expect(screen.getByText("Northwind – Archive 42")).toBeTruthy();
  expect(screen.getByText(toast.title)).toBeTruthy();
});
