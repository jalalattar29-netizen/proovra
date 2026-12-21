import type { ServerSignOutFailure } from './auth/server-sign-out';
export const GLOBAL_FAILURE_COPY = {
  en: { title: "We couldn't load PROOVRA", message: 'An unexpected error interrupted the app. Your evidence data has not been changed. Try again, or contact support if this keeps happening.', retry: 'Try again', home: 'Go to homepage', support: 'Contact support' },
  de: { title: 'PROOVRA konnte nicht geladen werden', message: 'Ein unerwarteter Fehler hat die App unterbrochen. Ihre Beweismitteldaten wurden nicht verändert. Versuchen Sie es erneut oder wenden Sie sich bei wiederholtem Auftreten an den Support.', retry: 'Erneut versuchen', home: 'Zur Startseite', support: 'Support kontaktieren' },
} as const;
export const SIGN_OUT_FAILURE_DE: Record<ServerSignOutFailure, string> = {
  network: 'PROOVRA war nicht erreichbar, daher wurde diese Sitzung nicht beendet. Sie sind auf diesem Gerät weiterhin angemeldet. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
  busy: 'PROOVRA ist ausgelastet und hat diese Sitzung nicht beendet. Sie sind auf diesem Gerät weiterhin angemeldet. Versuchen Sie es in Kürze erneut.',
  incomplete: 'Der Server konnte das Ende dieser Sitzung nicht bestätigen; sie kann daher noch aktiv sein. Versuchen Sie es erneut, um die Abmeldung abzuschließen.',
  error: 'Diese Sitzung wurde nicht beendet. Sie sind auf diesem Gerät weiterhin angemeldet. Versuchen Sie erneut, sich abzumelden.',
};
