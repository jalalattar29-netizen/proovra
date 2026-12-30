import { classifyRouteClass, isSensitiveRoute, redactSensitiveText } from "../privacy/redact";
import type { AssistantStateKind } from "./assistant-state";

export function helpMode(path: string | null) {
  if (!path || !path.startsWith("/") || /[%\\]|\/\//.test(path)) return "off";
  const family = classifyRouteClass(path);
  if (["auth", "admin", "public-sensitive", "api"].includes(family)) return "off";
  if (!isSensitiveRoute(path)) return "normal";
  return /^\/(?:evidence|case|cases)(?:\/|$)/.test(path) ? "general" : "off";
}

export function generalQuestion(text: string) {
  const clean = text.replace(/(?:https?:\/\/|www\.|\/(?:evidence|cases?|verify|share|intake|portal)\/)\S+/gi, "[link]");
  return { messages: [{ role: "user" as const, content: String(redactSensitiveText(clean)) }] };
}

export const helpDE: Record<AssistantStateKind, [string,string]> = {
  READY: ["",""],
  POLICY_DISABLED: ["Assistent hier nicht verfügbar","Die Einstellungen des Arbeitsbereichs schränken diese Funktion ein."],
  ROLE_NOT_PERMITTED: ["Keine Berechtigung","Ihre Rolle erlaubt die Nutzung des Assistenten nicht."],
  NOT_AVAILABLE_FOR_PLAN: ["Nicht im Tarif enthalten","Dieser Tarif umfasst die angeforderte KI-Funktion nicht."],
  RATE_LIMITED: ["Zu viele Anfragen","Bitte warten Sie kurz und versuchen Sie es erneut."],
  COST_GUARD: ["KI-Limit erreicht","Das verfügbare Kontingent ist ausgeschöpft."],
  TEMPORARILY_UNAVAILABLE: ["Assistent vorübergehend nicht erreichbar","Versuchen Sie es später erneut."],
  PROVIDER_TIMEOUT: ["Zeitüberschreitung","Die Antwort hat zu lange gedauert. Versuchen Sie es erneut."],
  PROVIDER_ERROR: ["Antwort fehlgeschlagen","Versuchen Sie es später erneut."],
  CONFIGURATION_ERROR: ["KI-Antworten deaktiviert","Einige Fragen zur Bedienung können weiterhin beantwortet werden."],
  SAFETY_BLOCKED: ["Keine Antwort verfügbar","Versuchen Sie es mit einer konkreten Frage zur Bedienung von PROOVRA."],
  INVALID_REQUEST: ["Frage konnte nicht gesendet werden","Prüfen Sie Ihre Eingabe."],
  SESSION_EXPIRED: ["Sitzung abgelaufen","Melden Sie sich erneut an."],
  SENSITIVE_ROUTE: ["Assistent auf dieser Seite deaktiviert","Auf dieser Seite werden keine Fragen gesendet."],
  UNKNOWN_ERROR: ["Keine Antwort verfügbar","Versuchen Sie es später erneut."],
};
