export function storedDigestLocale(metadata: unknown): 'en' | 'de' {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata) &&
    (metadata as { locale?: unknown }).locale === 'de' ? 'de' : 'en';
}
const escapeHtml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** Presentation only; callers retain the transport, claim, recipient, URLs and provider key. */
export function germanMfaDigest(input: {
  locale?: 'en' | 'de';
  teams: ReadonlyArray<{ teamName: string; pendingCount: number }>;
  totalPending: number;
  adminSpaUrl: string;
  snoozeUrl: string | null;
}): { subject: string; text: string; html: string } | null {
  if (input.locale !== 'de') return null;
  const requests = (n: number) => `${n} Anfrage${n === 1 ? '' : 'n'}`;
  const subject = `${input.totalPending} offene MFA-Wiederherstellungsanfrage${input.totalPending === 1 ? '' : 'n'} in ${input.teams.length} Team${input.teams.length === 1 ? '' : 's'}`;
  const notice = 'Die Genehmigung einer Anfrage gewährt KEINE Sitzung. Das Mitglied muss seine MFA anschließend erneut einrichten.';
  const preferences = 'In den Benachrichtigungseinstellungen der Verwaltung können Sie ändern, für welche Arbeitsbereiche Sie diese Zusammenfassungen erhalten.';
  const text = [subject, '', ...input.teams.map(t => `  • ${t.teamName}: ${requests(t.pendingCount)}`), '', `Verwaltung öffnen: ${input.adminSpaUrl}`, '', notice,
    ...(input.snoozeUrl ? [`Diese Zusammenfassungen für 15 Tage pausieren: ${input.snoozeUrl}`] : []), preferences].join('\n');
  const html = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:24px;background:#f8fafc;font-family:system-ui,sans-serif;color:#0f172a;overflow-wrap:anywhere"><div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px"><h1 style="font-size:18px">Offene MFA-Wiederherstellungsanfragen</h1><p>${escapeHtml(subject)}</p><ul>${input.teams.map(t => `<li><strong>${escapeHtml(t.teamName)}</strong>: ${requests(t.pendingCount)}</li>`).join('')}</ul><p><a href="${escapeHtml(input.adminSpaUrl)}">Verwaltung öffnen</a></p><p>${notice}</p><p>${preferences}</p>${input.snoozeUrl ? `<p>Möchten Sie die Prüfung später durchführen? <a href="${escapeHtml(input.snoozeUrl)}">Diese Zusammenfassungen für 15 Tage pausieren</a> – Sicherheitsereignisse und Auditprotokolle bleiben davon unberührt.</p>` : ''}</div></body></html>`;
  return {subject, text, html};
}
