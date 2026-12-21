import { escapeEmailHtml, renderEmailShell } from '../email.service.js';
export type ReviewerInvitationPresentation = {
  brand: string; support: string; acceptUrl: string; recipientDisplayName: string | null;
  inviterDisplayName: string; workspaceName: string; role: string; expiresAtUtc: string;
  mfaRequired: boolean; ssoEnabled: boolean;
};
export function germanReviewerInvitation(p: ReviewerInvitationPresentation): { subject: string; html: string; text: string } {
  const subject = `Sie wurden zur Prüfung von Materialien in ${p.brand} eingeladen`;
  const greeting = p.recipientDisplayName ? `Hallo ${p.recipientDisplayName},` : 'Guten Tag,';
  const notices = ['Dieser Prüfungslink ist begrenzt und protokolliert. Aktivitäten werden aufgezeichnet.', `${p.brand} erfasst Beobachtungen und Entscheidungen prüfender Personen, bestätigt damit aber nicht die Echtheit des Inhalts.`, 'Ihr Zugriff kann durch Berechtigungen, Ablaufzeit und Arbeitsbereichsrichtlinien eingeschränkt sein.',
    ...(p.mfaRequired ? ['Vor dem Öffnen der Prüfungsplattform werden Sie nach einem einmaligen MFA-Code gefragt.'] : []),
    ...(p.ssoEnabled ? ['Ihre Organisation ist föderiert; die Plattform bietet neben dem Linktoken auch die Anmeldung per SSO an.'] : []),
    `Wenn Sie diese Einladung nicht erwartet haben, können Sie sie ignorieren oder an ${p.support} melden.`];
  const role = ({REVIEWER:'prüfende Person', VIEWER:'lesende Person', COMMENTER:'kommentierende Person', APPROVER:'genehmigende Person', Reviewer:'prüfende Person', Viewer:'lesende Person', Commenter:'kommentierende Person', Approver:'genehmigende Person'} as Readonly<Record<string,string>>)[p.role] ?? p.role;
  const intro = `${p.inviterDisplayName} hat Sie eingeladen, als ${role} in ${p.workspaceName} tätig zu werden.`;
  const text = [greeting, '', `Sie wurden eingeladen, ausgewählte Materialien über ${p.brand} zu prüfen.`, intro, `Ihr Zugriff endet am ${p.expiresAtUtc} (UTC).`, '', `Prüfungsplattform öffnen: ${p.acceptUrl}`, '', ...notices].join('\n');
  const html = renderEmailShell({locale:'de',title:'Einladung zum Prüfungszugriff',preheader:'Öffnen Sie Ihren sicheren Link für den Prüfungszugriff.',bodyHtml:`<p>${escapeEmailHtml(greeting)}</p><p>Sie wurden eingeladen, ausgewählte Materialien über <strong>${escapeEmailHtml(p.brand)}</strong> zu prüfen.</p><p>${escapeEmailHtml(intro)}</p><p>Ihr Zugriff endet am <strong>${escapeEmailHtml(p.expiresAtUtc)}</strong> (UTC).</p>`,ctaText:'Prüfungsplattform öffnen',ctaUrl:p.acceptUrl,noticeTitle:'Zugriffshinweis',noticeText:notices.join(' ')});
  return {subject,html,text};
}
export function germanPortalCode(p: {brand:string;code:string;minutes:number;support:string}): {subject:string;html:string;text:string} {
  const subject = `${p.code} ist Ihr Anmeldecode für die Prüfungsplattform von ${p.brand}`;
  const notice = `Wenn Sie nicht versucht haben, die Prüfungsplattform von ${p.brand} zu öffnen, ignorieren Sie diese E-Mail und benachrichtigen Sie die einladende Person oder ${p.support}.`;
  return {subject,text:`Ihr Anmeldecode für die Prüfungsplattform von ${p.brand} lautet ${p.code}.\n\nEr verfällt in ${p.minutes} Minuten und kann einmal verwendet werden.\n\n${notice}\n`,html:renderEmailShell({locale:'de',title:'Ihr Anmeldecode für die Prüfungsplattform',preheader:`Ihr Anmeldecode verfällt in ${p.minutes} Minuten.`,bodyHtml:`<p>Geben Sie diesen Code ein, um die Prüfungsplattform zu öffnen:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${escapeEmailHtml(p.code)}</p><p>Der Code verfällt in ${p.minutes} Minuten und kann einmal verwendet werden.</p>`,noticeTitle:'Sicherheitshinweis',noticeText:notice})};
}
