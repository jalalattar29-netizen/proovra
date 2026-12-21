/** Owned canonical-document navigation only; never applied to customer-authored titles. */
const COPY:Readonly<Record<string,string>>={
 'Trust documentation':'Vertrauensdokumentation','Scope: Account':'Geltungsbereich: Konto','Scope: Active workspace':'Geltungsbereich: Aktiver Arbeitsbereich',
 'Privacy Policy':'Datenschutzerklärung','Cookie Policy':'Cookie-Richtlinie','Data Processing Agreement':'Vereinbarung zur Auftragsverarbeitung','Subprocessors':'Unterauftragsverarbeiter','Terms of Service':'Nutzungsbedingungen',
 'How we collect, use, and protect personal data.':'Wie wir personenbezogene Daten erheben, nutzen und schützen.',
 'How cookies and similar technologies are used.':'Wie Cookies und ähnliche Technologien verwendet werden.',
 'Our obligations under GDPR and data protection laws.':'Unsere Pflichten nach der DSGVO und dem Datenschutzrecht.',
 'Third-party service providers we use.':'Von uns eingesetzte externe Dienstleister.',
 'The terms that govern access to and use of the platform.':'Die Bedingungen für Zugriff auf und Nutzung der Plattform.'
};
export const canonicalLegalNavigation=(value:string,locale:string)=>locale==='de'?(COPY[value]??value):value;
