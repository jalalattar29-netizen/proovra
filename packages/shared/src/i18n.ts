import { APP_SHELL_COPY } from "./i18n-app-shell.js";
import { HOME_COPY } from "./i18n-home.js";
import { SEARCH_COPY } from "./i18n-search.js";
import { SUPPORT_LEADS_COPY } from "./i18n-support-leads.js";

export { APP_SHELL_COPY, HOME_COPY, SEARCH_COPY, SUPPORT_LEADS_COPY };

export type Locale = "en" | "ar" | "de" | "fr" | "es" | "tr" | "ru";

export const supportedLocales: Locale[] = ["en", "ar", "de", "fr", "es", "tr", "ru"];
export const defaultLocale: Locale = "en";

export const dict = {
  en: {
    brand: "PROO✓RA",
    headline: "Capture truth. Prove it forever.",
    ctaStart: "Start Capturing",
    ctaCapture: "+ Capture Evidence",
    recentEvidence: "Recent Evidence",
    capture: "Capture",
    photo: "Photo",
    video: "Video",
    document: "Document",
    home: "Home",
    cases: "Cases",
    teams: "Teams",
    statusSigned: "SIGNED",
    statusProcessing: "PROCESSING",
    statusReady: "REPORT READY",
    verifyTitle: "VALID",
    verifyTimeline: "Timeline",
    timeline: "Timeline",
    downloadReport: "Download Report",
    shareLink: "Share Link",
    createdAt: "Created",
    uploaded: "Uploaded",
    signed: "Signed",
    reportGenerated: "Report Generated",
    navFeatures: "Features",
    navVerify: "Verify",
    navAbout: "About",
    navDashboard: "Dashboard",
    settings: "Settings",
    billing: "Billing",
    language: "Language",
    login: "Login",
    register: "Register",
    signInTitle: "Sign in",
    createAccountTitle: "Create account",
    signInGoogle: "Continue with Google",
    signInApple: "Continue with Apple",
    orDivider: "Or",
    switchToEnglish: "Switch to English",
    deviceLanguage: "Use device language",
    logout: "Logout",
    // AUD-0024 — the sign-in page (apps/web/app/login/page.tsx).
    loginShellTitle: "Sign in to PROOVRA",
    loginShellPreparing: "Preparing the sign-in form…",
    loginEyebrow: "Welcome Back",
    loginHeroTitle: "Return to your {brand} workspace.",
    loginHeroLead: "Sign in to continue reviewing evidence records, verification reports, cases, workspaces, and protected review workflows.",
    loginChipWorkspace: "Evidence Operations Workspace",
    loginChipSecureAccess: "Secure Review Access",
    loginChipMaterials: "Reports, Cases & Verification Materials",
    loginCardEyebrow: "Account access",
    loginCardLead: "Continue with your preferred sign-in method and return safely to your PROOVRA workspace.",
    loginEmailLabel: "Email",
    loginPasswordLabel: "Password",
    loginUseSso: "Use single sign-on",
    loginForgotPassword: "Forgot password?",
    loginLegalNotice: "If our {terms}, {privacy} or {cookies} need your acceptance, we will ask right after you sign in.",
    loginLegalTerms: "Terms of Service",
    loginLegalPrivacy: "Privacy Policy",
    loginLegalCookies: "Cookie Policy",
    loginSubmitEmail: "Sign in with Email",
    loginNoAccount: "No account yet?",
    loginVerifyTitle: "Verify your email address",
    loginVerifyBody: "Please verify your email address before signing in. The link in your inbox will activate your account.",
    loginVerifySending: "Sending verification email…",
    loginVerifySent: "If this address still needs verification, a new link is on its way.",
    loginVerifyWait: "Please wait before requesting another verification email.",
    loginVerifyResendPending: "Resend pending…",
    loginVerifyResend: "Resend verification email",
    loginVerifyUseDifferent: "Use a different email",
    loginStatusSigningInGoogle: "Signing in via google...",
    loginStatusSigningInApple: "Signing in via apple...",
    loginStatusSigningInEmail: "Signing in via email...",
    loginStatusSigningInGuest: "Signing in via guest...",
    loginStatusFailed: "Sign in failed.",
    loginErrorFailed: "Login failed",
    loginProviderFailed: "{provider} sign-in failed: {message}",
    loginErrorSsoEmailFirst: "Enter your work email first.",
    loginErrorSsoNotSetUp: "No single sign-on is set up for that email address. Sign in another way, or ask your administrator.",
    loginErrorSsoStartFailed: "Single sign-on could not be started. Try again.",
    loginErrorGoogleFailed: "Google login failed.",
    loginErrorAppleNotReady: "Apple sign-in is not ready yet.",
    loginErrorAppleNoToken: "Apple sign-in failed: No token received.",
    loginErrorAppleFailed: "Apple sign-in failed",
    loginErrorEmailRequired: "Enter your email address.",
    loginErrorEmailInvalid: "Enter a valid email address.",
    loginErrorPasswordRequired: "Enter your password.",
    // B2A-F-12 — the app shell, Home, Search, support and lead forms.
    ...APP_SHELL_COPY.en,
    ...HOME_COPY.en,
    ...SEARCH_COPY.en,
    ...SUPPORT_LEADS_COPY.en
  },
  ar: {
    brand: "PROO✓RA",
    headline: "التقط الحقيقة. اثبتها إلى الأبد.",
    ctaStart: "ابدأ الالتقاط",
    ctaCapture: "+ التقط دليلاً",
    recentEvidence: "أدلة حديثة",
    capture: "التقاط",
    photo: "صورة",
    video: "فيديو",
    document: "مستند",
    home: "الرئيسية",
    cases: "القضايا",
    teams: "الفرق",
    statusSigned: "موقّع",
    statusProcessing: "قيد المعالجة",
    statusReady: "التقرير جاهز",
    verifyTitle: "صالح",
    verifyTimeline: "الخط الزمني",
    timeline: "الخط الزمني",
    downloadReport: "تنزيل التقرير",
    shareLink: "مشاركة الرابط",
    createdAt: "تم الإنشاء",
    uploaded: "تم الرفع",
    signed: "تم التوقيع",
    reportGenerated: "تم إنشاء التقرير",
    navFeatures: "الميزات",
    navVerify: "تحقق",
    navAbout: "حول",
    navDashboard: "لوحة التحكم",
    settings: "الإعدادات",
    billing: "الفواتير",
    language: "اللغة",
    login: "تسجيل الدخول",
    register: "إنشاء حساب",
    signInTitle: "تسجيل الدخول",
    createAccountTitle: "إنشاء حساب",
    signInGoogle: "المتابعة عبر غوغل",
    signInApple: "المتابعة عبر أبل",
    orDivider: "أو",
    switchToEnglish: "التبديل إلى الإنجليزية",
    deviceLanguage: "استخدام لغة الجهاز",
    logout: "تسجيل الخروج",
    // AUD-0024 — the sign-in page (apps/web/app/login/page.tsx).
    loginShellTitle: "تسجيل الدخول إلى PROOVRA",
    loginShellPreparing: "جارٍ تجهيز نموذج تسجيل الدخول…",
    loginEyebrow: "مرحبًا بعودتك",
    loginHeroTitle: "عُد إلى مساحة عمل {brand}.",
    loginHeroLead: "سجّل الدخول لمتابعة مراجعة سجلات الأدلة وتقارير التحقق والقضايا ومساحات العمل وسير عمل المراجعة المحمية.",
    loginChipWorkspace: "مساحة عمل عمليات الأدلة",
    loginChipSecureAccess: "وصول آمن إلى المراجعة",
    loginChipMaterials: "التقارير والقضايا ومواد التحقق",
    loginCardEyebrow: "الوصول إلى الحساب",
    loginCardLead: "تابع بطريقة تسجيل الدخول المفضلة لديك وعُد بأمان إلى مساحة عمل PROOVRA الخاصة بك.",
    loginEmailLabel: "البريد الإلكتروني",
    loginPasswordLabel: "كلمة المرور",
    loginUseSso: "استخدام تسجيل الدخول الموحّد",
    loginForgotPassword: "نسيت كلمة المرور؟",
    loginLegalNotice: "إذا كانت {terms} أو {privacy} أو {cookies} تتطلب موافقتك، فسنطلبها منك مباشرةً بعد تسجيل الدخول.",
    loginLegalTerms: "شروط الخدمة",
    loginLegalPrivacy: "سياسة الخصوصية",
    loginLegalCookies: "سياسة ملفات تعريف الارتباط",
    loginSubmitEmail: "تسجيل الدخول بالبريد الإلكتروني",
    loginNoAccount: "ليس لديك حساب بعد؟",
    loginVerifyTitle: "تحقّق من عنوان بريدك الإلكتروني",
    loginVerifyBody: "يُرجى التحقق من عنوان بريدك الإلكتروني قبل تسجيل الدخول. سيُفعِّل الرابط الموجود في صندوق الوارد حسابك.",
    loginVerifySending: "جارٍ إرسال رسالة التحقق…",
    loginVerifySent: "إذا كان هذا العنوان لا يزال بحاجة إلى التحقق، فسيصلك رابط جديد قريبًا.",
    loginVerifyWait: "يُرجى الانتظار قبل طلب رسالة تحقق أخرى.",
    loginVerifyResendPending: "إعادة الإرسال قيد الانتظار…",
    loginVerifyResend: "إعادة إرسال رسالة التحقق",
    loginVerifyUseDifferent: "استخدام بريد إلكتروني آخر",
    loginStatusSigningInGoogle: "جارٍ تسجيل الدخول عبر Google…",
    loginStatusSigningInApple: "جارٍ تسجيل الدخول عبر Apple…",
    loginStatusSigningInEmail: "جارٍ تسجيل الدخول بالبريد الإلكتروني…",
    loginStatusSigningInGuest: "جارٍ تسجيل الدخول كضيف…",
    loginStatusFailed: "فشل تسجيل الدخول.",
    loginErrorFailed: "فشل تسجيل الدخول",
    loginProviderFailed: "فشل تسجيل الدخول عبر {provider}: {message}",
    loginErrorSsoEmailFirst: "أدخل بريد العمل الإلكتروني أولًا.",
    loginErrorSsoNotSetUp: "لم يُعدّ تسجيل الدخول الموحّد لعنوان البريد الإلكتروني هذا. سجّل الدخول بطريقة أخرى، أو اسأل المسؤول لديك.",
    loginErrorSsoStartFailed: "تعذّر بدء تسجيل الدخول الموحّد. حاول مرة أخرى.",
    loginErrorGoogleFailed: "فشل تسجيل الدخول عبر Google.",
    loginErrorAppleNotReady: "تسجيل الدخول عبر Apple غير جاهز بعد.",
    loginErrorAppleNoToken: "فشل تسجيل الدخول عبر Apple: لم يُستلم أي رمز.",
    loginErrorAppleFailed: "فشل تسجيل الدخول عبر Apple",
    loginErrorEmailRequired: "أدخل عنوان بريدك الإلكتروني.",
    loginErrorEmailInvalid: "أدخل عنوان بريد إلكتروني صالحًا.",
    loginErrorPasswordRequired: "أدخل كلمة المرور.",
    // B2A-F-12 — the app shell, Home, Search, support and lead forms.
    ...APP_SHELL_COPY.ar,
    ...HOME_COPY.ar,
    ...SEARCH_COPY.ar,
    ...SUPPORT_LEADS_COPY.ar
  },
  de: {
    brand: "PROO✓RA",
    headline: "Fange die Wahrheit ein. Beweise sie für immer.",
    ctaStart: "Jetzt aufnehmen",
    ctaCapture: "+ Beweis erfassen",
    recentEvidence: "Neueste Beweise",
    capture: "Aufnahme",
    photo: "Foto",
    video: "Video",
    document: "Dokument",
    home: "Start",
    cases: "Fälle",
    teams: "Teams",
    statusSigned: "SIGNIERT",
    statusProcessing: "IN BEARBEITUNG",
    statusReady: "BERICHT BEREIT",
    verifyTitle: "GÜLTIG",
    verifyTimeline: "Zeitlinie",
    timeline: "Zeitlinie",
    downloadReport: "Bericht herunterladen",
    shareLink: "Link teilen",
    createdAt: "Erstellt",
    uploaded: "Hochgeladen",
    signed: "Signiert",
    reportGenerated: "Bericht erzeugt",
    navFeatures: "Funktionen",
    navVerify: "Verifizieren",
    navAbout: "Über",
    navDashboard: "Dashboard",
    settings: "Einstellungen",
    billing: "Abrechnung",
    language: "Sprache",
    login: "Anmelden",
    register: "Registrieren",
    signInTitle: "Anmelden",
    createAccountTitle: "Konto erstellen",
    signInGoogle: "Mit Google fortfahren",
    signInApple: "Mit Apple fortfahren",
    orDivider: "Oder",
    switchToEnglish: "Auf Englisch umstellen",
    deviceLanguage: "Gerätesprache verwenden",
    logout: "Abmelden",
    // AUD-0024 — the sign-in page (apps/web/app/login/page.tsx).
    loginShellTitle: "Bei PROOVRA anmelden",
    loginShellPreparing: "Das Anmeldeformular wird vorbereitet …",
    loginEyebrow: "Willkommen zurück",
    loginHeroTitle: "Zurück in Ihren {brand}-Arbeitsbereich.",
    loginHeroLead: "Melden Sie sich an, um Beweisdatensätze, Verifizierungsberichte, Fälle, Arbeitsbereiche und geschützte Prüfabläufe weiter zu bearbeiten.",
    loginChipWorkspace: "Arbeitsbereich für Beweisvorgänge",
    loginChipSecureAccess: "Sicherer Prüfzugang",
    loginChipMaterials: "Berichte, Fälle & Verifizierungsunterlagen",
    loginCardEyebrow: "Kontozugang",
    loginCardLead: "Fahren Sie mit Ihrer bevorzugten Anmeldemethode fort und kehren Sie sicher in Ihren PROOVRA-Arbeitsbereich zurück.",
    loginEmailLabel: "E-Mail",
    loginPasswordLabel: "Passwort",
    loginUseSso: "Single Sign-On verwenden",
    loginForgotPassword: "Passwort vergessen?",
    loginLegalNotice: "Falls unsere {terms}, {privacy} oder {cookies} Ihre Zustimmung erfordern, fragen wir Sie direkt nach der Anmeldung.",
    loginLegalTerms: "Nutzungsbedingungen",
    loginLegalPrivacy: "Datenschutzerklärung",
    loginLegalCookies: "Cookie-Richtlinie",
    loginSubmitEmail: "Mit E-Mail anmelden",
    loginNoAccount: "Noch kein Konto?",
    loginVerifyTitle: "Bestätigen Sie Ihre E-Mail-Adresse",
    loginVerifyBody: "Bitte bestätigen Sie Ihre E-Mail-Adresse, bevor Sie sich anmelden. Der Link in Ihrem Posteingang aktiviert Ihr Konto.",
    loginVerifySending: "Bestätigungs-E-Mail wird gesendet …",
    loginVerifySent: "Falls diese Adresse noch bestätigt werden muss, ist ein neuer Link unterwegs.",
    loginVerifyWait: "Bitte warten Sie, bevor Sie eine weitere Bestätigungs-E-Mail anfordern.",
    loginVerifyResendPending: "Erneutes Senden ausstehend …",
    loginVerifyResend: "Bestätigungs-E-Mail erneut senden",
    loginVerifyUseDifferent: "Andere E-Mail-Adresse verwenden",
    loginStatusSigningInGoogle: "Anmeldung über Google …",
    loginStatusSigningInApple: "Anmeldung über Apple …",
    loginStatusSigningInEmail: "Anmeldung per E-Mail …",
    loginStatusSigningInGuest: "Anmeldung als Gast …",
    loginStatusFailed: "Anmeldung fehlgeschlagen.",
    loginErrorFailed: "Anmeldung fehlgeschlagen",
    loginProviderFailed: "{provider}-Anmeldung fehlgeschlagen: {message}",
    loginErrorSsoEmailFirst: "Geben Sie zuerst Ihre geschäftliche E-Mail-Adresse ein.",
    loginErrorSsoNotSetUp: "Für diese E-Mail-Adresse ist kein Single Sign-On eingerichtet. Melden Sie sich auf andere Weise an oder wenden Sie sich an Ihre Administration.",
    loginErrorSsoStartFailed: "Single Sign-On konnte nicht gestartet werden. Versuchen Sie es erneut.",
    loginErrorGoogleFailed: "Google-Anmeldung fehlgeschlagen.",
    loginErrorAppleNotReady: "Die Apple-Anmeldung ist noch nicht bereit.",
    loginErrorAppleNoToken: "Apple-Anmeldung fehlgeschlagen: Kein Token empfangen.",
    loginErrorAppleFailed: "Apple-Anmeldung fehlgeschlagen",
    loginErrorEmailRequired: "Geben Sie Ihre E-Mail-Adresse ein.",
    loginErrorEmailInvalid: "Geben Sie eine gültige E-Mail-Adresse ein.",
    loginErrorPasswordRequired: "Geben Sie Ihr Passwort ein.",
    // B2A-F-12 — the app shell, Home, Search, support and lead forms.
    ...APP_SHELL_COPY.de,
    ...HOME_COPY.de,
    ...SEARCH_COPY.de,
    ...SUPPORT_LEADS_COPY.de
  },
  fr: {
    brand: "PROO✓RA",
    headline: "Capturez la vérité. Prouvez-la pour toujours.",
    ctaStart: "Commencer la capture",
    ctaCapture: "+ Capturer une preuve",
    recentEvidence: "Preuves récentes",
    capture: "Capture",
    photo: "Photo",
    video: "Vidéo",
    document: "Document",
    home: "Accueil",
    cases: "Dossiers",
    teams: "Équipes",
    statusSigned: "SIGNÉ",
    statusProcessing: "EN COURS DE TRAITEMENT",
    statusReady: "RAPPORT PRÊT",
    verifyTitle: "VALIDE",
    verifyTimeline: "Chronologie",
    timeline: "Chronologie",
    downloadReport: "Télécharger le rapport",
    shareLink: "Partager le lien",
    createdAt: "Créé",
    uploaded: "Téléversé",
    signed: "Signé",
    reportGenerated: "Rapport généré",
    navFeatures: "Fonctionnalités",
    navVerify: "Vérifier",
    navAbout: "À propos",
    navDashboard: "Tableau de bord",
    settings: "Paramètres",
    billing: "Facturation",
    language: "Langue",
    login: "Connexion",
    register: "Inscription",
    signInTitle: "Se connecter",
    createAccountTitle: "Créer un compte",
    signInGoogle: "Continuer avec Google",
    signInApple: "Continuer avec Apple",
    orDivider: "Ou",
    switchToEnglish: "Passer à l'anglais",
    deviceLanguage: "Utiliser la langue de l'appareil",
    logout: "Déconnexion",
    // AUD-0024 — the sign-in page (apps/web/app/login/page.tsx).
    loginShellTitle: "Se connecter à PROOVRA",
    loginShellPreparing: "Préparation du formulaire de connexion…",
    loginEyebrow: "Bon retour",
    loginHeroTitle: "Retrouvez votre espace de travail {brand}.",
    loginHeroLead: "Connectez-vous pour continuer à examiner les enregistrements de preuves, les rapports de vérification, les dossiers, les espaces de travail et les processus d'examen protégés.",
    loginChipWorkspace: "Espace de travail des opérations de preuve",
    loginChipSecureAccess: "Accès sécurisé à l'examen",
    loginChipMaterials: "Rapports, dossiers et éléments de vérification",
    loginCardEyebrow: "Accès au compte",
    loginCardLead: "Continuez avec votre méthode de connexion préférée et retrouvez en toute sécurité votre espace de travail PROOVRA.",
    loginEmailLabel: "E-mail",
    loginPasswordLabel: "Mot de passe",
    loginUseSso: "Utiliser l'authentification unique (SSO)",
    loginForgotPassword: "Mot de passe oublié ?",
    loginLegalNotice: "Si nos {terms}, notre {privacy} ou notre {cookies} nécessitent votre acceptation, nous vous le demanderons juste après votre connexion.",
    loginLegalTerms: "Conditions d'utilisation",
    loginLegalPrivacy: "Politique de confidentialité",
    loginLegalCookies: "Politique relative aux cookies",
    loginSubmitEmail: "Se connecter par e-mail",
    loginNoAccount: "Pas encore de compte ?",
    loginVerifyTitle: "Vérifiez votre adresse e-mail",
    loginVerifyBody: "Veuillez vérifier votre adresse e-mail avant de vous connecter. Le lien reçu dans votre boîte de réception activera votre compte.",
    loginVerifySending: "Envoi de l'e-mail de vérification…",
    loginVerifySent: "Si cette adresse doit encore être vérifiée, un nouveau lien est en route.",
    loginVerifyWait: "Veuillez patienter avant de demander un nouvel e-mail de vérification.",
    loginVerifyResendPending: "Renvoi en attente…",
    loginVerifyResend: "Renvoyer l'e-mail de vérification",
    loginVerifyUseDifferent: "Utiliser une autre adresse e-mail",
    loginStatusSigningInGoogle: "Connexion via Google…",
    loginStatusSigningInApple: "Connexion via Apple…",
    loginStatusSigningInEmail: "Connexion par e-mail…",
    loginStatusSigningInGuest: "Connexion en tant qu'invité…",
    loginStatusFailed: "Échec de la connexion.",
    loginErrorFailed: "Échec de la connexion",
    loginProviderFailed: "Échec de la connexion avec {provider} : {message}",
    loginErrorSsoEmailFirst: "Saisissez d'abord votre adresse e-mail professionnelle.",
    loginErrorSsoNotSetUp: "Aucune authentification unique n'est configurée pour cette adresse e-mail. Connectez-vous autrement ou contactez votre administrateur.",
    loginErrorSsoStartFailed: "Impossible de démarrer l'authentification unique. Réessayez.",
    loginErrorGoogleFailed: "Échec de la connexion avec Google.",
    loginErrorAppleNotReady: "La connexion avec Apple n'est pas encore prête.",
    loginErrorAppleNoToken: "Échec de la connexion avec Apple : aucun jeton reçu.",
    loginErrorAppleFailed: "Échec de la connexion avec Apple",
    loginErrorEmailRequired: "Saisissez votre adresse e-mail.",
    loginErrorEmailInvalid: "Saisissez une adresse e-mail valide.",
    loginErrorPasswordRequired: "Saisissez votre mot de passe.",
    // B2A-F-12 — the app shell, Home, Search, support and lead forms.
    ...APP_SHELL_COPY.fr,
    ...HOME_COPY.fr,
    ...SEARCH_COPY.fr,
    ...SUPPORT_LEADS_COPY.fr
  },
  es: {
    brand: "PROO✓RA",
    headline: "Captura la verdad. Demuéstrala para siempre.",
    ctaStart: "Empezar a capturar",
    ctaCapture: "+ Capturar evidencia",
    recentEvidence: "Evidencia reciente",
    capture: "Captura",
    photo: "Foto",
    video: "Vídeo",
    document: "Documento",
    home: "Inicio",
    cases: "Casos",
    teams: "Equipos",
    statusSigned: "FIRMADO",
    statusProcessing: "EN PROCESO",
    statusReady: "INFORME LISTO",
    verifyTitle: "VÁLIDO",
    verifyTimeline: "Cronología",
    timeline: "Cronología",
    downloadReport: "Descargar informe",
    shareLink: "Compartir enlace",
    createdAt: "Creado",
    uploaded: "Subido",
    signed: "Firmado",
    reportGenerated: "Informe generado",
    navFeatures: "Funciones",
    navVerify: "Verificar",
    navAbout: "Acerca de",
    navDashboard: "Panel",
    settings: "Ajustes",
    billing: "Facturación",
    language: "Idioma",
    login: "Iniciar sesión",
    register: "Registrarse",
    signInTitle: "Iniciar sesión",
    createAccountTitle: "Crear cuenta",
    signInGoogle: "Continuar con Google",
    signInApple: "Continuar con Apple",
    orDivider: "O",
    switchToEnglish: "Cambiar a inglés",
    deviceLanguage: "Usar el idioma del dispositivo",
    logout: "Cerrar sesión",
    // AUD-0024 — the sign-in page (apps/web/app/login/page.tsx).
    loginShellTitle: "Iniciar sesión en PROOVRA",
    loginShellPreparing: "Preparando el formulario de inicio de sesión…",
    loginEyebrow: "Bienvenido de nuevo",
    loginHeroTitle: "Vuelve a tu espacio de trabajo de {brand}.",
    loginHeroLead: "Inicia sesión para seguir revisando registros de evidencia, informes de verificación, casos, espacios de trabajo y flujos de revisión protegidos.",
    loginChipWorkspace: "Espacio de trabajo de operaciones de evidencia",
    loginChipSecureAccess: "Acceso seguro a la revisión",
    loginChipMaterials: "Informes, casos y materiales de verificación",
    loginCardEyebrow: "Acceso a la cuenta",
    loginCardLead: "Continúa con tu método de inicio de sesión preferido y vuelve de forma segura a tu espacio de trabajo de PROOVRA.",
    loginEmailLabel: "Correo electrónico",
    loginPasswordLabel: "Contraseña",
    loginUseSso: "Usar inicio de sesión único",
    loginForgotPassword: "¿Olvidaste tu contraseña?",
    loginLegalNotice: "Si nuestros {terms}, nuestra {privacy} o nuestra {cookies} requieren tu aceptación, te lo pediremos justo después de iniciar sesión.",
    loginLegalTerms: "Términos del servicio",
    loginLegalPrivacy: "Política de privacidad",
    loginLegalCookies: "Política de cookies",
    loginSubmitEmail: "Iniciar sesión con correo electrónico",
    loginNoAccount: "¿Aún no tienes cuenta?",
    loginVerifyTitle: "Verifica tu dirección de correo electrónico",
    loginVerifyBody: "Verifica tu dirección de correo electrónico antes de iniciar sesión. El enlace que recibiste en tu bandeja de entrada activará tu cuenta.",
    loginVerifySending: "Enviando correo de verificación…",
    loginVerifySent: "Si esta dirección aún necesita verificación, te enviaremos un nuevo enlace.",
    loginVerifyWait: "Espera un momento antes de solicitar otro correo de verificación.",
    loginVerifyResendPending: "Reenvío pendiente…",
    loginVerifyResend: "Reenviar correo de verificación",
    loginVerifyUseDifferent: "Usar otro correo electrónico",
    loginStatusSigningInGoogle: "Iniciando sesión con Google…",
    loginStatusSigningInApple: "Iniciando sesión con Apple…",
    loginStatusSigningInEmail: "Iniciando sesión con correo electrónico…",
    loginStatusSigningInGuest: "Iniciando sesión como invitado…",
    loginStatusFailed: "Error al iniciar sesión.",
    loginErrorFailed: "Error al iniciar sesión",
    loginProviderFailed: "Error al iniciar sesión con {provider}: {message}",
    loginErrorSsoEmailFirst: "Primero introduce tu correo electrónico de trabajo.",
    loginErrorSsoNotSetUp: "No hay inicio de sesión único configurado para esa dirección de correo. Inicia sesión de otra forma o consulta a tu administrador.",
    loginErrorSsoStartFailed: "No se pudo iniciar el inicio de sesión único. Inténtalo de nuevo.",
    loginErrorGoogleFailed: "Error al iniciar sesión con Google.",
    loginErrorAppleNotReady: "El inicio de sesión con Apple aún no está listo.",
    loginErrorAppleNoToken: "Error al iniciar sesión con Apple: no se recibió ningún token.",
    loginErrorAppleFailed: "Error al iniciar sesión con Apple",
    loginErrorEmailRequired: "Introduce tu dirección de correo electrónico.",
    loginErrorEmailInvalid: "Introduce una dirección de correo electrónico válida.",
    loginErrorPasswordRequired: "Introduce tu contraseña.",
    // B2A-F-12 — the app shell, Home, Search, support and lead forms.
    ...APP_SHELL_COPY.es,
    ...HOME_COPY.es,
    ...SEARCH_COPY.es,
    ...SUPPORT_LEADS_COPY.es
  },
  tr: {
    brand: "PROO✓RA",
    headline: "Gerçeği yakalayın. Sonsuza dek kanıtlayın.",
    ctaStart: "Kayda başla",
    ctaCapture: "+ Kanıt kaydet",
    recentEvidence: "Son kanıtlar",
    capture: "Kayıt",
    photo: "Fotoğraf",
    video: "Video",
    document: "Belge",
    home: "Ana sayfa",
    cases: "Dosyalar",
    teams: "Ekipler",
    statusSigned: "İMZALANDI",
    statusProcessing: "İŞLENİYOR",
    statusReady: "RAPOR HAZIR",
    verifyTitle: "GEÇERLİ",
    verifyTimeline: "Zaman çizelgesi",
    timeline: "Zaman çizelgesi",
    downloadReport: "Raporu indir",
    shareLink: "Bağlantıyı paylaş",
    createdAt: "Oluşturuldu",
    uploaded: "Yüklendi",
    signed: "İmzalandı",
    reportGenerated: "Rapor oluşturuldu",
    navFeatures: "Özellikler",
    navVerify: "Doğrula",
    navAbout: "Hakkında",
    navDashboard: "Pano",
    settings: "Ayarlar",
    billing: "Faturalandırma",
    language: "Dil",
    login: "Giriş yap",
    register: "Kaydol",
    signInTitle: "Giriş yap",
    createAccountTitle: "Hesap oluştur",
    signInGoogle: "Google ile devam et",
    signInApple: "Apple ile devam et",
    orDivider: "Veya",
    switchToEnglish: "İngilizceye geç",
    deviceLanguage: "Cihaz dilini kullan",
    logout: "Çıkış yap",
    // AUD-0024 — the sign-in page (apps/web/app/login/page.tsx).
    loginShellTitle: "PROOVRA'ya giriş yap",
    loginShellPreparing: "Giriş formu hazırlanıyor…",
    loginEyebrow: "Tekrar hoş geldiniz",
    loginHeroTitle: "{brand} çalışma alanınıza dönün.",
    loginHeroLead: "Kanıt kayıtlarını, doğrulama raporlarını, dosyaları, çalışma alanlarını ve korumalı inceleme iş akışlarını incelemeye devam etmek için giriş yapın.",
    loginChipWorkspace: "Kanıt İşlemleri Çalışma Alanı",
    loginChipSecureAccess: "Güvenli İnceleme Erişimi",
    loginChipMaterials: "Raporlar, Dosyalar ve Doğrulama Materyalleri",
    loginCardEyebrow: "Hesap erişimi",
    loginCardLead: "Tercih ettiğiniz giriş yöntemiyle devam edin ve PROOVRA çalışma alanınıza güvenle dönün.",
    loginEmailLabel: "E-posta",
    loginPasswordLabel: "Şifre",
    loginUseSso: "Çoklu oturum açma (SSO) kullan",
    loginForgotPassword: "Şifrenizi mi unuttunuz?",
    loginLegalNotice: "{terms}, {privacy} veya {cookies} onayınızı gerektirirse, giriş yaptıktan hemen sonra sizden isteyeceğiz.",
    loginLegalTerms: "Hizmet Koşullarımız",
    loginLegalPrivacy: "Gizlilik Politikamız",
    loginLegalCookies: "Çerez Politikamız",
    loginSubmitEmail: "E-posta ile giriş yap",
    loginNoAccount: "Henüz hesabınız yok mu?",
    loginVerifyTitle: "E-posta adresinizi doğrulayın",
    loginVerifyBody: "Giriş yapmadan önce lütfen e-posta adresinizi doğrulayın. Gelen kutunuzdaki bağlantı hesabınızı etkinleştirecektir.",
    loginVerifySending: "Doğrulama e-postası gönderiliyor…",
    loginVerifySent: "Bu adresin hâlâ doğrulanması gerekiyorsa yeni bir bağlantı yolda.",
    loginVerifyWait: "Lütfen yeni bir doğrulama e-postası istemeden önce bekleyin.",
    loginVerifyResendPending: "Yeniden gönderim bekleniyor…",
    loginVerifyResend: "Doğrulama e-postasını yeniden gönder",
    loginVerifyUseDifferent: "Farklı bir e-posta kullan",
    loginStatusSigningInGoogle: "Google ile giriş yapılıyor…",
    loginStatusSigningInApple: "Apple ile giriş yapılıyor…",
    loginStatusSigningInEmail: "E-posta ile giriş yapılıyor…",
    loginStatusSigningInGuest: "Misafir olarak giriş yapılıyor…",
    loginStatusFailed: "Giriş başarısız oldu.",
    loginErrorFailed: "Giriş başarısız oldu",
    loginProviderFailed: "{provider} ile giriş başarısız oldu: {message}",
    loginErrorSsoEmailFirst: "Önce iş e-posta adresinizi girin.",
    loginErrorSsoNotSetUp: "Bu e-posta adresi için çoklu oturum açma ayarlanmamış. Başka bir yolla giriş yapın veya yöneticinize başvurun.",
    loginErrorSsoStartFailed: "Çoklu oturum açma başlatılamadı. Tekrar deneyin.",
    loginErrorGoogleFailed: "Google ile giriş başarısız oldu.",
    loginErrorAppleNotReady: "Apple ile giriş henüz hazır değil.",
    loginErrorAppleNoToken: "Apple ile giriş başarısız oldu: Belirteç alınmadı.",
    loginErrorAppleFailed: "Apple ile giriş başarısız oldu",
    loginErrorEmailRequired: "E-posta adresinizi girin.",
    loginErrorEmailInvalid: "Geçerli bir e-posta adresi girin.",
    loginErrorPasswordRequired: "Şifrenizi girin.",
    // B2A-F-12 — the app shell, Home, Search, support and lead forms.
    ...APP_SHELL_COPY.tr,
    ...HOME_COPY.tr,
    ...SEARCH_COPY.tr,
    ...SUPPORT_LEADS_COPY.tr
  },
  ru: {
    brand: "PROO✓RA",
    headline: "Фиксируйте правду. Доказывайте её всегда.",
    ctaStart: "Начать съёмку",
    ctaCapture: "+ Зафиксировать доказательство",
    recentEvidence: "Недавние доказательства",
    capture: "Съёмка",
    photo: "Фото",
    video: "Видео",
    document: "Документ",
    home: "Главная",
    cases: "Дела",
    teams: "Команды",
    statusSigned: "ПОДПИСАНО",
    statusProcessing: "ОБРАБОТКА",
    statusReady: "ОТЧЁТ ГОТОВ",
    verifyTitle: "ДЕЙСТВИТЕЛЬНО",
    verifyTimeline: "Хронология",
    timeline: "Хронология",
    downloadReport: "Скачать отчёт",
    shareLink: "Поделиться ссылкой",
    createdAt: "Создано",
    uploaded: "Загружено",
    signed: "Подписано",
    reportGenerated: "Отчёт создан",
    navFeatures: "Возможности",
    navVerify: "Проверить",
    navAbout: "О нас",
    navDashboard: "Панель",
    settings: "Настройки",
    billing: "Оплата",
    language: "Язык",
    login: "Войти",
    register: "Регистрация",
    signInTitle: "Вход",
    createAccountTitle: "Создать аккаунт",
    signInGoogle: "Продолжить с Google",
    signInApple: "Продолжить с Apple",
    orDivider: "Или",
    switchToEnglish: "Переключить на английский",
    deviceLanguage: "Использовать язык устройства",
    logout: "Выйти",
    // AUD-0024 — the sign-in page (apps/web/app/login/page.tsx).
    loginShellTitle: "Вход в PROOVRA",
    loginShellPreparing: "Подготовка формы входа…",
    loginEyebrow: "С возвращением",
    loginHeroTitle: "Вернитесь в рабочее пространство {brand}.",
    loginHeroLead: "Войдите, чтобы продолжить работу с записями доказательств, отчётами о проверке, делами, рабочими пространствами и защищёнными процессами проверки.",
    loginChipWorkspace: "Рабочее пространство для работы с доказательствами",
    loginChipSecureAccess: "Защищённый доступ к проверке",
    loginChipMaterials: "Отчёты, дела и материалы проверки",
    loginCardEyebrow: "Доступ к аккаунту",
    loginCardLead: "Продолжите удобным для вас способом входа и безопасно вернитесь в рабочее пространство PROOVRA.",
    loginEmailLabel: "Эл. почта",
    loginPasswordLabel: "Пароль",
    loginUseSso: "Использовать единый вход (SSO)",
    loginForgotPassword: "Забыли пароль?",
    loginLegalNotice: "Если наши {terms}, {privacy} или {cookies} потребуют вашего согласия, мы попросим вас об этом сразу после входа.",
    loginLegalTerms: "Условия использования",
    loginLegalPrivacy: "Политика конфиденциальности",
    loginLegalCookies: "Политика использования файлов cookie",
    loginSubmitEmail: "Войти по эл. почте",
    loginNoAccount: "Ещё нет аккаунта?",
    loginVerifyTitle: "Подтвердите адрес электронной почты",
    loginVerifyBody: "Подтвердите адрес электронной почты перед входом. Ссылка в письме во входящих активирует ваш аккаунт.",
    loginVerifySending: "Отправка письма с подтверждением…",
    loginVerifySent: "Если этот адрес ещё нужно подтвердить, новая ссылка уже в пути.",
    loginVerifyWait: "Подождите, прежде чем запрашивать ещё одно письмо с подтверждением.",
    loginVerifyResendPending: "Ожидание повторной отправки…",
    loginVerifyResend: "Отправить письмо с подтверждением повторно",
    loginVerifyUseDifferent: "Использовать другой адрес",
    loginStatusSigningInGoogle: "Вход через Google…",
    loginStatusSigningInApple: "Вход через Apple…",
    loginStatusSigningInEmail: "Вход по электронной почте…",
    loginStatusSigningInGuest: "Вход в качестве гостя…",
    loginStatusFailed: "Не удалось войти.",
    loginErrorFailed: "Не удалось войти",
    loginProviderFailed: "Ошибка входа через {provider}: {message}",
    loginErrorSsoEmailFirst: "Сначала введите рабочий адрес электронной почты.",
    loginErrorSsoNotSetUp: "Для этого адреса электронной почты единый вход не настроен. Войдите другим способом или обратитесь к администратору.",
    loginErrorSsoStartFailed: "Не удалось запустить единый вход. Повторите попытку.",
    loginErrorGoogleFailed: "Ошибка входа через Google.",
    loginErrorAppleNotReady: "Вход через Apple пока недоступен.",
    loginErrorAppleNoToken: "Ошибка входа через Apple: токен не получен.",
    loginErrorAppleFailed: "Ошибка входа через Apple",
    loginErrorEmailRequired: "Введите адрес электронной почты.",
    loginErrorEmailInvalid: "Введите корректный адрес электронной почты.",
    loginErrorPasswordRequired: "Введите пароль.",
    // B2A-F-12 — the app shell, Home, Search, support and lead forms.
    ...APP_SHELL_COPY.ru,
    ...HOME_COPY.ru,
    ...SEARCH_COPY.ru,
    ...SUPPORT_LEADS_COPY.ru
  }
} as const;

/**
 * B2A-F-12 — fill `{name}` placeholders in a dictionary string. An unknown
 * placeholder is left as written (visible in review, never a crash).
 */
export function fillCopy(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => (k in values ? String(values[k]) : `{${k}}`));
}

// ===========================================================================
// OPERATIONS (OPS-020 / OPS-035) — one dictionary for the web page and the
// native screen. The surface chrome (headings, controls, states, dialogs)
// reads from here; condition titles and summaries are the server's own words.
// English, German and Arabic are written out; any other locale reads English
// rather than a half-translated page.
// ===========================================================================

type OperationsBaseCopy = {
  pageTitle: string;
  subtitleOperator: string;
  subtitleViewer: string;
  conditionsIn: string;
  updated: string;
  refresh: string;
  refreshing: string;
  viewGrouped: string;
  viewAll: string;
  sectionActionRequired: string;
  sectionActionRequiredHint: string;
  sectionMonitoring: string;
  sectionMonitoringHint: string;
  sectionRecentlyResolved: string;
  sectionRecentlyResolvedHint: string;
  sectionEmptyAction: string;
  sectionEmptyMonitoring: string;
  sectionEmptyResolved: string;
  sectionResolvedUnavailable: string;
  groupsUnavailableTitle: string;
  groupsUnavailableBody: string;
  retry: string;
  loadMore: string;
  loading: string;
  closeCondition: string;
  closeGroup: string;
  whatHappened: string;
  whatYouCanDo: string;
  /** The exact condition under which this condition closes. */
  closesWhen: string;
  howMuch: string;
  when: string;
  ownership: string;
  history: string;
  technicalReferences: string;
  acknowledge: string;
  resolve: string;
  stopNotifying: string;
  cancel: string;
  openCondition: string;
  resolutionNoteLabel: string;
  suppressReasonLabel: string;
  suppressConfirmTitle: string;
  suppressConfirmBody: string;
  announceAcknowledged: string;
  announceResolved: string;
  announceSuppressed: string;
  resumeNotifications: string;
  announceResumed: string;
  bulkUpdated: string;
  bulkPartial: string;
  bulkSuppressReasonLabel: string;
  workspaceUnavailable: string;
};

const OPERATIONS_EN: OperationsBaseCopy = {
  pageTitle: "Operations",
  subtitleOperator: "Monitor, assign and resolve operational conditions in this workspace.",
  subtitleViewer: "Monitor operational conditions in this workspace. Acting on one needs an operator role.",
  conditionsIn: "Conditions in",
  updated: "Updated",
  refresh: "Refresh",
  refreshing: "Refreshing…",
  viewGrouped: "Grouped",
  viewAll: "All conditions",
  sectionActionRequired: "Action required",
  sectionActionRequiredHint: "Open conditions that need someone to act.",
  sectionMonitoring: "Monitoring",
  sectionMonitoringHint: "Acknowledged or silenced conditions that are still being checked.",
  sectionRecentlyResolved: "Resolved",
  sectionRecentlyResolvedHint: "Closed conditions, kept as history. The Resolved card above counts the same set.",
  sectionEmptyAction: "Nothing needs action right now.",
  sectionEmptyMonitoring: "Nothing is being monitored.",
  sectionEmptyResolved: "Nothing has been resolved yet.",
  sectionResolvedUnavailable: "Resolved conditions could not be loaded. This is not the same as none: try again.",
  groupsUnavailableTitle: "Grouped conditions could not be loaded",
  groupsUnavailableBody:
    "The conditions are still there; this view could not be read. Try again, or switch to All conditions.",
  retry: "Try again",
  loadMore: "Load {n} more",
  loading: "Loading…",
  closeCondition: "Close condition details",
  closeGroup: "Close group details",
  whatHappened: "What happened",
  whatYouCanDo: "What you can do",
  closesWhen: "When it closes",
  howMuch: "How much",
  when: "When",
  ownership: "Ownership",
  history: "History",
  technicalReferences: "Technical references",
  acknowledge: "Acknowledge",
  resolve: "Resolve",
  stopNotifying: "Stop notifying",
  cancel: "Cancel",
  openCondition: "Open condition",
  resolutionNoteLabel: "Resolution note (required, recorded in the history)",
  suppressReasonLabel: "Why should notifications stop? (required, recorded in the history)",
  suppressConfirmTitle: "Stop notifying about this condition?",
  suppressConfirmBody:
    "The condition stays open and is still checked; only notifications stop. Your reason is recorded in its history.",
  announceAcknowledged: "Condition acknowledged.",
  announceResolved: "Condition resolved.",
  announceSuppressed: "Notifications stopped for this condition.",
  resumeNotifications: "Resume notifications",
  announceResumed: "Notifications resumed for this condition.",
  bulkUpdated: "{done} of {total} updated.",
  bulkPartial: "{done} of {total} updated. {failed} could not be changed and remain selected.",
  bulkSuppressReasonLabel: "Why should notifications stop for these conditions? (required)",
  workspaceUnavailable: "This workspace's conditions could not be loaded.",
};

const OPERATIONS_DE: OperationsBaseCopy = {
  pageTitle: "Betrieb",
  subtitleOperator: "Betriebliche Zustände in diesem Arbeitsbereich überwachen, zuweisen und beheben.",
  subtitleViewer:
    "Betriebliche Zustände in diesem Arbeitsbereich überwachen. Für Aktionen ist eine Operator-Rolle erforderlich.",
  conditionsIn: "Zustände in",
  updated: "Aktualisiert",
  refresh: "Aktualisieren",
  refreshing: "Wird aktualisiert…",
  viewGrouped: "Gruppiert",
  viewAll: "Alle Zustände",
  sectionActionRequired: "Handlungsbedarf",
  sectionActionRequiredHint: "Offene Zustände, bei denen jemand handeln muss.",
  sectionMonitoring: "Beobachtung",
  sectionMonitoringHint: "Bestätigte oder stummgeschaltete Zustände, die weiterhin geprüft werden.",
  sectionRecentlyResolved: "Behoben",
  sectionRecentlyResolvedHint: "Geschlossene Zustände, als Verlauf aufbewahrt. Die Karte „Behoben“ oben zählt dieselbe Menge.",
  sectionEmptyAction: "Derzeit ist nichts zu tun.",
  sectionEmptyMonitoring: "Derzeit wird nichts beobachtet.",
  sectionEmptyResolved: "Bisher wurde nichts behoben.",
  sectionResolvedUnavailable: "Behobene Zustände konnten nicht geladen werden. Das heißt nicht, dass es keine gibt: erneut versuchen.",
  groupsUnavailableTitle: "Gruppierte Zustände konnten nicht geladen werden",
  groupsUnavailableBody:
    "Die Zustände bestehen weiterhin; nur diese Ansicht konnte nicht gelesen werden. Erneut versuchen oder zu „Alle Zustände“ wechseln.",
  retry: "Erneut versuchen",
  loadMore: "{n} weitere laden",
  loading: "Wird geladen…",
  closeCondition: "Zustandsdetails schließen",
  closeGroup: "Gruppendetails schließen",
  whatHappened: "Was ist passiert",
  whatYouCanDo: "Was Sie tun können",
  closesWhen: "Wann es geschlossen wird",
  howMuch: "Umfang",
  when: "Wann",
  ownership: "Zuständigkeit",
  history: "Verlauf",
  technicalReferences: "Technische Referenzen",
  acknowledge: "Bestätigen",
  resolve: "Beheben",
  stopNotifying: "Benachrichtigungen stoppen",
  cancel: "Abbrechen",
  openCondition: "Zustand öffnen",
  resolutionNoteLabel: "Abschlussnotiz (erforderlich, wird im Verlauf gespeichert)",
  suppressReasonLabel:
    "Warum sollen die Benachrichtigungen stoppen? (erforderlich, wird im Verlauf gespeichert)",
  suppressConfirmTitle: "Benachrichtigungen zu diesem Zustand stoppen?",
  suppressConfirmBody:
    "Der Zustand bleibt offen und wird weiter geprüft; nur die Benachrichtigungen stoppen. Ihre Begründung wird im Verlauf gespeichert.",
  announceAcknowledged: "Zustand bestätigt.",
  announceResolved: "Zustand behoben.",
  announceSuppressed: "Benachrichtigungen für diesen Zustand gestoppt.",
  resumeNotifications: "Benachrichtigungen fortsetzen",
  announceResumed: "Benachrichtigungen für diesen Zustand fortgesetzt.",
  bulkUpdated: "{done} von {total} aktualisiert.",
  bulkPartial:
    "{done} von {total} aktualisiert. {failed} konnten nicht geändert werden und bleiben ausgewählt.",
  bulkSuppressReasonLabel: "Warum sollen die Benachrichtigungen für diese Zustände stoppen? (erforderlich)",
  workspaceUnavailable: "Die Zustände dieses Arbeitsbereichs konnten nicht geladen werden.",
};

const OPERATIONS_AR: OperationsBaseCopy = {
  pageTitle: "العمليات",
  subtitleOperator: "راقب الحالات التشغيلية في مساحة العمل هذه وأسندها وعالجها.",
  subtitleViewer: "راقب الحالات التشغيلية في مساحة العمل هذه. يتطلب اتخاذ إجراء دور مشغّل.",
  conditionsIn: "الحالات في",
  updated: "آخر تحديث",
  refresh: "تحديث",
  refreshing: "جارٍ التحديث…",
  viewGrouped: "مجمّعة",
  viewAll: "كل الحالات",
  sectionActionRequired: "يتطلب إجراءً",
  sectionActionRequiredHint: "حالات مفتوحة تحتاج إلى من يتصرف بشأنها.",
  sectionMonitoring: "قيد المراقبة",
  sectionMonitoringHint: "حالات مؤكَّدة أو مكتومة ما زالت قيد الفحص.",
  sectionRecentlyResolved: "تم الحل",
  sectionRecentlyResolvedHint: "حالات مغلقة محفوظة كسجل. بطاقة «تم الحل» أعلاه تحسب المجموعة نفسها.",
  sectionEmptyAction: "لا شيء يتطلب إجراءً الآن.",
  sectionEmptyMonitoring: "لا شيء قيد المراقبة.",
  sectionEmptyResolved: "لم تُحلّ أي حالة بعد.",
  sectionResolvedUnavailable: "تعذّر تحميل الحالات المحلولة. هذا لا يعني عدم وجودها: حاول مرة أخرى.",
  groupsUnavailableTitle: "تعذّر تحميل الحالات المجمّعة",
  groupsUnavailableBody:
    "الحالات ما زالت موجودة؛ تعذّرت قراءة هذا العرض فقط. حاول مرة أخرى أو انتقل إلى «كل الحالات».",
  retry: "حاول مرة أخرى",
  loadMore: "تحميل {n} إضافية",
  loading: "جارٍ التحميل…",
  closeCondition: "إغلاق تفاصيل الحالة",
  closeGroup: "إغلاق تفاصيل المجموعة",
  whatHappened: "ما الذي حدث",
  whatYouCanDo: "ما يمكنك فعله",
  closesWhen: "متى تُغلق",
  howMuch: "الحجم",
  when: "متى",
  ownership: "المسؤولية",
  history: "السجل",
  technicalReferences: "مراجع تقنية",
  acknowledge: "تأكيد",
  resolve: "حلّ",
  stopNotifying: "إيقاف الإشعارات",
  cancel: "إلغاء",
  openCondition: "فتح الحالة",
  resolutionNoteLabel: "ملاحظة الحل (مطلوبة، تُسجَّل في السجل)",
  suppressReasonLabel: "لماذا يجب إيقاف الإشعارات؟ (مطلوب، يُسجَّل في السجل)",
  suppressConfirmTitle: "إيقاف الإشعارات بشأن هذه الحالة؟",
  suppressConfirmBody:
    "تبقى الحالة مفتوحة وتستمر مراقبتها؛ تتوقف الإشعارات فقط. يُسجَّل سببك في سجلها.",
  announceAcknowledged: "تم تأكيد الحالة.",
  announceResolved: "تم حل الحالة.",
  announceSuppressed: "توقفت الإشعارات لهذه الحالة.",
  resumeNotifications: "استئناف الإشعارات",
  announceResumed: "استُؤنفت الإشعارات لهذه الحالة.",
  bulkUpdated: "تم تحديث {done} من {total}.",
  bulkPartial: "تم تحديث {done} من {total}. تعذّر تغيير {failed} وما زالت محددة.",
  bulkSuppressReasonLabel: "لماذا يجب إيقاف الإشعارات لهذه الحالات؟ (مطلوب)",
  workspaceUnavailable: "تعذّر تحميل حالات مساحة العمل هذه.",
};

// ---------------------------------------------------------------------------
// OPERATIONS VOCABULARY (2026-10-12, D10) — every word the workbench, the
// Workspace Health page and the Enterprise roll-up put on screen about a
// condition: severity, status, source, SLA, KPI labels and notes, filters,
// table headers, the boundary states, the bulk toolbar and the refusal copy.
// It lived as English constants in the web route, so a German or Arabic
// reader got a translated page chrome around an English queue.
// ---------------------------------------------------------------------------

type OpsSeverityKey = "CRITICAL" | "HIGH" | "WARNING" | "INFO";
type OpsStatusKey = "OPEN" | "ACKNOWLEDGED" | "RESOLVED" | "SUPPRESSED";
type OpsCategoryKey =
  | "UPLOAD"
  | "REPORT"
  | "PACKAGE"
  | "WEBHOOK"
  | "COMMUNICATIONS"
  | "IDENTITY_SECURITY"
  | "GOVERNANCE"
  | "STORAGE"
  | "AI"
  | "INTEGRATION"
  | "DATABASE"
  | "WORKER"
  | "RECONCILIATION"
  | "EVIDENCE_INTEGRITY";
type OpsMetricKey =
  | "open"
  | "critical"
  | "high"
  | "warning"
  | "slaBreached"
  | "slaAtRisk"
  | "resolved"
  | "assignedToMe"
  | "unassigned";
type OpsSlaKey =
  | "UNTRACKED_LEGACY"
  | "NOT_APPLICABLE"
  | "ON_TRACK"
  | "AT_RISK"
  | "BREACHED"
  | "ACKNOWLEDGED"
  | "RESOLVED";
type OpsSortKey = "recent" | "severity" | "oldest" | "occurrences";
type OpsRestrictedKey =
  | "not_included"
  | "no_envelope"
  | "no_workspace"
  | "context_mismatch"
  | "account_not_active";
type OpsHealthStateKey = "CRITICAL" | "DEGRADED" | "ATTENTION" | "HEALTHY" | "UNKNOWN";
type OpsUnknownReasonKey =
  | "NEVER_RUN"
  | "RUNNING"
  | "STALE"
  | "FAILED"
  | "STALLED"
  | "PARTIAL_SOURCES"
  | "TRUNCATED_SOURCE"
  | "INCIDENT_READ_INCOMPLETE"
  | "DEFAULT";

type OperationsVocabularyCopy = {
  severity: Record<OpsSeverityKey, { label: string; explanation: string }>;
  status: Record<OpsStatusKey, { label: string; explanation: string }>;
  category: Record<OpsCategoryKey, string>;
  metrics: Record<OpsMetricKey, { label: string; note: string }>;
  metricsHeading: string;
  metricsOverlapNote: string;
  /** A count the summary could not read. Never "0". */
  metricUnavailable: string;
  metricsUnavailableNote: string;
  /** A count that is a floor: the summary scan hit its bound. */
  metricAtLeast: string;
  metricsFloorNote: string;
  sla: Record<OpsSlaKey, string>;
  sort: Record<OpsSortKey, string>;
  filterSearchPlaceholder: string;
  filterSearchLabel: string;
  filterStatusLabel: string;
  filterSeverityLabel: string;
  filterCategoryLabel: string;
  filterOwnerLabel: string;
  filterSortLabel: string;
  filterSlaLabel: string;
  /** The lifecycle filter's options (2026-10-14). ALL is the default. */
  statusAll: string;
  statusUnresolved: string;
  /** The Enterprise roll-up, whose default IS still the unresolved set. */
  statusUnresolvedDefault: string;
  /** SUPPRESSED, named for what it means in the filter: silenced, still monitored. */
  statusSilencedOption: string;
  anySeverity: string;
  anySource: string;
  anyCommitment: string;
  ownerAnyone: string;
  ownerMe: string;
  ownerUnassigned: string;
  ownerYou: string;
  clearFilters: string;
  resultConditionOne: string;
  resultConditions: string;
  resultConditionsMore: string;
  resultSourceOne: string;
  resultSources: string;
  resultAllStatuses: string;
  /** Appended to a count that a filter narrowed, so it never reads as the workspace total. */
  resultFiltered: string;
  /** Appended to the grouped sections' count: it covers unresolved work only. */
  resultUnresolvedScope: string;
  viewToggleLabel: string;
  tableCaption: string;
  colSelect: string;
  colSeverity: string;
  colCondition: string;
  colOwner: string;
  colFirstSeen: string;
  colLatestActivity: string;
  colStatus: string;
  colActions: string;
  selectForBulk: string;
  rowActionsFor: string;
  openDetails: string;
  changeOwner: string;
  stopNotifyingAbout: string;
  observedInChecks: string;
  bulkRegionLabel: string;
  bulkSelectedOne: string;
  bulkSelectedMany: string;
  bulkClear: string;
  bulkAssignTo: string;
  bulkAssignPlaceholder: string;
  bulkMe: string;
  bulkCancelled: string;
  bulkReasonTooShort: string;
  savedViewsLabel: string;
  /** {name} — a saved view with filters this build no longer recognises. */
  savedViewPartlyApplied: string;
  saveView: string;
  loadingConditions: string;
  clearTitle: string;
  clearBody: string;
  clearEvidenceLink: string;
  clearOverviewLink: string;
  noMatchTitle: string;
  noMatchBody: string;
  resetFilters: string;
  /** A quiet line: nothing unresolved, resolved history is listed. Never a panel. */
  quietNoActive: string;
  /** One compact line for the grouped view when both active sections are empty. */
  sectionEmptyActive: string;
  unconfirmedTitle: string;
  unconfirmedBody: string;
  /** Empty, but the last check did not license "clear" (partial, stale, unreadable resolved count). */
  unconfirmedCheckBody: string;
  /** The last check is older than the freshness window (STALE). A compact notice, never a panel. */
  statusStaleTitle: string;
  /** {time} is the last complete check. */
  statusStaleBody: string;
  /** STALE, and that last check did not see every source. {time} is when it finished. */
  statusStaleIncompleteBody: string;
  /** No open conditions, and the last check did not license "clear": one compact line, never a panel. */
  notConfirmedLine: string;
  /** The user-facing names of the sources the last check could not see. {sources} */
  partialSourcesList: string;
  /** Announced when a check the reader asked for finished. */
  checkFinished: string;
  restrictedTitle: string;
  restricted: Record<OpsRestrictedKey, string>;
  degradedSummary: string;
  degradedBody: string;
  unavailableTitle: string;
  dismiss: string;
  close: string;
  refreshingNotice: string;
  preparingTitle: string;
  preparingBody: string;
  reconcilingNotice: string;
  checkAgain: string;
  /** The reconciliation (discovery-run) notices. */
  reconcile: {
    partialBoth: string;
    partialTruncated: string;
    partialFailed: string;
    partialBody: string;
    partialNonRetryable: string;
    stalledTitle: string;
    stalledBody: string;
    failedTitle: string;
    failedEarlier: string;
    failedDatabase: string;
    failedTimeout: string;
    failedSchema: string;
    failedPermission: string;
    failedGeneric: string;
  };
  resolveNoteRequiredHint: string;
  resolveNoteHelper: string;
  resolveNoteCounter: string;
  resolveNoteTooLong: string;
  suppressReasonTooShort: string;
  /** Refusal and failure copy, one sentence per distinct fact. */
  errors: {
    checkTemporary: string;
    checkDeployment: string;
    checkPermission: string;
    stillActiveTitle: string;
    stillActiveBody: string;
    activityUnknownTitle: string;
    activityUnknownBody: string;
    notResolvableTitle: string;
    notResolvableBody: string;
    stateChangedTitle: string;
    stateChangedBody: string;
    suppressionNotOffered: string;
    invalidAssignee: string;
    permission: string;
    notEligible: string;
    temporary: string;
    integrity: string;
    actionFailed: string;
    assignFailed: string;
    remediationFailed: string;
    bulkFailed: string;
    loadMoreFailed: string;
    savedViewFailed: string;
  };
  /** The Workspace Health page. */
  health: {
    title: string;
    breadcrumb: string;
    subtitleLead: string;
    subtitleTail: string;
    scopeLabel: string;
    noWorkspace: string;
    postureHeading: string;
    evaluating: string;
    state: Record<OpsHealthStateKey, string>;
    reason: Record<Exclude<OpsHealthStateKey, "UNKNOWN">, string>;
    unknownReason: Record<OpsUnknownReasonKey, string>;
    attempted: string;
    healthUnavailable: string;
    healthUnavailableNote: string;
    factUnresolved: string;
    factUntriaged: string;
    factLastActivity: string;
    noActivity: string;
    factEvaluated: string;
    severityCount: string;
    conditionsHeading: string;
    openQueue: string;
    alertsUnavailable: string;
    alertsUnavailableNote: string;
    alertsEmpty: string;
    alertsEmptyUnconfirmed: string;
    alertsIncomplete: string;
    colCategory: string;
    colLastSeen: string;
    colOccurrences: string;
    footnote: string;
  };
  /** The Enterprise roll-up on the organisation readiness page. */
  rollup: {
    title: string;
    unresolvedAcross: string;
    workspaceOne: string;
    workspaceMany: string;
    workspacesUnavailable: string;
    severityLine: string;
    incompleteLead: string;
    reasonNotReadable: string;
    reasonUnknown: string;
    reasonPartial: string;
    reasonTruncated: string;
    workspaceUnavailable: string;
    workspaceAtLeast: string;
    workspaceCounts: string;
    filterWorkspace: string;
    allWorkspaces: string;
    filterSeverity: string;
    filterStatus: string;
    any: string;
    incidentsError: string;
    cursorReset: string;
    loadMore: string;
    openIn: string;
    switchFailed: string;
  };
  /**
   * HOME'S OPERATIONS SUMMARY (2026-10-14). Only what has no canonical
   * counterpart elsewhere in this copy: a Home row's title is the source's
   * catalogue label, its area the category label, its severity the severity
   * vocabulary above and its status reason `health.unknownReason`.
   */
  home: {
    heading: string;
    checkingTitle: string;
    checkingBody: string;
    clearTitle: string;
    clearBody: string;
    /** The all-clear was refused and Operations is tracking conditions Home does not list. */
    unresolvedTitle: string;
    unresolvedBody: string;
    /** The all-clear was refused for a reason in `health.unknownReason`. */
    unconfirmedTitle: string;
    /** {area} is the category label, {count} the condition count phrase. */
    rowSummary: string;
    platformAdvisoryTitle: string;
    platformAdvisoryBody: string;
    platformAdvisoryAction: string;
    unrecognisedBody: string;
    unrecognisedAction: string;
    /** Rows beyond the top three. {n} */
    moreOne: string;
    moreMany: string;
  };
};

export type OperationsCopy = OperationsBaseCopy & OperationsVocabularyCopy & OperationsDetailCopy;

const OPERATIONS_VOCAB_EN: OperationsVocabularyCopy = {
  severity: {
    CRITICAL: { label: "Critical", explanation: "Records or delivery are affected now." },
    HIGH: { label: "High", explanation: "Needs an operator before it becomes critical." },
    WARNING: { label: "Warning", explanation: "Worth attention; nothing is blocked yet." },
    INFO: { label: "Info", explanation: "Recorded for context, no action expected." },
  },
  status: {
    OPEN: { label: "Open", explanation: "Nobody has taken this on yet." },
    ACKNOWLEDGED: {
      label: "Acknowledged",
      explanation:
        "An operator has seen this and taken it on. It does not mean the underlying problem is fixed.",
    },
    RESOLVED: {
      label: "Resolved",
      explanation: "Closed. If the same condition happens again it reopens with its history intact.",
    },
    SUPPRESSED: {
      label: "Suppressed",
      explanation:
        "This workspace decided to stop being told about it. It is still unresolved: repeat occurrences are recorded, and it resolves on its own when the source recovers.",
    },
  },
  category: {
    UPLOAD: "Capture and upload",
    REPORT: "Report generation",
    PACKAGE: "Verification packages",
    WEBHOOK: "Webhook delivery",
    COMMUNICATIONS: "Communications",
    IDENTITY_SECURITY: "Identity and access",
    GOVERNANCE: "Governance",
    STORAGE: "Storage",
    AI: "AI processing",
    INTEGRATION: "Integrations",
    DATABASE: "Database",
    WORKER: "Background processing",
    RECONCILIATION: "Reconciliation",
    EVIDENCE_INTEGRITY: "Evidence integrity",
  },
  metrics: {
    open: { label: "Unresolved", note: "Open, acknowledged or suppressed." },
    critical: { label: "Critical", note: "Unresolved and affecting records now." },
    high: { label: "High", note: "Unresolved; needs an operator soon." },
    warning: { label: "Warning", note: "Unresolved; worth attention, nothing is blocked yet." },
    slaBreached: { label: "Overdue", note: "Unresolved and past the time this workspace committed to." },
    slaAtRisk: { label: "Due soon", note: "Unresolved and approaching the committed time." },
    resolved: { label: "Resolved · all time", note: "Conditions currently closed in this workspace." },
    assignedToMe: { label: "Assigned to me", note: "Unresolved, and you own these." },
    unassigned: { label: "Unassigned", note: "Unresolved and waiting for an owner." },
  },
  metricsHeading: "Queue summary",
  metricsOverlapNote:
    "A condition can be counted by more than one card. These are filters, not a breakdown.",
  metricUnavailable: "Unavailable",
  metricsUnavailableNote:
    "The queue summary could not be read, so these counts are unknown — not zero. The conditions below are read separately.",
  metricAtLeast: "at least {n}",
  metricsFloorNote:
    "This workspace has more unresolved conditions than one summary read covers, so these counts are minimums.",
  sla: {
    BREACHED: "Overdue",
    AT_RISK: "Due soon",
    ON_TRACK: "On time",
    ACKNOWLEDGED: "Owned",
    RESOLVED: "Resolved",
    UNTRACKED_LEGACY: "No SLA recorded",
    NOT_APPLICABLE: "No SLA applies",
  },
  sort: {
    recent: "Most recent activity",
    severity: "Most severe first",
    oldest: "Oldest first",
    occurrences: "Most source observations",
  },
  filterSearchPlaceholder: "Search conditions",
  filterSearchLabel: "Search operational conditions",
  filterStatusLabel: "Filter by lifecycle status",
  filterSeverityLabel: "Filter by severity",
  filterCategoryLabel: "Filter by the part of the product that produced the condition",
  filterOwnerLabel: "Filter by who owns the condition",
  filterSortLabel: "Sort conditions",
  filterSlaLabel: "Filter by time commitment",
  statusAll: "All",
  statusUnresolved: "Unresolved",
  statusUnresolvedDefault: "Unresolved (default)",
  statusSilencedOption: "Silenced (monitoring)",
  anySeverity: "Any severity",
  anySource: "Any source",
  anyCommitment: "Any commitment",
  ownerAnyone: "Anyone",
  ownerMe: "Assigned to me",
  ownerUnassigned: "Unassigned",
  ownerYou: "You",
  clearFilters: "Clear filters",
  resultConditionOne: "1 condition",
  resultConditions: "{n} conditions",
  resultConditionsMore: "{n}+ conditions",
  resultSourceOne: "1 source",
  resultSources: "{n} sources",
  resultAllStatuses: "all statuses",
  resultFiltered: "filtered",
  resultUnresolvedScope: "unresolved",
  viewToggleLabel: "How to show the conditions",
  tableCaption: "Operational conditions in this workspace",
  colSelect: "Select",
  colSeverity: "Severity",
  colCondition: "Condition",
  colOwner: "Owner",
  colFirstSeen: "First seen",
  colLatestActivity: "Latest activity",
  colStatus: "Status",
  colActions: "Actions",
  selectForBulk: "Select {title} for a bulk action",
  rowActionsFor: "Actions for {title}",
  openDetails: "Open details",
  changeOwner: "Change owner",
  stopNotifyingAbout: "Stop notifying about this",
  observedInChecks: "Occurred {n} times",
  bulkRegionLabel: "Actions for the selected conditions",
  bulkSelectedOne: "1 condition selected",
  bulkSelectedMany: "{n} conditions selected",
  bulkClear: "Clear selection",
  bulkAssignTo: "Assign the selected conditions to",
  bulkAssignPlaceholder: "Assign to…",
  bulkMe: "Me",
  bulkCancelled: "Nothing was changed — verification was cancelled.",
  bulkReasonTooShort: "Write a reason of at least 3 characters first.",
  savedViewsLabel: "Views",
  savedViewPartlyApplied: "Some filters in \u201c{name}\u201d are no longer recognised and were not applied. Save the view again to update it.",
  saveView: "Save this view",
  loadingConditions: "Loading operational conditions…",
  clearTitle: "Workspace operations are clear",
  clearBody: "No operational conditions have been recorded in this workspace.",
  clearEvidenceLink: "Evidence library",
  clearOverviewLink: "Workspace overview",
  noMatchTitle: "No conditions match these filters.",
  noMatchBody: "Reset the filters to see every condition in this workspace.",
  resetFilters: "Reset filters",
  quietNoActive: "Nothing needs action right now. Resolved history is listed below.",
  sectionEmptyActive: "Nothing needs action or is being monitored right now.",
  unconfirmedTitle: "No conditions were returned, but this workspace's status is unconfirmed",
  unconfirmedBody:
    "The queue summary could not be read, so this is not an all-clear. Refresh to check again.",
  unconfirmedCheckBody:
    "The last check did not confirm that this workspace is clear, so this is not an all-clear. Refresh to check again.",
  statusStaleTitle: "Status may be out of date.",
  statusStaleBody: "Last complete check: {time}.",
  statusStaleIncompleteBody: "The last check finished {time} and did not see every source.",
  notConfirmedLine: "No open conditions were returned, but the last check did not confirm this workspace.",
  partialSourcesList: "Not checked: {sources}.",
  checkFinished: "Check finished.",
  restrictedTitle: "Operations isn't available for this workspace",
  restricted: {
    not_included:
      "Operations is available to workspaces that produce operational conditions, or that more than one person shares. This workspace does neither right now, so there is no shared triage queue to show.",
    no_workspace: "No workspace is selected yet. Choose a workspace to see its operational conditions.",
    context_mismatch: "This workspace couldn't be confirmed. Reload the page, or switch workspace again.",
    account_not_active:
      "This account is suspended, so operational work can't be shown or acted on. Contact a workspace owner.",
    no_envelope:
      "Your access for this workspace hasn't been confirmed. Reload the page, or ask a workspace owner to check your role.",
  },
  degradedSummary: "The queue summary could not be loaded.",
  degradedBody: "Anything shown below may be incomplete.",
  unavailableTitle: "Operational conditions are temporarily unavailable",
  dismiss: "Dismiss",
  close: "Close",
  refreshingNotice: "Refreshing…",
  preparingTitle: "Preparing workspace operations",
  preparingBody:
    "This workspace hasn't been checked for operational conditions yet. The first check is running now — this page will update when it finishes.",
  reconcilingNotice: "Refreshing operational conditions…",
  checkAgain: "Check again",
  reconcile: {
    partialBoth: "Some checks failed and others returned more than they could read",
    partialTruncated: "Some checks returned more than they could read in one pass",
    partialFailed: "Some checks could not be completed",
    partialBody:
      "The conditions below are what could be found, not necessarily all of them. This workspace can't be reported as clear until a complete check succeeds.",
    partialNonRetryable:
      "Checking again won't change this — the app and its data store don't currently match, so the same checks will fail until that is corrected. Contact whoever manages this deployment.",
    stalledTitle: "The last check didn't finish.",
    stalledBody:
      "It started but stopped before completing, so anything below may be out of date. A new check can be started now.",
    failedTitle: "The last check for operational conditions failed.",
    failedEarlier: "Anything below is from an earlier check and may be out of date.",
    failedDatabase: "The workspace's data couldn't be reached.",
    failedTimeout: "The check took too long and was stopped.",
    failedSchema:
      "This version of the app and its data store don't currently match, so the check can't run at all. Checking again won't change that — it needs whoever manages this deployment.",
    failedPermission:
      "The check wasn't allowed to read what it needs. Checking again won't change that — it needs whoever manages this deployment.",
    failedGeneric: "The check couldn't be completed.",
  },
  resolveNoteRequiredHint: "Write a resolution note to enable Resolve.",
  resolveNoteHelper: "Add a short conclusion so future reviewers know why this condition was closed.",
  resolveNoteCounter: "{n} of {max} characters",
  resolveNoteTooLong: "Shorten the note to {max} characters or fewer.",
  suppressReasonTooShort: "Write a reason of at least 3 characters to enable this.",
  errors: {
    checkTemporary: "Couldn't start a new check. Try again shortly.",
    checkDeployment:
      "This check can't run right now. The app and its data store don't currently match, so a new check would fail the same way. Contact whoever manages this deployment.",
    checkPermission:
      "You don't have permission to start a new check in this workspace. Ask a workspace owner to check your role.",
    stillActiveTitle: "Condition is still active",
    stillActiveBody:
      "This condition is still being reported by its source. Complete the required remediation, or suppress it with a recorded reason if notifications should stop.",
    activityUnknownTitle: "Condition status could not be verified",
    activityUnknownBody:
      "PROOVRA could not confirm that the underlying condition has recovered. No status was changed. Check again after the source becomes available.",
    notResolvableTitle: "This condition cannot be resolved here",
    notResolvableBody:
      "This condition is owned by the surface that reported it and closes when that surface recovers. You can still acknowledge it, assign it, or suppress it with a recorded reason.",
    stateChangedTitle: "This condition changed",
    stateChangedBody:
      "It changed while your action was being applied, so nothing was written. The latest state is shown now — check it before acting again.",
    suppressionNotOffered: "Stopping notifications isn't offered for this condition.",
    invalidAssignee: "That person can't own conditions in this workspace. Choose someone with an Operations role.",
    permission: "You don't have permission to do that in this workspace.",
    notEligible: "This action isn't available for this condition on this workspace's plan or in its current state.",
    temporary: "That couldn't be completed right now. Try again shortly.",
    integrity:
      "This record has a permanent integrity problem, so this action can't succeed. Nothing was changed.",
    actionFailed: "That action could not be applied.",
    assignFailed: "Could not change who owns this.",
    remediationFailed: "That action could not be started.",
    bulkFailed: "That bulk action could not be applied.",
    loadMoreFailed: "Could not load more conditions.",
    savedViewFailed: "That view could not be saved.",
  },
  health: {
    title: "Workspace health",
    breadcrumb: "Health",
    subtitleLead: "Unresolved operational conditions recorded against",
    subtitleTail: "Every figure below is a record in this workspace — none of it is platform runtime.",
    scopeLabel: "Scope: Workspace",
    noWorkspace:
      "No workspace is currently selected. Workspace health describes one workspace at a time.",
    postureHeading: "Current posture",
    evaluating: "Evaluating…",
    state: {
      CRITICAL: "Critical",
      DEGRADED: "Degraded",
      ATTENTION: "Needs attention",
      HEALTHY: "Healthy",
      UNKNOWN: "Unknown",
    },
    reason: {
      CRITICAL: "At least one critical condition is unresolved in this workspace.",
      DEGRADED: "At least one high-severity condition is unresolved in this workspace.",
      ATTENTION: "Unresolved conditions remain in this workspace, none of them critical or high.",
      HEALTHY: "A complete, recent check found no unresolved conditions in this workspace.",
    },
    unknownReason: {
      NEVER_RUN: "This workspace hasn't been checked for operational conditions yet, so its health is unknown.",
      RUNNING: "A check is running now. Health is unknown until it finishes.",
      STALE: "The last complete check is too old to describe this workspace now.",
      FAILED: "The last check failed, so its health can't be confirmed.",
      STALLED: "The last check started but didn't finish, so its health can't be confirmed.",
      PARTIAL_SOURCES: "The last check couldn't read every source, so its health can't be confirmed.",
      TRUNCATED_SOURCE: "The last check couldn't read everything one source returned, so its health can't be confirmed.",
      INCIDENT_READ_INCOMPLETE: "The conditions couldn't be read in full, so its health can't be confirmed.",
      DEFAULT: "This workspace's health can't be confirmed right now.",
    },
    attempted: "Attempted {time}.",
    healthUnavailable: "Workspace health could not be evaluated.",
    healthUnavailableNote:
      "This is not a statement that the workspace is healthy — the evaluation did not complete.",
    factUnresolved: "Unresolved (open, acknowledged or suppressed)",
    factUntriaged: "Not yet acknowledged",
    factLastActivity: "Last condition activity",
    noActivity: "No activity recorded",
    factEvaluated: "Evaluated",
    severityCount: "{n} unresolved",
    conditionsHeading: "Unresolved conditions",
    openQueue: "Open the conditions queue",
    alertsUnavailable: "Workspace conditions could not be listed.",
    alertsUnavailableNote:
      "The list below is not empty because there is nothing to show; it is empty because it could not be read.",
    alertsEmpty: "No unresolved conditions are recorded against this workspace as of {time}.",
    alertsEmptyUnconfirmed:
      "No unresolved conditions are recorded, but this workspace hasn't been fully checked, so this is not an all-clear.",
    alertsIncomplete:
      "Showing the {shown} most severe of {total} unresolved conditions. Open the conditions queue to see them all.",
    colCategory: "Category",
    colLastSeen: "Last seen",
    colOccurrences: "Occurrences",
    footnote:
      "Platform runtime — process counters, queue depth, worker heartbeat and dependency probes — is not shown here. It is identical for every workspace on the instance and is administered by PROOVRA platform staff.",
  },
  rollup: {
    title: "Operations across this organization",
    unresolvedAcross: "{n} unresolved across {workspaces}",
    workspaceOne: "1 workspace",
    workspaceMany: "{n} workspaces",
    workspacesUnavailable: "{n} unavailable",
    severityLine: "{critical} critical · {high} high · {unassigned} unassigned",
    incompleteLead: "These totals are incomplete:",
    reasonNotReadable: "{n} not readable by you",
    reasonUnknown: "{n} could not be read",
    reasonPartial: "{n} counted as a minimum",
    reasonTruncated: "the workspace list was cut off",
    workspaceUnavailable: "Unavailable — this workspace's summary could not be read",
    workspaceAtLeast: "at least {n} unresolved · {critical} critical · {high} high",
    workspaceCounts: "{n} unresolved · {critical} critical · {high} high",
    filterWorkspace: "Workspace",
    allWorkspaces: "All readable workspaces",
    filterSeverity: "Severity",
    filterStatus: "Status",
    any: "Any",
    incidentsError: "The conditions across this organization could not be loaded.",
    cursorReset: "The list changed while you were paging, so it was reloaded from the start.",
    loadMore: "Load more",
    openIn: "Open in {workspace}",
    switchFailed: "Couldn't switch to that workspace. Try again.",
  },
  home: {
    heading: "What needs attention",
    checkingTitle: "Checking…",
    checkingBody: "Reading this workspace's operational status.",
    clearTitle: "All clear",
    clearBody: "No workspace priorities need attention right now.",
    unresolvedTitle: "Open operational conditions",
    unresolvedBody: "Operations is tracking conditions that aren't listed here. Open Operations to see them.",
    unconfirmedTitle: "Operations status not confirmed",
    rowSummary: "{area} · {count}",
    platformAdvisoryTitle: "A platform service is degraded",
    platformAdvisoryBody: "Part of our infrastructure is not running normally. Your evidence and its integrity records are unaffected.",
    platformAdvisoryAction: "No action needed here — we are working on it.",
    unrecognisedBody: "Operations is reporting something this version of the app does not know how to describe yet.",
    unrecognisedAction: "Open Operations to see it in full, or reload to pick up the latest version.",
    moreOne: "+{n} lower-priority item tracked",
    moreMany: "+{n} lower-priority items tracked",
  },
};

const OPERATIONS_VOCAB_DE: OperationsVocabularyCopy = {
  severity: {
    CRITICAL: { label: "Kritisch", explanation: "Datensätze oder Zustellung sind jetzt betroffen." },
    HIGH: { label: "Hoch", explanation: "Braucht einen Operator, bevor es kritisch wird." },
    WARNING: { label: "Warnung", explanation: "Beachtenswert; noch ist nichts blockiert." },
    INFO: { label: "Info", explanation: "Zur Information erfasst, keine Aktion erwartet." },
  },
  status: {
    OPEN: { label: "Offen", explanation: "Niemand hat sich dessen bisher angenommen." },
    ACKNOWLEDGED: {
      label: "Bestätigt",
      explanation:
        "Ein Operator hat dies gesehen und übernommen. Das heißt nicht, dass das zugrunde liegende Problem behoben ist.",
    },
    RESOLVED: {
      label: "Behoben",
      explanation:
        "Geschlossen. Tritt derselbe Zustand erneut auf, wird er mit vollständigem Verlauf wieder geöffnet.",
    },
    SUPPRESSED: {
      label: "Stummgeschaltet",
      explanation:
        "Dieser Arbeitsbereich hat entschieden, nicht mehr benachrichtigt zu werden. Der Zustand ist weiterhin ungelöst: Wiederholungen werden erfasst, und er wird automatisch behoben, sobald sich die Quelle erholt.",
    },
  },
  category: {
    UPLOAD: "Erfassung und Upload",
    REPORT: "Berichterstellung",
    PACKAGE: "Verifizierungspakete",
    WEBHOOK: "Webhook-Zustellung",
    COMMUNICATIONS: "Kommunikation",
    IDENTITY_SECURITY: "Identität und Zugriff",
    GOVERNANCE: "Governance",
    STORAGE: "Speicher",
    AI: "KI-Verarbeitung",
    INTEGRATION: "Integrationen",
    DATABASE: "Datenbank",
    WORKER: "Hintergrundverarbeitung",
    RECONCILIATION: "Abgleich",
    EVIDENCE_INTEGRITY: "Beweisintegrität",
  },
  metrics: {
    open: { label: "Ungelöst", note: "Offen, bestätigt oder stummgeschaltet." },
    critical: { label: "Kritisch", note: "Ungelöst und betrifft jetzt Datensätze." },
    high: { label: "Hoch", note: "Ungelöst; braucht bald einen Operator." },
    warning: { label: "Warnung", note: "Ungelöst; beachtenswert, noch ist nichts blockiert." },
    slaBreached: { label: "Überfällig", note: "Ungelöst und über der zugesagten Zeit dieses Arbeitsbereichs." },
    slaAtRisk: { label: "Bald fällig", note: "Ungelöst und nahe an der zugesagten Zeit." },
    resolved: { label: "Behoben · gesamt", note: "Derzeit geschlossene Zustände in diesem Arbeitsbereich." },
    assignedToMe: { label: "Mir zugewiesen", note: "Ungelöst, und Sie sind zuständig." },
    unassigned: { label: "Nicht zugewiesen", note: "Ungelöst und ohne zuständige Person." },
  },
  metricsHeading: "Übersicht der Warteschlange",
  metricsOverlapNote:
    "Ein Zustand kann von mehreren Karten gezählt werden. Dies sind Filter, keine Aufschlüsselung.",
  metricUnavailable: "Nicht verfügbar",
  metricsUnavailableNote:
    "Die Übersicht konnte nicht gelesen werden, daher sind diese Zahlen unbekannt – nicht null. Die Zustände unten werden separat gelesen.",
  metricAtLeast: "mindestens {n}",
  metricsFloorNote:
    "Dieser Arbeitsbereich hat mehr ungelöste Zustände, als ein einzelner Lesevorgang erfasst; diese Zahlen sind daher Mindestwerte.",
  sla: {
    BREACHED: "Überfällig",
    AT_RISK: "Bald fällig",
    ON_TRACK: "Im Zeitplan",
    ACKNOWLEDGED: "Übernommen",
    RESOLVED: "Behoben",
    UNTRACKED_LEGACY: "Kein SLA erfasst",
    NOT_APPLICABLE: "Kein SLA anwendbar",
  },
  sort: {
    recent: "Neueste Aktivität",
    severity: "Schwerwiegendste zuerst",
    oldest: "Älteste zuerst",
    occurrences: "Meiste Quellbeobachtungen",
  },
  filterSearchPlaceholder: "Zustände durchsuchen",
  filterSearchLabel: "Betriebliche Zustände durchsuchen",
  filterStatusLabel: "Nach Lebenszyklusstatus filtern",
  filterSeverityLabel: "Nach Schweregrad filtern",
  filterCategoryLabel: "Nach dem Produktbereich filtern, der den Zustand erzeugt hat",
  filterOwnerLabel: "Nach zuständiger Person filtern",
  filterSortLabel: "Zustände sortieren",
  filterSlaLabel: "Nach Zeitzusage filtern",
  statusAll: "Alle",
  statusUnresolved: "Ungelöst",
  statusUnresolvedDefault: "Ungelöst (Standard)",
  statusSilencedOption: "Stummgeschaltet (Beobachtung)",
  anySeverity: "Jeder Schweregrad",
  anySource: "Jede Quelle",
  anyCommitment: "Jede Zusage",
  ownerAnyone: "Alle",
  ownerMe: "Mir zugewiesen",
  ownerUnassigned: "Nicht zugewiesen",
  ownerYou: "Sie",
  clearFilters: "Filter zurücksetzen",
  resultConditionOne: "1 Zustand",
  resultConditions: "{n} Zustände",
  resultConditionsMore: "{n}+ Zustände",
  resultSourceOne: "1 Quelle",
  resultSources: "{n} Quellen",
  resultAllStatuses: "alle Status",
  resultFiltered: "gefiltert",
  resultUnresolvedScope: "ungelöst",
  viewToggleLabel: "Darstellung der Zustände",
  tableCaption: "Betriebliche Zustände in diesem Arbeitsbereich",
  colSelect: "Auswählen",
  colSeverity: "Schweregrad",
  colCondition: "Zustand",
  colOwner: "Zuständig",
  colFirstSeen: "Zuerst gesehen",
  colLatestActivity: "Letzte Aktivität",
  colStatus: "Status",
  colActions: "Aktionen",
  selectForBulk: "{title} für eine Sammelaktion auswählen",
  rowActionsFor: "Aktionen für {title}",
  openDetails: "Details öffnen",
  changeOwner: "Zuständigkeit ändern",
  stopNotifyingAbout: "Benachrichtigungen dazu stoppen",
  observedInChecks: "{n}-mal aufgetreten",
  bulkRegionLabel: "Aktionen für die ausgewählten Zustände",
  bulkSelectedOne: "1 Zustand ausgewählt",
  bulkSelectedMany: "{n} Zustände ausgewählt",
  bulkClear: "Auswahl aufheben",
  bulkAssignTo: "Ausgewählte Zustände zuweisen an",
  bulkAssignPlaceholder: "Zuweisen an…",
  bulkMe: "Mich",
  bulkCancelled: "Nichts wurde geändert – die Verifizierung wurde abgebrochen.",
  bulkReasonTooShort: "Geben Sie zuerst eine Begründung mit mindestens 3 Zeichen ein.",
  savedViewsLabel: "Ansichten",
  savedViewPartlyApplied: "Einige Filter in \u201e{name}\u201c werden nicht mehr erkannt und wurden nicht angewendet. Speichern Sie die Ansicht erneut, um sie zu aktualisieren.",
  saveView: "Diese Ansicht speichern",
  loadingConditions: "Betriebliche Zustände werden geladen…",
  clearTitle: "Im Arbeitsbereich ist alles in Ordnung",
  clearBody: "In diesem Arbeitsbereich wurden keine betrieblichen Zustände erfasst.",
  clearEvidenceLink: "Beweisbibliothek",
  clearOverviewLink: "Arbeitsbereichsübersicht",
  noMatchTitle: "Keine Zustände entsprechen diesen Filtern.",
  noMatchBody: "Setzen Sie die Filter zurück, um alle Zustände in diesem Arbeitsbereich zu sehen.",
  resetFilters: "Filter zurücksetzen",
  quietNoActive: "Derzeit ist nichts zu tun. Der Verlauf behobener Zustände steht unten.",
  sectionEmptyActive: "Derzeit ist nichts zu tun und nichts wird beobachtet.",
  unconfirmedTitle: "Es wurden keine Zustände zurückgegeben, aber der Status dieses Arbeitsbereichs ist unbestätigt",
  unconfirmedBody:
    "Die Übersicht konnte nicht gelesen werden, daher ist dies keine Entwarnung. Aktualisieren Sie, um erneut zu prüfen.",
  unconfirmedCheckBody:
    "Die letzte Prüfung hat nicht bestätigt, dass dieser Arbeitsbereich ohne Befund ist, daher ist dies keine Entwarnung. Aktualisieren Sie, um erneut zu prüfen.",
  statusStaleTitle: "Der Status ist möglicherweise veraltet.",
  statusStaleBody: "Letzte vollständige Prüfung: {time}.",
  statusStaleIncompleteBody: "Die letzte Prüfung endete {time} und hat nicht alle Quellen erfasst.",
  notConfirmedLine: "Es wurden keine offenen Zustände zurückgegeben, aber die letzte Prüfung hat diesen Arbeitsbereich nicht bestätigt.",
  partialSourcesList: "Nicht geprüft: {sources}.",
  checkFinished: "Prüfung abgeschlossen.",
  restrictedTitle: "Betrieb ist für diesen Arbeitsbereich nicht verfügbar",
  restricted: {
    not_included:
      "Betrieb steht Arbeitsbereichen zur Verfügung, die betriebliche Zustände erzeugen oder von mehreren Personen geteilt werden. Dieser Arbeitsbereich tut derzeit beides nicht, daher gibt es keine gemeinsame Warteschlange.",
    no_workspace: "Noch kein Arbeitsbereich ausgewählt. Wählen Sie einen Arbeitsbereich, um seine betrieblichen Zustände zu sehen.",
    context_mismatch:
      "Dieser Arbeitsbereich konnte nicht bestätigt werden. Laden Sie die Seite neu oder wechseln Sie erneut den Arbeitsbereich.",
    account_not_active:
      "Dieses Konto ist gesperrt, daher kann betriebliche Arbeit weder angezeigt noch bearbeitet werden. Wenden Sie sich an eine Arbeitsbereichsinhaberin oder einen -inhaber.",
    no_envelope:
      "Ihr Zugriff auf diesen Arbeitsbereich wurde noch nicht bestätigt. Laden Sie die Seite neu oder bitten Sie die Inhaberin oder den Inhaber, Ihre Rolle zu prüfen.",
  },
  degradedSummary: "Die Übersicht der Warteschlange konnte nicht geladen werden.",
  degradedBody: "Alles unten Angezeigte kann unvollständig sein.",
  unavailableTitle: "Betriebliche Zustände sind vorübergehend nicht verfügbar",
  dismiss: "Ausblenden",
  close: "Schließen",
  refreshingNotice: "Wird aktualisiert…",
  preparingTitle: "Betrieb des Arbeitsbereichs wird vorbereitet",
  preparingBody:
    "Dieser Arbeitsbereich wurde noch nicht auf betriebliche Zustände geprüft. Die erste Prüfung läuft gerade – diese Seite wird aktualisiert, sobald sie abgeschlossen ist.",
  reconcilingNotice: "Betriebliche Zustände werden aktualisiert…",
  checkAgain: "Erneut prüfen",
  reconcile: {
    partialBoth: "Einige Prüfungen sind fehlgeschlagen, andere lieferten mehr, als gelesen werden konnte",
    partialTruncated: "Einige Prüfungen lieferten mehr, als in einem Durchgang gelesen werden konnte",
    partialFailed: "Einige Prüfungen konnten nicht abgeschlossen werden",
    partialBody:
      "Die Zustände unten sind das, was gefunden werden konnte – nicht unbedingt alle. Dieser Arbeitsbereich kann erst als in Ordnung gemeldet werden, wenn eine vollständige Prüfung gelingt.",
    partialNonRetryable:
      "Eine erneute Prüfung ändert daran nichts – App und Datenspeicher passen derzeit nicht zusammen, daher schlagen dieselben Prüfungen fehl, bis das behoben ist. Wenden Sie sich an die Verantwortlichen dieser Installation.",
    stalledTitle: "Die letzte Prüfung wurde nicht abgeschlossen.",
    stalledBody:
      "Sie wurde gestartet, aber vor dem Abschluss beendet, daher kann alles unten veraltet sein. Eine neue Prüfung kann jetzt gestartet werden.",
    failedTitle: "Die letzte Prüfung auf betriebliche Zustände ist fehlgeschlagen.",
    failedEarlier: "Alles unten stammt aus einer früheren Prüfung und kann veraltet sein.",
    failedDatabase: "Die Daten des Arbeitsbereichs waren nicht erreichbar.",
    failedTimeout: "Die Prüfung dauerte zu lange und wurde abgebrochen.",
    failedSchema:
      "Diese App-Version und ihr Datenspeicher passen derzeit nicht zusammen, daher kann die Prüfung gar nicht laufen. Eine erneute Prüfung ändert das nicht – zuständig sind die Verantwortlichen dieser Installation.",
    failedPermission:
      "Die Prüfung durfte nicht lesen, was sie braucht. Eine erneute Prüfung ändert das nicht – zuständig sind die Verantwortlichen dieser Installation.",
    failedGeneric: "Die Prüfung konnte nicht abgeschlossen werden.",
  },
  resolveNoteRequiredHint: "Schreiben Sie eine Abschlussnotiz, um „Beheben“ zu aktivieren.",
  resolveNoteHelper: "Fügen Sie ein kurzes Fazit hinzu, damit spätere Prüfer wissen, warum dieser Zustand geschlossen wurde.",
  resolveNoteCounter: "{n} von {max} Zeichen",
  resolveNoteTooLong: "Kürzen Sie die Notiz auf höchstens {max} Zeichen.",
  suppressReasonTooShort: "Schreiben Sie eine Begründung mit mindestens 3 Zeichen, um dies zu aktivieren.",
  errors: {
    checkTemporary: "Eine neue Prüfung konnte nicht gestartet werden. Versuchen Sie es in Kürze erneut.",
    checkDeployment:
      "Diese Prüfung kann derzeit nicht laufen. Die App und ihr Datenspeicher passen gerade nicht zusammen, daher würde eine neue Prüfung genauso scheitern. Wenden Sie sich an die Verantwortlichen dieser Installation.",
    checkPermission:
      "Sie dürfen in diesem Arbeitsbereich keine neue Prüfung starten. Bitten Sie die Inhaberin oder den Inhaber, Ihre Rolle zu prüfen.",
    stillActiveTitle: "Zustand ist weiterhin aktiv",
    stillActiveBody:
      "Dieser Zustand wird von seiner Quelle weiterhin gemeldet. Führen Sie die erforderliche Behebung durch oder schalten Sie ihn mit dokumentierter Begründung stumm, wenn die Benachrichtigungen enden sollen.",
    activityUnknownTitle: "Status des Zustands konnte nicht geprüft werden",
    activityUnknownBody:
      "PROOVRA konnte nicht bestätigen, dass sich der zugrunde liegende Zustand erholt hat. Kein Status wurde geändert. Prüfen Sie erneut, sobald die Quelle verfügbar ist.",
    notResolvableTitle: "Dieser Zustand kann hier nicht behoben werden",
    notResolvableBody:
      "Dieser Zustand gehört zu dem Bereich, der ihn gemeldet hat, und wird geschlossen, wenn sich dieser erholt. Sie können ihn dennoch bestätigen, zuweisen oder mit dokumentierter Begründung stummschalten.",
    stateChangedTitle: "Dieser Zustand hat sich geändert",
    stateChangedBody:
      "Er hat sich geändert, während Ihre Aktion angewendet wurde, daher wurde nichts gespeichert. Der aktuelle Stand wird jetzt angezeigt – prüfen Sie ihn, bevor Sie erneut handeln.",
    suppressionNotOffered: "Das Stoppen von Benachrichtigungen wird für diesen Zustand nicht angeboten.",
    invalidAssignee:
      "Diese Person kann in diesem Arbeitsbereich keine Zustände übernehmen. Wählen Sie jemanden mit einer Betriebsrolle.",
    permission: "Sie haben in diesem Arbeitsbereich keine Berechtigung dafür.",
    notEligible:
      "Diese Aktion ist für diesen Zustand im Tarif dieses Arbeitsbereichs oder in seinem aktuellen Zustand nicht verfügbar.",
    temporary: "Das konnte gerade nicht abgeschlossen werden. Versuchen Sie es in Kürze erneut.",
    integrity:
      "Dieser Datensatz hat ein dauerhaftes Integritätsproblem, daher kann diese Aktion nicht gelingen. Nichts wurde geändert.",
    actionFailed: "Diese Aktion konnte nicht angewendet werden.",
    assignFailed: "Die Zuständigkeit konnte nicht geändert werden.",
    remediationFailed: "Diese Aktion konnte nicht gestartet werden.",
    bulkFailed: "Diese Sammelaktion konnte nicht angewendet werden.",
    loadMoreFailed: "Weitere Zustände konnten nicht geladen werden.",
    savedViewFailed: "Diese Ansicht konnte nicht gespeichert werden.",
  },
  health: {
    title: "Zustand des Arbeitsbereichs",
    breadcrumb: "Zustand",
    subtitleLead: "Ungelöste betriebliche Zustände, erfasst für",
    subtitleTail: "Jede Zahl unten ist ein Datensatz in diesem Arbeitsbereich – nichts davon ist Plattform-Laufzeit.",
    scopeLabel: "Bereich: Arbeitsbereich",
    noWorkspace:
      "Derzeit ist kein Arbeitsbereich ausgewählt. Der Zustand beschreibt jeweils einen Arbeitsbereich.",
    postureHeading: "Aktuelle Lage",
    evaluating: "Wird ausgewertet…",
    state: {
      CRITICAL: "Kritisch",
      DEGRADED: "Beeinträchtigt",
      ATTENTION: "Beachtung nötig",
      HEALTHY: "In Ordnung",
      UNKNOWN: "Unbekannt",
    },
    reason: {
      CRITICAL: "Mindestens ein kritischer Zustand ist in diesem Arbeitsbereich ungelöst.",
      DEGRADED: "Mindestens ein Zustand mit hohem Schweregrad ist in diesem Arbeitsbereich ungelöst.",
      ATTENTION: "In diesem Arbeitsbereich bestehen ungelöste Zustände, keiner davon kritisch oder hoch.",
      HEALTHY: "Eine vollständige, aktuelle Prüfung hat in diesem Arbeitsbereich keine ungelösten Zustände gefunden.",
    },
    unknownReason: {
      NEVER_RUN: "Dieser Arbeitsbereich wurde noch nicht auf betriebliche Zustände geprüft, daher ist sein Zustand unbekannt.",
      RUNNING: "Gerade läuft eine Prüfung. Der Zustand ist unbekannt, bis sie abgeschlossen ist.",
      STALE: "Die letzte vollständige Prüfung ist zu alt, um diesen Arbeitsbereich jetzt zu beschreiben.",
      FAILED: "Die letzte Prüfung ist fehlgeschlagen, daher kann der Zustand nicht bestätigt werden.",
      STALLED: "Die letzte Prüfung wurde begonnen, aber nicht abgeschlossen, daher kann der Zustand nicht bestätigt werden.",
      PARTIAL_SOURCES: "Die letzte Prüfung konnte nicht jede Quelle lesen, daher kann der Zustand nicht bestätigt werden.",
      TRUNCATED_SOURCE:
        "Die letzte Prüfung konnte nicht alles lesen, was eine Quelle geliefert hat, daher kann der Zustand nicht bestätigt werden.",
      INCIDENT_READ_INCOMPLETE:
        "Die Zustände konnten nicht vollständig gelesen werden, daher kann der Zustand nicht bestätigt werden.",
      DEFAULT: "Der Zustand dieses Arbeitsbereichs kann derzeit nicht bestätigt werden.",
    },
    attempted: "Versucht um {time}.",
    healthUnavailable: "Der Zustand des Arbeitsbereichs konnte nicht ausgewertet werden.",
    healthUnavailableNote:
      "Das ist keine Aussage, dass der Arbeitsbereich in Ordnung ist – die Auswertung wurde nicht abgeschlossen.",
    factUnresolved: "Ungelöst (offen, bestätigt oder stummgeschaltet)",
    factUntriaged: "Noch nicht bestätigt",
    factLastActivity: "Letzte Zustandsaktivität",
    noActivity: "Keine Aktivität erfasst",
    factEvaluated: "Ausgewertet",
    severityCount: "{n} ungelöst",
    conditionsHeading: "Ungelöste Zustände",
    openQueue: "Warteschlange der Zustände öffnen",
    alertsUnavailable: "Die Zustände des Arbeitsbereichs konnten nicht aufgelistet werden.",
    alertsUnavailableNote:
      "Die Liste unten ist nicht leer, weil es nichts zu zeigen gibt, sondern weil sie nicht gelesen werden konnte.",
    alertsEmpty: "Für diesen Arbeitsbereich sind mit Stand {time} keine ungelösten Zustände erfasst.",
    alertsEmptyUnconfirmed:
      "Es sind keine ungelösten Zustände erfasst, aber dieser Arbeitsbereich wurde nicht vollständig geprüft – das ist keine Entwarnung.",
    alertsIncomplete:
      "Angezeigt werden die {shown} schwerwiegendsten von {total} ungelösten Zuständen. Öffnen Sie die Warteschlange, um alle zu sehen.",
    colCategory: "Kategorie",
    colLastSeen: "Zuletzt gesehen",
    colOccurrences: "Vorkommen",
    footnote:
      "Plattform-Laufzeit – Prozesszähler, Warteschlangentiefe, Worker-Heartbeat und Abhängigkeitsprüfungen – wird hier nicht angezeigt. Sie ist für jeden Arbeitsbereich der Instanz gleich und wird vom PROOVRA-Plattformteam verwaltet.",
  },
  rollup: {
    title: "Betrieb in dieser Organisation",
    unresolvedAcross: "{n} ungelöst in {workspaces}",
    workspaceOne: "1 Arbeitsbereich",
    workspaceMany: "{n} Arbeitsbereichen",
    workspacesUnavailable: "{n} nicht verfügbar",
    severityLine: "{critical} kritisch · {high} hoch · {unassigned} nicht zugewiesen",
    incompleteLead: "Diese Summen sind unvollständig:",
    reasonNotReadable: "{n} für Sie nicht lesbar",
    reasonUnknown: "{n} konnten nicht gelesen werden",
    reasonPartial: "{n} als Mindestwert gezählt",
    reasonTruncated: "die Liste der Arbeitsbereiche wurde abgeschnitten",
    workspaceUnavailable: "Nicht verfügbar – die Übersicht dieses Arbeitsbereichs konnte nicht gelesen werden",
    workspaceAtLeast: "mindestens {n} ungelöst · {critical} kritisch · {high} hoch",
    workspaceCounts: "{n} ungelöst · {critical} kritisch · {high} hoch",
    filterWorkspace: "Arbeitsbereich",
    allWorkspaces: "Alle lesbaren Arbeitsbereiche",
    filterSeverity: "Schweregrad",
    filterStatus: "Status",
    any: "Alle",
    incidentsError: "Die Zustände in dieser Organisation konnten nicht geladen werden.",
    cursorReset: "Die Liste hat sich beim Blättern geändert und wurde daher von vorn neu geladen.",
    loadMore: "Mehr laden",
    openIn: "In {workspace} öffnen",
    switchFailed: "Wechsel zu diesem Arbeitsbereich fehlgeschlagen. Versuchen Sie es erneut.",
  },
  home: {
    heading: "Was Aufmerksamkeit braucht",
    checkingTitle: "Wird geprüft…",
    checkingBody: "Der Betriebsstatus dieses Arbeitsbereichs wird gelesen.",
    clearTitle: "Alles in Ordnung",
    clearBody: "Derzeit braucht keine Priorität dieses Arbeitsbereichs Aufmerksamkeit.",
    unresolvedTitle: "Offene betriebliche Zustände",
    unresolvedBody: "Im Bereich Betrieb werden Zustände verfolgt, die hier nicht aufgeführt sind. Öffnen Sie Betrieb, um sie zu sehen.",
    unconfirmedTitle: "Betriebsstatus nicht bestätigt",
    rowSummary: "{area} · {count}",
    platformAdvisoryTitle: "Ein Plattformdienst ist beeinträchtigt",
    platformAdvisoryBody: "Ein Teil unserer Infrastruktur läuft nicht normal. Ihre Beweismittel und deren Integritätsnachweise sind nicht betroffen.",
    platformAdvisoryAction: "Hier ist nichts zu tun — wir arbeiten daran.",
    unrecognisedBody: "Der Bereich Betrieb meldet etwas, das diese App-Version noch nicht beschreiben kann.",
    unrecognisedAction: "Öffnen Sie Betrieb, um es vollständig zu sehen, oder laden Sie die Seite neu, um die neueste Version zu erhalten.",
    moreOne: "+{n} weiterer Eintrag mit niedrigerer Priorität",
    moreMany: "+{n} weitere Einträge mit niedrigerer Priorität",
  },
};

const OPERATIONS_VOCAB_AR: OperationsVocabularyCopy = {
  severity: {
    CRITICAL: { label: "حرجة", explanation: "السجلات أو التسليم متأثرة الآن." },
    HIGH: { label: "عالية", explanation: "تحتاج إلى مشغّل قبل أن تصبح حرجة." },
    WARNING: { label: "تحذير", explanation: "تستحق الانتباه؛ لا شيء متوقف بعد." },
    INFO: { label: "معلومة", explanation: "مسجّلة للسياق، ولا يُتوقع أي إجراء." },
  },
  status: {
    OPEN: { label: "مفتوحة", explanation: "لم يتولَّها أحد بعد." },
    ACKNOWLEDGED: {
      label: "مؤكَّدة",
      explanation: "رآها مشغّل وتولّاها. هذا لا يعني أن المشكلة الأساسية قد حُلّت.",
    },
    RESOLVED: {
      label: "محلولة",
      explanation: "مغلقة. إذا تكررت الحالة نفسها فستُعاد فتحها مع سجلها كاملًا.",
    },
    SUPPRESSED: {
      label: "مكتومة",
      explanation:
        "قررت مساحة العمل هذه التوقف عن تلقي إشعارات بشأنها. ما زالت غير محلولة: تُسجَّل التكرارات، وتُحلّ تلقائيًا عند تعافي المصدر.",
    },
  },
  category: {
    UPLOAD: "الالتقاط والرفع",
    REPORT: "إنشاء التقارير",
    PACKAGE: "حزم التحقق",
    WEBHOOK: "تسليم Webhook",
    COMMUNICATIONS: "الاتصالات",
    IDENTITY_SECURITY: "الهوية والوصول",
    GOVERNANCE: "الحوكمة",
    STORAGE: "التخزين",
    AI: "معالجة الذكاء الاصطناعي",
    INTEGRATION: "التكاملات",
    DATABASE: "قاعدة البيانات",
    WORKER: "المعالجة في الخلفية",
    RECONCILIATION: "المطابقة",
    EVIDENCE_INTEGRITY: "سلامة الأدلة",
  },
  metrics: {
    open: { label: "غير محلولة", note: "مفتوحة أو مؤكَّدة أو مكتومة." },
    critical: { label: "حرجة", note: "غير محلولة وتؤثر في السجلات الآن." },
    high: { label: "عالية", note: "غير محلولة؛ تحتاج إلى مشغّل قريبًا." },
    warning: { label: "تحذير", note: "غير محلولة؛ تستحق الانتباه ولا شيء متوقف بعد." },
    slaBreached: { label: "متأخرة", note: "غير محلولة وتجاوزت الوقت الذي التزمت به مساحة العمل." },
    slaAtRisk: { label: "تستحق قريبًا", note: "غير محلولة وتقترب من الوقت الملتزم به." },
    resolved: { label: "محلولة · كل الفترات", note: "الحالات المغلقة حاليًا في مساحة العمل هذه." },
    assignedToMe: { label: "مُسندة إليّ", note: "غير محلولة وأنت مسؤول عنها." },
    unassigned: { label: "غير مُسندة", note: "غير محلولة وتنتظر مسؤولًا." },
  },
  metricsHeading: "ملخص قائمة الانتظار",
  metricsOverlapNote: "قد تُحسب الحالة الواحدة في أكثر من بطاقة. هذه عوامل تصفية وليست تقسيمًا.",
  metricUnavailable: "غير متاح",
  metricsUnavailableNote:
    "تعذّرت قراءة ملخص قائمة الانتظار، لذا هذه الأعداد غير معروفة — وليست صفرًا. تُقرأ الحالات أدناه بشكل منفصل.",
  metricAtLeast: "{n} على الأقل",
  metricsFloorNote:
    "لدى مساحة العمل هذه حالات غير محلولة أكثر مما تغطيه قراءة ملخص واحدة، لذا هذه الأعداد حدّ أدنى.",
  sla: {
    BREACHED: "متأخرة",
    AT_RISK: "تستحق قريبًا",
    ON_TRACK: "في الوقت",
    ACKNOWLEDGED: "مُتولّاة",
    RESOLVED: "محلولة",
    UNTRACKED_LEGACY: "لا يوجد SLA مسجّل",
    NOT_APPLICABLE: "لا ينطبق SLA",
  },
  sort: {
    recent: "أحدث نشاط",
    severity: "الأشد أولًا",
    oldest: "الأقدم أولًا",
    occurrences: "الأكثر رصدًا من المصدر",
  },
  filterSearchPlaceholder: "ابحث في الحالات",
  filterSearchLabel: "ابحث في الحالات التشغيلية",
  filterStatusLabel: "التصفية حسب حالة دورة الحياة",
  filterSeverityLabel: "التصفية حسب الخطورة",
  filterCategoryLabel: "التصفية حسب جزء المنتج الذي أنشأ الحالة",
  filterOwnerLabel: "التصفية حسب المسؤول عن الحالة",
  filterSortLabel: "ترتيب الحالات",
  filterSlaLabel: "التصفية حسب الالتزام الزمني",
  statusAll: "الكل",
  statusUnresolved: "غير محلولة",
  statusUnresolvedDefault: "غير محلولة (افتراضي)",
  statusSilencedOption: "مُسكتة (قيد المراقبة)",
  anySeverity: "أي خطورة",
  anySource: "أي مصدر",
  anyCommitment: "أي التزام",
  ownerAnyone: "أي شخص",
  ownerMe: "مُسندة إليّ",
  ownerUnassigned: "غير مُسندة",
  ownerYou: "أنت",
  clearFilters: "مسح عوامل التصفية",
  resultConditionOne: "حالة واحدة",
  resultConditions: "{n} حالات",
  resultConditionsMore: "+{n} حالات",
  resultSourceOne: "مصدر واحد",
  resultSources: "{n} مصادر",
  resultAllStatuses: "كل الحالات",
  resultFiltered: "مُصفّاة",
  resultUnresolvedScope: "غير المحلولة",
  viewToggleLabel: "طريقة عرض الحالات",
  tableCaption: "الحالات التشغيلية في مساحة العمل هذه",
  colSelect: "تحديد",
  colSeverity: "الخطورة",
  colCondition: "الحالة",
  colOwner: "المسؤول",
  colFirstSeen: "أول ظهور",
  colLatestActivity: "آخر نشاط",
  colStatus: "الوضع",
  colActions: "الإجراءات",
  selectForBulk: "حدّد {title} لإجراء جماعي",
  rowActionsFor: "إجراءات {title}",
  openDetails: "فتح التفاصيل",
  changeOwner: "تغيير المسؤول",
  stopNotifyingAbout: "إيقاف الإشعارات بشأن هذه الحالة",
  observedInChecks: "حدثت {n} مرات",
  bulkRegionLabel: "إجراءات الحالات المحددة",
  bulkSelectedOne: "حالة واحدة محددة",
  bulkSelectedMany: "{n} حالات محددة",
  bulkClear: "مسح التحديد",
  bulkAssignTo: "إسناد الحالات المحددة إلى",
  bulkAssignPlaceholder: "إسناد إلى…",
  bulkMe: "أنا",
  bulkCancelled: "لم يتغير شيء — أُلغي التحقق.",
  bulkReasonTooShort: "اكتب سببًا من 3 أحرف على الأقل أولًا.",
  savedViewsLabel: "طرق العرض",
  savedViewPartlyApplied: "بعض عوامل التصفية في «{name}» لم تعد معروفة ولم تُطبَّق. احفظ طريقة العرض مجددًا لتحديثها.",
  saveView: "حفظ طريقة العرض هذه",
  loadingConditions: "جارٍ تحميل الحالات التشغيلية…",
  clearTitle: "عمليات مساحة العمل سليمة",
  clearBody: "لم تُسجَّل أي حالات تشغيلية في مساحة العمل هذه.",
  clearEvidenceLink: "مكتبة الأدلة",
  clearOverviewLink: "نظرة عامة على مساحة العمل",
  noMatchTitle: "لا توجد حالات تطابق عوامل التصفية هذه.",
  noMatchBody: "أعد ضبط عوامل التصفية لرؤية كل الحالات في مساحة العمل هذه.",
  resetFilters: "إعادة ضبط عوامل التصفية",
  quietNoActive: "لا شيء يتطلب إجراءً الآن. سجل الحالات المحلولة مدرج أدناه.",
  sectionEmptyActive: "لا شيء يتطلب إجراءً أو قيد المراقبة الآن.",
  unconfirmedTitle: "لم تُعرض أي حالات، لكن وضع مساحة العمل هذه غير مؤكد",
  unconfirmedBody: "تعذّرت قراءة ملخص قائمة الانتظار، لذا هذا ليس تأكيدًا بالسلامة. حدّث الصفحة للتحقق مجددًا.",
  unconfirmedCheckBody: "لم يؤكد الفحص الأخير خلو مساحة العمل هذه من الحالات، لذا هذا ليس تأكيدًا بالسلامة. حدّث الصفحة للتحقق مجددًا.",
  statusStaleTitle: "قد يكون الوضع غير محدّث.",
  statusStaleBody: "آخر فحص كامل: {time}.",
  statusStaleIncompleteBody: "انتهى الفحص الأخير {time} ولم يشمل كل المصادر.",
  notConfirmedLine: "لم تُعرض أي حالات مفتوحة، لكن الفحص الأخير لم يؤكد وضع مساحة العمل هذه.",
  partialSourcesList: "لم يُفحص: {sources}.",
  checkFinished: "انتهى الفحص.",
  restrictedTitle: "العمليات غير متاحة لمساحة العمل هذه",
  restricted: {
    not_included:
      "العمليات متاحة لمساحات العمل التي تُنتج حالات تشغيلية أو التي يشاركها أكثر من شخص. مساحة العمل هذه لا تفعل أيًّا منهما حاليًا، لذا لا توجد قائمة فرز مشتركة لعرضها.",
    no_workspace: "لم تُحدَّد مساحة عمل بعد. اختر مساحة عمل لرؤية حالاتها التشغيلية.",
    context_mismatch: "تعذّر تأكيد مساحة العمل هذه. أعد تحميل الصفحة أو بدّل مساحة العمل مجددًا.",
    account_not_active: "هذا الحساب موقوف، لذا لا يمكن عرض العمل التشغيلي أو التصرف فيه. تواصل مع مالك مساحة العمل.",
    no_envelope: "لم يُؤكَّد وصولك إلى مساحة العمل هذه بعد. أعد تحميل الصفحة أو اطلب من مالك مساحة العمل التحقق من دورك.",
  },
  degradedSummary: "تعذّر تحميل ملخص قائمة الانتظار.",
  degradedBody: "قد يكون كل ما يظهر أدناه غير مكتمل.",
  unavailableTitle: "الحالات التشغيلية غير متاحة مؤقتًا",
  dismiss: "إخفاء",
  close: "إغلاق",
  refreshingNotice: "جارٍ التحديث…",
  preparingTitle: "جارٍ تجهيز عمليات مساحة العمل",
  preparingBody:
    "لم تُفحص مساحة العمل هذه بحثًا عن حالات تشغيلية بعد. يجري الفحص الأول الآن — ستُحدَّث هذه الصفحة عند انتهائه.",
  reconcilingNotice: "جارٍ تحديث الحالات التشغيلية…",
  checkAgain: "تحقّق مجددًا",
  reconcile: {
    partialBoth: "فشلت بعض الفحوص وأعادت أخرى أكثر مما أمكن قراءته",
    partialTruncated: "أعادت بعض الفحوص أكثر مما أمكن قراءته في مرة واحدة",
    partialFailed: "تعذّر إكمال بعض الفحوص",
    partialBody:
      "الحالات أدناه هي ما أمكن العثور عليه، وليست بالضرورة كلها. لا يمكن الإبلاغ عن سلامة مساحة العمل هذه حتى ينجح فحص كامل.",
    partialNonRetryable:
      "لن يغيّر الفحص مجددًا شيئًا — التطبيق ومخزن بياناته غير متطابقين حاليًا، لذا ستفشل الفحوص نفسها حتى يُصحَّح ذلك. تواصل مع المسؤول عن هذا النشر.",
    stalledTitle: "لم يكتمل الفحص الأخير.",
    stalledBody: "بدأ لكنه توقف قبل اكتماله، لذا قد يكون كل ما أدناه قديمًا. يمكن بدء فحص جديد الآن.",
    failedTitle: "فشل الفحص الأخير للحالات التشغيلية.",
    failedEarlier: "كل ما أدناه من فحص سابق وقد يكون قديمًا.",
    failedDatabase: "تعذّر الوصول إلى بيانات مساحة العمل.",
    failedTimeout: "استغرق الفحص وقتًا طويلًا فأُوقف.",
    failedSchema:
      "هذا الإصدار من التطبيق ومخزن بياناته غير متطابقين حاليًا، لذا لا يمكن تشغيل الفحص أصلًا. لن يغيّر الفحص مجددًا ذلك — يحتاج الأمر إلى المسؤول عن هذا النشر.",
    failedPermission:
      "لم يُسمح للفحص بقراءة ما يحتاجه. لن يغيّر الفحص مجددًا ذلك — يحتاج الأمر إلى المسؤول عن هذا النشر.",
    failedGeneric: "تعذّر إكمال الفحص.",
  },
  resolveNoteRequiredHint: "اكتب ملاحظة الحل لتفعيل «حلّ».",
  resolveNoteHelper: "أضف خلاصة قصيرة ليعرف المراجعون لاحقًا سبب إغلاق هذه الحالة.",
  resolveNoteCounter: "{n} من {max} حرفًا",
  resolveNoteTooLong: "اختصر الملاحظة إلى {max} حرفًا أو أقل.",
  suppressReasonTooShort: "اكتب سببًا من 3 أحرف على الأقل لتفعيل هذا.",
  errors: {
    checkTemporary: "تعذّر بدء فحص جديد. حاول مرة أخرى بعد قليل.",
    checkDeployment:
      "لا يمكن تشغيل هذا الفحص الآن. التطبيق ومخزن بياناته غير متطابقين حاليًا، لذا سيفشل أي فحص جديد بالطريقة نفسها. تواصل مع المسؤول عن هذا النشر.",
    checkPermission: "ليست لديك صلاحية بدء فحص جديد في مساحة العمل هذه. اطلب من مالك مساحة العمل التحقق من دورك.",
    stillActiveTitle: "الحالة ما زالت نشطة",
    stillActiveBody:
      "ما زال مصدر هذه الحالة يبلّغ عنها. أكمل المعالجة المطلوبة، أو اكتمها مع سبب مسجّل إذا كان يجب إيقاف الإشعارات.",
    activityUnknownTitle: "تعذّر التحقق من وضع الحالة",
    activityUnknownBody:
      "لم يتمكن PROOVRA من تأكيد تعافي الحالة الأساسية. لم يتغير أي وضع. تحقّق مجددًا بعد أن يصبح المصدر متاحًا.",
    notResolvableTitle: "لا يمكن حل هذه الحالة هنا",
    notResolvableBody:
      "تتبع هذه الحالة الجهة التي أبلغت عنها، وتُغلق عند تعافيها. ما زال بإمكانك تأكيدها أو إسنادها أو كتمها مع سبب مسجّل.",
    stateChangedTitle: "تغيّرت هذه الحالة",
    stateChangedBody:
      "تغيّرت أثناء تطبيق إجرائك، لذا لم يُكتب شيء. يظهر الآن أحدث وضع — راجعه قبل التصرف مجددًا.",
    suppressionNotOffered: "إيقاف الإشعارات غير متاح لهذه الحالة.",
    invalidAssignee: "لا يمكن لهذا الشخص تولّي الحالات في مساحة العمل هذه. اختر شخصًا لديه دور في العمليات.",
    permission: "ليست لديك صلاحية القيام بذلك في مساحة العمل هذه.",
    notEligible: "هذا الإجراء غير متاح لهذه الحالة ضمن خطة مساحة العمل هذه أو في وضعها الحالي.",
    temporary: "تعذّر إكمال ذلك الآن. حاول مرة أخرى بعد قليل.",
    integrity: "لهذا السجل مشكلة دائمة في السلامة، لذا لا يمكن أن ينجح هذا الإجراء. لم يتغير شيء.",
    actionFailed: "تعذّر تطبيق هذا الإجراء.",
    assignFailed: "تعذّر تغيير المسؤول عن هذه الحالة.",
    remediationFailed: "تعذّر بدء هذا الإجراء.",
    bulkFailed: "تعذّر تطبيق هذا الإجراء الجماعي.",
    loadMoreFailed: "تعذّر تحميل المزيد من الحالات.",
    savedViewFailed: "تعذّر حفظ طريقة العرض هذه.",
  },
  health: {
    title: "سلامة مساحة العمل",
    breadcrumb: "السلامة",
    subtitleLead: "الحالات التشغيلية غير المحلولة المسجّلة على",
    subtitleTail: "كل رقم أدناه سجل في مساحة العمل هذه — لا شيء منه من تشغيل المنصة.",
    scopeLabel: "النطاق: مساحة العمل",
    noWorkspace: "لم تُحدَّد مساحة عمل حاليًا. تصف السلامة مساحة عمل واحدة في كل مرة.",
    postureHeading: "الوضع الحالي",
    evaluating: "جارٍ التقييم…",
    state: {
      CRITICAL: "حرج",
      DEGRADED: "متدهور",
      ATTENTION: "يحتاج إلى انتباه",
      HEALTHY: "سليم",
      UNKNOWN: "غير معروف",
    },
    reason: {
      CRITICAL: "توجد حالة حرجة واحدة على الأقل غير محلولة في مساحة العمل هذه.",
      DEGRADED: "توجد حالة عالية الخطورة واحدة على الأقل غير محلولة في مساحة العمل هذه.",
      ATTENTION: "ما زالت هناك حالات غير محلولة في مساحة العمل هذه، ليس بينها حالات حرجة أو عالية.",
      HEALTHY: "لم يعثر فحص كامل وحديث على أي حالات غير محلولة في مساحة العمل هذه.",
    },
    unknownReason: {
      NEVER_RUN: "لم تُفحص مساحة العمل هذه بحثًا عن حالات تشغيلية بعد، لذا سلامتها غير معروفة.",
      RUNNING: "يجري فحص الآن. السلامة غير معروفة حتى ينتهي.",
      STALE: "آخر فحص كامل قديم جدًا ولا يصف مساحة العمل الآن.",
      FAILED: "فشل الفحص الأخير، لذا لا يمكن تأكيد السلامة.",
      STALLED: "بدأ الفحص الأخير ولم ينتهِ، لذا لا يمكن تأكيد السلامة.",
      PARTIAL_SOURCES: "تعذّر على الفحص الأخير قراءة كل المصادر، لذا لا يمكن تأكيد السلامة.",
      TRUNCATED_SOURCE: "تعذّر على الفحص الأخير قراءة كل ما أعاده أحد المصادر، لذا لا يمكن تأكيد السلامة.",
      INCIDENT_READ_INCOMPLETE: "تعذّرت قراءة الحالات بالكامل، لذا لا يمكن تأكيد السلامة.",
      DEFAULT: "لا يمكن تأكيد سلامة مساحة العمل هذه الآن.",
    },
    attempted: "جرت المحاولة في {time}.",
    healthUnavailable: "تعذّر تقييم سلامة مساحة العمل.",
    healthUnavailableNote: "هذا ليس تأكيدًا بأن مساحة العمل سليمة — لم يكتمل التقييم.",
    factUnresolved: "غير محلولة (مفتوحة أو مؤكَّدة أو مكتومة)",
    factUntriaged: "لم تُؤكَّد بعد",
    factLastActivity: "آخر نشاط للحالات",
    noActivity: "لا يوجد نشاط مسجّل",
    factEvaluated: "وقت التقييم",
    severityCount: "{n} غير محلولة",
    conditionsHeading: "الحالات غير المحلولة",
    openQueue: "فتح قائمة الحالات",
    alertsUnavailable: "تعذّر عرض حالات مساحة العمل.",
    alertsUnavailableNote: "القائمة أدناه فارغة لا لأنه لا يوجد ما يُعرض، بل لأنه تعذّرت قراءتها.",
    alertsEmpty: "لا توجد حالات غير محلولة مسجّلة على مساحة العمل هذه حتى {time}.",
    alertsEmptyUnconfirmed: "لا توجد حالات غير محلولة مسجّلة، لكن مساحة العمل هذه لم تُفحص بالكامل، لذا هذا ليس تأكيدًا بالسلامة.",
    alertsIncomplete: "تُعرض أشد {shown} حالات من أصل {total} حالة غير محلولة. افتح قائمة الحالات لرؤيتها كلها.",
    colCategory: "الفئة",
    colLastSeen: "آخر ظهور",
    colOccurrences: "مرات الحدوث",
    footnote:
      "لا يُعرض هنا تشغيل المنصة — عدّادات العمليات وعمق قوائم الانتظار ونبض العمّال وفحوص التبعيات. فهو متطابق لكل مساحات العمل على الخادم ويديره فريق منصة PROOVRA.",
  },
  rollup: {
    title: "العمليات في هذه المؤسسة",
    unresolvedAcross: "{n} غير محلولة في {workspaces}",
    workspaceOne: "مساحة عمل واحدة",
    workspaceMany: "{n} مساحات عمل",
    workspacesUnavailable: "{n} غير متاحة",
    severityLine: "{critical} حرجة · {high} عالية · {unassigned} غير مُسندة",
    incompleteLead: "هذه المجاميع غير مكتملة:",
    reasonNotReadable: "{n} لا يمكنك قراءتها",
    reasonUnknown: "تعذّرت قراءة {n}",
    reasonPartial: "{n} محسوبة كحد أدنى",
    reasonTruncated: "قُطعت قائمة مساحات العمل",
    workspaceUnavailable: "غير متاح — تعذّرت قراءة ملخص مساحة العمل هذه",
    workspaceAtLeast: "{n} غير محلولة على الأقل · {critical} حرجة · {high} عالية",
    workspaceCounts: "{n} غير محلولة · {critical} حرجة · {high} عالية",
    filterWorkspace: "مساحة العمل",
    allWorkspaces: "كل مساحات العمل القابلة للقراءة",
    filterSeverity: "الخطورة",
    filterStatus: "الوضع",
    any: "الكل",
    incidentsError: "تعذّر تحميل الحالات في هذه المؤسسة.",
    cursorReset: "تغيّرت القائمة أثناء التصفح، لذا أُعيد تحميلها من البداية.",
    loadMore: "تحميل المزيد",
    openIn: "فتح في {workspace}",
    switchFailed: "تعذّر الانتقال إلى مساحة العمل تلك. حاول مرة أخرى.",
  },
  home: {
    heading: "ما يحتاج إلى انتباه",
    checkingTitle: "جارٍ الفحص…",
    checkingBody: "جارٍ قراءة الوضع التشغيلي لمساحة العمل هذه.",
    clearTitle: "لا شيء يستدعي الانتباه",
    clearBody: "لا توجد أولويات في مساحة العمل هذه تحتاج إلى انتباه الآن.",
    unresolvedTitle: "حالات تشغيلية مفتوحة",
    unresolvedBody: "تتابع العمليات حالات غير مدرجة هنا. افتح العمليات لرؤيتها.",
    unconfirmedTitle: "وضع العمليات غير مؤكد",
    rowSummary: "{area} · {count}",
    platformAdvisoryTitle: "إحدى خدمات المنصة متدهورة",
    platformAdvisoryBody: "جزء من بنيتنا التحتية لا يعمل بشكل طبيعي. أدلتك وسجلات سلامتها غير متأثرة.",
    platformAdvisoryAction: "لا حاجة لأي إجراء هنا — نحن نعمل على ذلك.",
    unrecognisedBody: "تُبلغ العمليات عن أمر لا يعرف هذا الإصدار من التطبيق كيف يصفه بعد.",
    unrecognisedAction: "افتح العمليات لرؤيته كاملًا، أو أعد تحميل الصفحة للحصول على أحدث إصدار.",
    moreOne: "+{n} عنصر آخر بأولوية أقل",
    moreMany: "+{n} عناصر أخرى بأولوية أقل",
  },
};

// ---------------------------------------------------------------------------
// OPERATIONS DETAIL (2026-10-12, D10 follow-up) — the drawer facts, the group
// row and group inspector phrases, the SLA explanations, relative time, the
// timeline vocabulary, saved views, ownership, and the Operations panels of
// the organisation readiness page. English, German and Arabic are written out.
// ---------------------------------------------------------------------------

type OpsAffectedUnitKey = "records" | "conditions" | "workflows" | "items";
/**
 * EVERY event type a condition's history can carry (2026-10-14), each with a
 * reviewed label in every locale. `updated` is the generic label for an event
 * type this list does not know yet — a history entry never shows its raw type.
 */
export const OPS_TIMELINE_EVENT_TYPES = [
  "opened",
  "increment",
  "occurrence",
  "reopened",
  "acknowledged",
  "resolved",
  "suppressed",
  "unsuppressed",
  "assigned",
  "unassigned",
  "occurrence_while_suppressed",
  "occurrence_after_resolution",
  "resolved_by_domain_truth",
  "resolved_by_reconciliation",
  "rescoped_by_reconciliation",
  "summary_sanitized_by_reconciliation",
  "source_corrected_by_reconciliation",
  "requires_owner_review",
  "remediation_queued",
  "closed_record_trashed",
  // PRA-D-04 — a timestamp condition closed because its record is in another class.
  "closed_reclassified",
] as const;
type OpsTimelineKey = (typeof OPS_TIMELINE_EVENT_TYPES)[number] | "updated";
type OpsEvidenceSurfaceKey = "report" | "package" | "storage" | "timestamping" | "anchoring";

type OperationsDetailCopy = {
  /** Relative time and spans; the numbers come from Intl. */
  time: {
    justNow: string;
    inUnderAMinute: string;
    underAMinute: string;
  };
  drawer: {
    factSource: string;
    factSeverity: string;
    factAffectedRecord: string;
    factAffectedNow: string;
    atLeastBounded: string;
    factThreshold: string;
    criticalAt: string;
    factPrevious: string;
    factObserved: string;
    metricStaleNote: string;
    factFirstSeen: string;
    factLatestOccurrence: string;
    factSourceObservations: string;
    factTimeCommitment: string;
    due: string;
    wasDue: string;
    reasonLabel: string;
    starting: string;
    runsInBackground: string;
    loadingHistory: string;
    historyFailed: string;
    historyLoadFailed: string;
    historyEmpty: string;
    historyTruncated: string;
    technicalHint: string;
    /** The one safe reference a workspace reader quotes to support (2026-10-14). */
    supportReference: string;
    supportReferenceHint: string;
    /** Platform diagnostics — rendered only when the server authorized and sent them. */
    advancedDiagnostics: string;
    identProvider: string;
    identJob: string;
    identRequest: string;
    identTrace: string;
    copyIdentifier: string;
    copy: string;
    copied: string;
    remediationQueued: string;
    evidenceRecord: string;
    backgroundJob: string;
    closesSourceTruth: string;
    closesNoDirect: string;
    closesOperatorWithNote: string;
    closesOperator: string;
    owner: string;
    takeIt: string;
    nobodyElse: string;
  };
  group: {
    whatThisIs: string;
    factConditions: string;
    factAffected: string;
    factElapsed: string;
    factMetricFreshness: string;
    metricFreshnessNote: string;
    factLastSeen: string;
    affectedHeading: string;
    noRecords: string;
    owned: string;
    ownedCount: string;
    viewMore: string;
    loadingAffected: string;
    affectedFailed: string;
    openRecord: string;
    /** "{n} affected records", per unit. */
    affected: Record<OpsAffectedUnitKey, string>;
    /** The unit as a plain noun, for "Affected {unit}". */
    unitWord: Record<OpsAffectedUnitKey, string>;
    affectedGeneric: string;
    threshold: string;
    lastConfirmed: string;
    resolvedAgo: string;
    lastSeenAgo: string;
    lastObservedAgo: string;
    lastSampleAgo: string;
    window: string;
  };
  slaExplain: {
    breachedAck: string;
    breachedRes: string;
    atRiskAck: string;
    atRiskRes: string;
    onTrackAck: string;
    onTrackRes: string;
    acknowledged: string;
    resolvedLate: string;
    resolvedOnTime: string;
    untracked: string;
    notApplicable: string;
    promiseAck: string;
    promiseRes: string;
    hoursOne: string;
    hoursMany: string;
    missedAck: string;
    missedRes: string;
    missedBoth: string;
  };
  timeline: Record<OpsTimelineKey, string>;
  views: {
    shared: string;
    actionsFor: string;
    rename: string;
    remove: string;
    deleteTitle: string;
    deleteSharedBody: string;
    deleteBody: string;
    namePlaceholder: string;
    renamePlaceholder: string;
    nameLabel: string;
    renameLabel: string;
    share: string;
    saveButton: string;
    renameButton: string;
    renameFailed: string;
    deleteFailed: string;
  };
  readiness: {
    opsTitle: string;
    database: string;
    reachable: string;
    unreachable: string;
    unresolvedIncidents: string;
    highUnresolved: string;
    criticalUnresolved: string;
    unavailable: string;
    evidenceTitle: string;
    notSurfaced: string;
    operatingNormally: string;
    unresolvedOne: string;
    unresolvedMany: string;
    lastSeenAt: string;
    evidenceNote: string;
    lastChecked: string;
    opsFailed: string;
    evidenceFailed: string;
    rollupFailed: string;
    surfaces: Record<OpsEvidenceSurfaceKey, { label: string; description: string }>;
  };
};

const OPERATIONS_DETAIL_EN: OperationsDetailCopy = {
  time: {
    justNow: "just now",
    inUnderAMinute: "in under a minute",
    underAMinute: "under a minute",
  },
  drawer: {
    factSource: "Source",
    factSeverity: "Severity",
    factAffectedRecord: "Affected record",
    factAffectedNow: "Affected now",
    atLeastBounded: "(at least — the read was bounded)",
    factThreshold: "Threshold",
    criticalAt: "(critical at {n})",
    factPrevious: "Previous observation",
    factObserved: "Observed",
    metricStaleNote:
      "— the most recent check could not reach this source, so this is the last confirmed value.",
    factFirstSeen: "First seen",
    factLatestOccurrence: "Latest occurrence",
    factSourceObservations: "Occurrences",
    factTimeCommitment: "Time commitment",
    due: "due {when}",
    wasDue: "was due {when}",
    reasonLabel: "Reason (required, recorded in the audit trail)",
    starting: "Starting…",
    runsInBackground:
      "This runs in the background; this condition closes on its own once the record recovers.",
    loadingHistory: "Loading history…",
    historyFailed: "The history could not be loaded, so what is shown here is not the full record.",
    historyLoadFailed: "This condition's history could not be loaded.",
    historyEmpty: "Nothing has happened to this condition since it opened.",
    historyTruncated: "Older history exists beyond what is shown here.",
    technicalHint: "Identifiers to quote if you contact support about this condition.",
    supportReference: "Support reference",
    supportReferenceHint: "Quote this reference if you contact support about this condition.",
    advancedDiagnostics: "Advanced diagnostics",
    identProvider: "Provider",
    identJob: "Job",
    identRequest: "Request",
    identTrace: "Trace",
    copyIdentifier: "Copy {label}",
    copy: "Copy",
    copied: "Copied",
    remediationQueued: "Accepted and queued.",
    evidenceRecord: "Evidence record {id}",
    backgroundJob: "Background job",
    closesSourceTruth:
      "This condition closes itself when its source recovers. It cannot be marked resolved by hand.",
    closesNoDirect:
      "This condition is owned by a surface outside this workspace. It cannot be marked resolved here.",
    closesOperatorWithNote:
      "This condition closes when an operator resolves it with a written conclusion, which is kept in its history.",
    closesOperator: "This condition closes when an operator resolves it.",
    owner: "Owner",
    takeIt: "Take it",
    nobodyElse: "Nobody else in this workspace can take operational work yet.",
  },
  group: {
    whatThisIs: "What this is",
    factConditions: "Conditions",
    factAffected: "Affected {unit}",
    factElapsed: "Elapsed",
    factMetricFreshness: "Metric freshness",
    metricFreshnessNote:
      "Last confirmed {when}. The most recent attempt to read this source did not complete, so the values above are the last ones observed.",
    factLastSeen: "Last seen",
    affectedHeading: "Affected records",
    noRecords: "No individual records to show for this group.",
    owned: "owned",
    ownedCount: "{n} owned",
    viewMore: "View more affected records",
    loadingAffected: "Loading affected records…",
    affectedFailed: "Those records could not be loaded.",
    openRecord: "Open record",
    affected: {
      records: "{n} affected records",
      conditions: "{n} repeatedly observed conditions",
      workflows: "{n} affected workflows",
      items: "{n} affected items",
    },
    unitWord: {
      records: "records",
      conditions: "conditions",
      workflows: "workflows",
      items: "items",
    },
    affectedGeneric: "{n} affected {unit}",
    threshold: "threshold {n}",
    lastConfirmed: "last confirmed {when}",
    resolvedAgo: "resolved {when}",
    lastSeenAgo: "last seen {when}",
    lastObservedAgo: "Last observed {span} ago",
    lastSampleAgo: "last sample {span} ago",
    window: "window {span}",
  },
  slaExplain: {
    breachedAck: "Past the time this workspace allowed for someone to take this on.",
    breachedRes: "Past the time this workspace allowed for this to be resolved.",
    atRiskAck: "Approaching the time this workspace allowed for someone to take this on.",
    atRiskRes: "Approaching the time this workspace allowed for this to be resolved.",
    onTrackAck: "Within the time this workspace allowed for someone to take this on.",
    onTrackRes: "Within the time this workspace allowed for this to be resolved.",
    acknowledged: "Someone has taken this on and no commitment has been missed.",
    resolvedLate: "This was resolved, but after the time this workspace allowed.",
    resolvedOnTime: "This was resolved within the time this workspace allowed.",
    untracked:
      "No historical SLA was recorded for this incident, so no commitment can be reported for it.",
    notApplicable: "No time commitment applies to this condition.",
    promiseAck: "This workspace allowed {hours} for someone to take this on.",
    promiseRes: "This workspace allowed {hours} for this to be resolved.",
    hoursOne: "1 hour",
    hoursMany: "{n} hours",
    missedAck: "Recorded: this condition was not taken on in time.",
    missedRes: "Recorded: this condition was not resolved in time.",
    missedBoth: "Recorded: this condition was not taken on in time and was not resolved in time.",
  },
  timeline: {
    opened: "Opened",
    increment: "Happened again",
    occurrence: "Happened again",
    reopened: "Reopened",
    acknowledged: "Acknowledged",
    resolved: "Resolved",
    suppressed: "Suppressed",
    unsuppressed: "Notifications resumed",
    assigned: "Owner changed",
    unassigned: "Owner removed",
    occurrence_while_suppressed: "Happened again while silenced",
    occurrence_after_resolution: "Happened again after it was resolved",
    resolved_by_domain_truth: "Resolved automatically — the cause cleared",
    resolved_by_reconciliation: "Closed by a system review",
    rescoped_by_reconciliation: "Moved to its workspace by a system review",
    summary_sanitized_by_reconciliation: "Description updated by a system review",
    source_corrected_by_reconciliation: "Classification corrected by a system review",
    requires_owner_review: "Needs a decision from the owner",
    remediation_queued: "Recovery requested",
    closed_record_trashed: "Closed: the record was moved to trash",
    closed_reclassified: "Closed: reclassified, not recovered",
    updated: "Updated",
  },
  views: {
    shared: "Shared",
    actionsFor: "Actions for the view {name}",
    rename: "Rename view",
    remove: "Delete view",
    deleteTitle: "Delete “{name}”?",
    deleteSharedBody:
      "This view is shared, so it will disappear for everyone in this workspace. The conditions themselves are not affected.",
    deleteBody: "The conditions themselves are not affected.",
    namePlaceholder: "Name this view",
    renamePlaceholder: "Rename this view",
    nameLabel: "Name for the saved view",
    renameLabel: "New name for the saved view",
    share: "Share with this workspace",
    saveButton: "Save",
    renameButton: "Rename",
    renameFailed: "That view could not be renamed. It may have changed since you opened it.",
    deleteFailed: "That view could not be removed.",
  },
  readiness: {
    opsTitle: "Operational status",
    database: "Database",
    reachable: "Reachable",
    unreachable: "Unreachable",
    unresolvedIncidents: "Unresolved incidents",
    highUnresolved: "High severity (unresolved)",
    criticalUnresolved: "Critical (unresolved)",
    unavailable: "Unavailable",
    evidenceTitle: "Evidence-operations readiness",
    notSurfaced: "Not surfaced at organization scope",
    operatingNormally: "Operating normally",
    unresolvedOne: "1 unresolved incident",
    unresolvedMany: "{n} unresolved incidents",
    lastSeenAt: "last {when}",
    evidenceNote:
      "Report / package / storage readiness reflects unresolved operational incidents in those categories for the selected workspace. Timestamping and anchoring have no organization-scoped health signal, so their state is reported honestly as not surfaced here.",
    lastChecked: "Last checked: {when}",
    opsFailed: "Unable to load operational status.",
    evidenceFailed: "Unable to load evidence-operations readiness.",
    rollupFailed: "Unable to load Operations across this organization.",
    surfaces: {
      report: { label: "Report generation", description: "PDF evidence-report rendering pipeline." },
      package: { label: "Verification-package generation", description: "Portable verification-package assembly." },
      storage: { label: "Storage & object-lock", description: "Object storage availability and write-once retention." },
      timestamping: { label: "Timestamping (TSA)", description: "RFC 3161 trusted timestamping authority." },
      anchoring: { label: "Anchoring (OTS)", description: "OpenTimestamps blockchain anchoring." },
    },
  },
};

const OPERATIONS_DETAIL_DE: OperationsDetailCopy = {
  time: {
    justNow: "gerade eben",
    inUnderAMinute: "in weniger als einer Minute",
    underAMinute: "unter einer Minute",
  },
  drawer: {
    factSource: "Quelle",
    factSeverity: "Schweregrad",
    factAffectedRecord: "Betroffener Datensatz",
    factAffectedNow: "Derzeit betroffen",
    atLeastBounded: "(mindestens – der Lesevorgang war begrenzt)",
    factThreshold: "Schwellenwert",
    criticalAt: "(kritisch ab {n})",
    factPrevious: "Vorherige Beobachtung",
    factObserved: "Beobachtet",
    metricStaleNote:
      "– die letzte Prüfung konnte diese Quelle nicht erreichen, daher ist dies der zuletzt bestätigte Wert.",
    factFirstSeen: "Zuerst gesehen",
    factLatestOccurrence: "Letztes Auftreten",
    factSourceObservations: "Vorkommen",
    factTimeCommitment: "Zeitzusage",
    due: "fällig {when}",
    wasDue: "war fällig {when}",
    reasonLabel: "Begründung (erforderlich, wird im Prüfprotokoll gespeichert)",
    starting: "Wird gestartet…",
    runsInBackground:
      "Dies läuft im Hintergrund; der Zustand wird automatisch geschlossen, sobald sich der Datensatz erholt.",
    loadingHistory: "Verlauf wird geladen…",
    historyFailed:
      "Der Verlauf konnte nicht geladen werden, daher ist das hier Angezeigte nicht der vollständige Verlauf.",
    historyLoadFailed: "Der Verlauf dieses Zustands konnte nicht geladen werden.",
    historyEmpty: "Seit der Öffnung ist mit diesem Zustand nichts passiert.",
    historyTruncated: "Es gibt älteren Verlauf, der hier nicht angezeigt wird.",
    technicalHint: "Kennungen, die Sie bei einer Anfrage an den Support zu diesem Zustand angeben können.",
    supportReference: "Support-Referenz",
    supportReferenceHint: "Geben Sie diese Referenz an, wenn Sie sich wegen dieses Zustands an den Support wenden.",
    advancedDiagnostics: "Erweiterte Diagnose",
    identProvider: "Anbieter",
    identJob: "Job",
    identRequest: "Anfrage",
    identTrace: "Trace",
    copyIdentifier: "{label} kopieren",
    copy: "Kopieren",
    copied: "Kopiert",
    remediationQueued: "Angenommen und eingereiht.",
    evidenceRecord: "Beweisdatensatz {id}",
    backgroundJob: "Hintergrundjob",
    closesSourceTruth:
      "Dieser Zustand schließt sich selbst, wenn sich seine Quelle erholt. Er kann nicht manuell als behoben markiert werden.",
    closesNoDirect:
      "Dieser Zustand gehört zu einem Bereich außerhalb dieses Arbeitsbereichs. Er kann hier nicht als behoben markiert werden.",
    closesOperatorWithNote:
      "Dieser Zustand wird geschlossen, wenn ein Operator ihn mit einer schriftlichen Schlussfolgerung behebt, die im Verlauf gespeichert wird.",
    closesOperator: "Dieser Zustand wird geschlossen, wenn ein Operator ihn behebt.",
    owner: "Zuständig",
    takeIt: "Übernehmen",
    nobodyElse: "Noch niemand sonst in diesem Arbeitsbereich kann betriebliche Arbeit übernehmen.",
  },
  group: {
    whatThisIs: "Worum es geht",
    factConditions: "Zustände",
    factAffected: "Betroffene {unit}",
    factElapsed: "Vergangen",
    factMetricFreshness: "Aktualität des Messwerts",
    metricFreshnessNote:
      "Zuletzt bestätigt {when}. Der letzte Leseversuch dieser Quelle wurde nicht abgeschlossen, daher sind die Werte oben die zuletzt beobachteten.",
    factLastSeen: "Zuletzt gesehen",
    affectedHeading: "Betroffene Datensätze",
    noRecords: "Für diese Gruppe gibt es keine einzelnen Datensätze anzuzeigen.",
    owned: "übernommen",
    ownedCount: "{n} übernommen",
    viewMore: "Weitere betroffene Datensätze anzeigen",
    loadingAffected: "Betroffene Datensätze werden geladen…",
    affectedFailed: "Diese Datensätze konnten nicht geladen werden.",
    openRecord: "Datensatz öffnen",
    affected: {
      records: "{n} betroffene Datensätze",
      conditions: "{n} wiederholt beobachtete Zustände",
      workflows: "{n} betroffene Workflows",
      items: "{n} betroffene Elemente",
    },
    unitWord: {
      records: "Datensätze",
      conditions: "Zustände",
      workflows: "Workflows",
      items: "Elemente",
    },
    affectedGeneric: "{n} betroffen ({unit})",
    threshold: "Schwellenwert {n}",
    lastConfirmed: "zuletzt bestätigt {when}",
    resolvedAgo: "behoben {when}",
    lastSeenAgo: "zuletzt gesehen {when}",
    lastObservedAgo: "Zuletzt beobachtet vor {span}",
    lastSampleAgo: "letzte Stichprobe vor {span}",
    window: "Zeitfenster {span}",
  },
  slaExplain: {
    breachedAck: "Über der Zeit, die dieser Arbeitsbereich für die Übernahme vorgesehen hat.",
    breachedRes: "Über der Zeit, die dieser Arbeitsbereich für die Behebung vorgesehen hat.",
    atRiskAck: "Nahe an der Zeit, die dieser Arbeitsbereich für die Übernahme vorgesehen hat.",
    atRiskRes: "Nahe an der Zeit, die dieser Arbeitsbereich für die Behebung vorgesehen hat.",
    onTrackAck: "Innerhalb der Zeit, die dieser Arbeitsbereich für die Übernahme vorgesehen hat.",
    onTrackRes: "Innerhalb der Zeit, die dieser Arbeitsbereich für die Behebung vorgesehen hat.",
    acknowledged: "Jemand hat dies übernommen, und keine Zusage wurde verfehlt.",
    resolvedLate: "Dies wurde behoben, aber nach der vom Arbeitsbereich vorgesehenen Zeit.",
    resolvedOnTime: "Dies wurde innerhalb der vom Arbeitsbereich vorgesehenen Zeit behoben.",
    untracked:
      "Für diesen Vorfall wurde kein historisches SLA erfasst, daher kann keine Zusage dafür angegeben werden.",
    notApplicable: "Für diesen Zustand gilt keine Zeitzusage.",
    promiseAck: "Dieser Arbeitsbereich hat {hours} für die Übernahme vorgesehen.",
    promiseRes: "Dieser Arbeitsbereich hat {hours} für die Behebung vorgesehen.",
    hoursOne: "1 Stunde",
    hoursMany: "{n} Stunden",
    missedAck: "Erfasst: Dieser Zustand wurde nicht rechtzeitig übernommen.",
    missedRes: "Erfasst: Dieser Zustand wurde nicht rechtzeitig behoben.",
    missedBoth: "Erfasst: Dieser Zustand wurde weder rechtzeitig übernommen noch rechtzeitig behoben.",
  },
  timeline: {
    opened: "Geöffnet",
    increment: "Erneut aufgetreten",
    occurrence: "Erneut aufgetreten",
    reopened: "Wieder geöffnet",
    acknowledged: "Bestätigt",
    resolved: "Behoben",
    suppressed: "Stummgeschaltet",
    unsuppressed: "Benachrichtigungen fortgesetzt",
    assigned: "Zuständigkeit geändert",
    unassigned: "Zuständigkeit entfernt",
    occurrence_while_suppressed: "Erneut aufgetreten, während stummgeschaltet",
    occurrence_after_resolution: "Nach der Behebung erneut aufgetreten",
    resolved_by_domain_truth: "Automatisch behoben — die Ursache ist beseitigt",
    resolved_by_reconciliation: "Durch eine Systemprüfung geschlossen",
    rescoped_by_reconciliation: "Durch eine Systemprüfung dem Arbeitsbereich zugeordnet",
    summary_sanitized_by_reconciliation: "Beschreibung durch eine Systemprüfung aktualisiert",
    source_corrected_by_reconciliation: "Einordnung durch eine Systemprüfung korrigiert",
    requires_owner_review: "Entscheidung der verantwortlichen Person erforderlich",
    remediation_queued: "Wiederherstellung angefordert",
    closed_record_trashed: "Geschlossen: Der Datensatz wurde in den Papierkorb verschoben",
    closed_reclassified: "Geschlossen: neu eingeordnet, nicht wiederhergestellt",
    updated: "Aktualisiert",
  },
  views: {
    shared: "Geteilt",
    actionsFor: "Aktionen für die Ansicht {name}",
    rename: "Ansicht umbenennen",
    remove: "Ansicht löschen",
    deleteTitle: "„{name}“ löschen?",
    deleteSharedBody:
      "Diese Ansicht ist geteilt und verschwindet daher für alle in diesem Arbeitsbereich. Die Zustände selbst sind nicht betroffen.",
    deleteBody: "Die Zustände selbst sind nicht betroffen.",
    namePlaceholder: "Diese Ansicht benennen",
    renamePlaceholder: "Diese Ansicht umbenennen",
    nameLabel: "Name der gespeicherten Ansicht",
    renameLabel: "Neuer Name der gespeicherten Ansicht",
    share: "Mit diesem Arbeitsbereich teilen",
    saveButton: "Speichern",
    renameButton: "Umbenennen",
    renameFailed:
      "Diese Ansicht konnte nicht umbenannt werden. Sie wurde möglicherweise geändert, seit Sie sie geöffnet haben.",
    deleteFailed: "Diese Ansicht konnte nicht entfernt werden.",
  },
  readiness: {
    opsTitle: "Betriebsstatus",
    database: "Datenbank",
    reachable: "Erreichbar",
    unreachable: "Nicht erreichbar",
    unresolvedIncidents: "Ungelöste Vorfälle",
    highUnresolved: "Hoher Schweregrad (ungelöst)",
    criticalUnresolved: "Kritisch (ungelöst)",
    unavailable: "Nicht verfügbar",
    evidenceTitle: "Bereitschaft der Beweisverarbeitung",
    notSurfaced: "Auf Organisationsebene nicht erfasst",
    operatingNormally: "Normaler Betrieb",
    unresolvedOne: "1 ungelöster Vorfall",
    unresolvedMany: "{n} ungelöste Vorfälle",
    lastSeenAt: "zuletzt {when}",
    evidenceNote:
      "Die Bereitschaft von Berichten, Paketen und Speicher spiegelt ungelöste betriebliche Vorfälle dieser Kategorien im ausgewählten Arbeitsbereich wider. Zeitstempel und Verankerung haben kein Zustandssignal auf Organisationsebene, daher wird ihr Status ehrlich als hier nicht erfasst angegeben.",
    lastChecked: "Zuletzt geprüft: {when}",
    opsFailed: "Der Betriebsstatus konnte nicht geladen werden.",
    evidenceFailed: "Die Bereitschaft der Beweisverarbeitung konnte nicht geladen werden.",
    rollupFailed: "Der Betrieb in dieser Organisation konnte nicht geladen werden.",
    surfaces: {
      report: { label: "Berichterstellung", description: "Pipeline zur Erstellung von PDF-Beweisberichten." },
      package: { label: "Erstellung von Verifizierungspaketen", description: "Zusammenstellung portabler Verifizierungspakete." },
      storage: { label: "Speicher & Objektsperre", description: "Verfügbarkeit des Objektspeichers und unveränderliche Aufbewahrung." },
      timestamping: { label: "Zeitstempel (TSA)", description: "Vertrauenswürdige Zeitstempelstelle nach RFC 3161." },
      anchoring: { label: "Verankerung (OTS)", description: "Blockchain-Verankerung über OpenTimestamps." },
    },
  },
};

const OPERATIONS_DETAIL_AR: OperationsDetailCopy = {
  time: {
    justNow: "الآن",
    inUnderAMinute: "خلال أقل من دقيقة",
    underAMinute: "أقل من دقيقة",
  },
  drawer: {
    factSource: "المصدر",
    factSeverity: "الخطورة",
    factAffectedRecord: "السجل المتأثر",
    factAffectedNow: "المتأثر الآن",
    atLeastBounded: "(على الأقل — كانت القراءة محدودة)",
    factThreshold: "الحد",
    criticalAt: "(حرجة عند {n})",
    factPrevious: "الرصد السابق",
    factObserved: "وقت الرصد",
    metricStaleNote: "— تعذّر على آخر فحص الوصول إلى هذا المصدر، لذا هذه آخر قيمة مؤكَّدة.",
    factFirstSeen: "أول ظهور",
    factLatestOccurrence: "آخر حدوث",
    factSourceObservations: "مرات الحدوث",
    factTimeCommitment: "الالتزام الزمني",
    due: "مستحقة {when}",
    wasDue: "كانت مستحقة {when}",
    reasonLabel: "السبب (مطلوب، يُسجَّل في سجل التدقيق)",
    starting: "جارٍ البدء…",
    runsInBackground: "يعمل هذا في الخلفية؛ تُغلق هذه الحالة تلقائيًا عند تعافي السجل.",
    loadingHistory: "جارٍ تحميل السجل…",
    historyFailed: "تعذّر تحميل السجل، لذا ما يظهر هنا ليس السجل الكامل.",
    historyLoadFailed: "تعذّر تحميل سجل هذه الحالة.",
    historyEmpty: "لم يحدث شيء لهذه الحالة منذ فتحها.",
    historyTruncated: "يوجد سجل أقدم مما يظهر هنا.",
    technicalHint: "معرّفات يمكنك ذكرها إذا تواصلت مع الدعم بشأن هذه الحالة.",
    supportReference: "مرجع الدعم",
    supportReferenceHint: "اذكر هذا المرجع إذا تواصلت مع الدعم بشأن هذه الحالة.",
    advancedDiagnostics: "تشخيصات متقدمة",
    identProvider: "المزوّد",
    identJob: "المهمة",
    identRequest: "الطلب",
    identTrace: "التتبّع",
    copyIdentifier: "نسخ {label}",
    copy: "نسخ",
    copied: "تم النسخ",
    remediationQueued: "تم القبول والإدراج في قائمة الانتظار.",
    evidenceRecord: "سجل الدليل {id}",
    backgroundJob: "مهمة في الخلفية",
    closesSourceTruth: "تُغلق هذه الحالة تلقائيًا عند تعافي مصدرها. لا يمكن وضع علامة الحل عليها يدويًا.",
    closesNoDirect: "تتبع هذه الحالة جهة خارج مساحة العمل هذه. لا يمكن وضع علامة الحل عليها هنا.",
    closesOperatorWithNote: "تُغلق هذه الحالة عندما يحلّها مشغّل مع خلاصة مكتوبة تُحفظ في سجلها.",
    closesOperator: "تُغلق هذه الحالة عندما يحلّها مشغّل.",
    owner: "المسؤول",
    takeIt: "تولَّها",
    nobodyElse: "لا يوجد أحد آخر في مساحة العمل هذه يمكنه تولّي العمل التشغيلي بعد.",
  },
  group: {
    whatThisIs: "ما هذا",
    factConditions: "الحالات",
    factAffected: "{unit} المتأثرة",
    factElapsed: "المدة المنقضية",
    factMetricFreshness: "حداثة القياس",
    metricFreshnessNote:
      "آخر تأكيد {when}. لم تكتمل آخر محاولة لقراءة هذا المصدر، لذا القيم أعلاه هي آخر ما رُصد.",
    factLastSeen: "آخر ظهور",
    affectedHeading: "السجلات المتأثرة",
    noRecords: "لا توجد سجلات فردية لعرضها لهذه المجموعة.",
    owned: "مُتولّاة",
    ownedCount: "{n} مُتولّاة",
    viewMore: "عرض المزيد من السجلات المتأثرة",
    loadingAffected: "جارٍ تحميل السجلات المتأثرة…",
    affectedFailed: "تعذّر تحميل تلك السجلات.",
    openRecord: "فتح السجل",
    affected: {
      records: "{n} سجلات متأثرة",
      conditions: "{n} حالات مرصودة بشكل متكرر",
      workflows: "{n} مسارات عمل متأثرة",
      items: "{n} عناصر متأثرة",
    },
    unitWord: {
      records: "السجلات",
      conditions: "الحالات",
      workflows: "مسارات العمل",
      items: "العناصر",
    },
    affectedGeneric: "{n} متأثرة ({unit})",
    threshold: "الحد {n}",
    lastConfirmed: "آخر تأكيد {when}",
    resolvedAgo: "حُلّت {when}",
    lastSeenAgo: "آخر ظهور {when}",
    lastObservedAgo: "آخر رصد قبل {span}",
    lastSampleAgo: "آخر عيّنة قبل {span}",
    window: "النافذة {span}",
  },
  slaExplain: {
    breachedAck: "تجاوزت الوقت الذي حددته مساحة العمل هذه لتولّيها.",
    breachedRes: "تجاوزت الوقت الذي حددته مساحة العمل هذه لحلّها.",
    atRiskAck: "تقترب من الوقت الذي حددته مساحة العمل هذه لتولّيها.",
    atRiskRes: "تقترب من الوقت الذي حددته مساحة العمل هذه لحلّها.",
    onTrackAck: "ضمن الوقت الذي حددته مساحة العمل هذه لتولّيها.",
    onTrackRes: "ضمن الوقت الذي حددته مساحة العمل هذه لحلّها.",
    acknowledged: "تولّاها أحدهم ولم يُفوَّت أي التزام.",
    resolvedLate: "حُلّت، لكن بعد الوقت الذي حددته مساحة العمل هذه.",
    resolvedOnTime: "حُلّت ضمن الوقت الذي حددته مساحة العمل هذه.",
    untracked: "لم يُسجَّل SLA تاريخي لهذا الحادث، لذا لا يمكن الإبلاغ عن أي التزام بشأنه.",
    notApplicable: "لا ينطبق أي التزام زمني على هذه الحالة.",
    promiseAck: "حددت مساحة العمل هذه {hours} لتولّيها.",
    promiseRes: "حددت مساحة العمل هذه {hours} لحلّها.",
    hoursOne: "ساعة واحدة",
    hoursMany: "{n} ساعات",
    missedAck: "مسجّل: لم تُتولَّ هذه الحالة في الوقت المحدد.",
    missedRes: "مسجّل: لم تُحلّ هذه الحالة في الوقت المحدد.",
    missedBoth: "مسجّل: لم تُتولَّ هذه الحالة ولم تُحلّ في الوقت المحدد.",
  },
  timeline: {
    opened: "فُتحت",
    increment: "تكررت",
    occurrence: "تكررت",
    reopened: "أُعيد فتحها",
    acknowledged: "تم الإقرار",
    resolved: "تم الحل",
    suppressed: "كُتمت",
    unsuppressed: "استؤنفت الإشعارات",
    assigned: "تغيّر المسؤول",
    unassigned: "أُزيل المسؤول",
    occurrence_while_suppressed: "تكررت أثناء الكتم",
    occurrence_after_resolution: "تكررت بعد حلها",
    resolved_by_domain_truth: "حُلّت تلقائيًا — زال السبب",
    resolved_by_reconciliation: "أُغلقت بمراجعة النظام",
    rescoped_by_reconciliation: "نُقلت إلى مساحة عملها بمراجعة النظام",
    summary_sanitized_by_reconciliation: "حُدّث الوصف بمراجعة النظام",
    source_corrected_by_reconciliation: "صُحّح التصنيف بمراجعة النظام",
    requires_owner_review: "تحتاج إلى قرار من المسؤول",
    remediation_queued: "طُلبت الاستعادة",
    closed_record_trashed: "أُغلق: نُقل السجل إلى سلة المهملات",
    closed_reclassified: "أُغلق: أُعيد تصنيفه، ولم يُستعد",
    updated: "تحديث",
  },
  views: {
    shared: "مشتركة",
    actionsFor: "إجراءات طريقة العرض {name}",
    rename: "إعادة تسمية طريقة العرض",
    remove: "حذف طريقة العرض",
    deleteTitle: "حذف «{name}»؟",
    deleteSharedBody: "طريقة العرض هذه مشتركة، لذا ستختفي لدى الجميع في مساحة العمل هذه. لا تتأثر الحالات نفسها.",
    deleteBody: "لا تتأثر الحالات نفسها.",
    namePlaceholder: "سمِّ طريقة العرض هذه",
    renamePlaceholder: "أعد تسمية طريقة العرض هذه",
    nameLabel: "اسم طريقة العرض المحفوظة",
    renameLabel: "الاسم الجديد لطريقة العرض المحفوظة",
    share: "مشاركة مع مساحة العمل هذه",
    saveButton: "حفظ",
    renameButton: "إعادة التسمية",
    renameFailed: "تعذّرت إعادة تسمية طريقة العرض هذه. ربما تغيّرت منذ فتحتها.",
    deleteFailed: "تعذّرت إزالة طريقة العرض هذه.",
  },
  readiness: {
    opsTitle: "الوضع التشغيلي",
    database: "قاعدة البيانات",
    reachable: "يمكن الوصول إليها",
    unreachable: "يتعذّر الوصول إليها",
    unresolvedIncidents: "الحوادث غير المحلولة",
    highUnresolved: "خطورة عالية (غير محلولة)",
    criticalUnresolved: "حرجة (غير محلولة)",
    unavailable: "غير متاح",
    evidenceTitle: "جاهزية عمليات الأدلة",
    notSurfaced: "غير معروض على مستوى المؤسسة",
    operatingNormally: "يعمل بشكل طبيعي",
    unresolvedOne: "حادث واحد غير محلول",
    unresolvedMany: "{n} حوادث غير محلولة",
    lastSeenAt: "آخر ظهور {when}",
    evidenceNote:
      "تعكس جاهزية التقارير والحزم والتخزين الحوادث التشغيلية غير المحلولة في تلك الفئات لمساحة العمل المحددة. لا توجد إشارة سلامة على مستوى المؤسسة للختم الزمني والترسيخ، لذا يُذكر وضعهما بصدق على أنه غير معروض هنا.",
    lastChecked: "آخر فحص: {when}",
    opsFailed: "تعذّر تحميل الوضع التشغيلي.",
    evidenceFailed: "تعذّر تحميل جاهزية عمليات الأدلة.",
    rollupFailed: "تعذّر تحميل العمليات في هذه المؤسسة.",
    surfaces: {
      report: { label: "إنشاء التقارير", description: "مسار إعداد تقارير الأدلة بصيغة PDF." },
      package: { label: "إنشاء حزم التحقق", description: "تجميع حزم التحقق القابلة للنقل." },
      storage: { label: "التخزين وقفل الكائنات", description: "توفر تخزين الكائنات والاحتفاظ غير القابل للتعديل." },
      timestamping: { label: "الختم الزمني (TSA)", description: "جهة ختم زمني موثوقة وفق RFC 3161." },
      anchoring: { label: "الترسيخ (OTS)", description: "ترسيخ على سلسلة الكتل عبر OpenTimestamps." },
    },
  },
};

export const operationsDict: Readonly<Record<"en" | "de" | "ar", OperationsCopy>> = {
  en: { ...OPERATIONS_EN, ...OPERATIONS_VOCAB_EN, ...OPERATIONS_DETAIL_EN },
  de: { ...OPERATIONS_DE, ...OPERATIONS_VOCAB_DE, ...OPERATIONS_DETAIL_DE },
  ar: { ...OPERATIONS_AR, ...OPERATIONS_VOCAB_AR, ...OPERATIONS_DETAIL_AR },
};

/** The Operations copy for a locale; English for any locale not written out. */
export function operationsCopyFor(locale: string | null | undefined): OperationsCopy {
  return locale === "de" || locale === "ar" ? operationsDict[locale] : operationsDict.en;
}

/** Fill `{name}` placeholders. Numbers are formatted by the caller. */
export function fillOperationsCopy(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => (k in values ? String(values[k]) : `{${k}}`));
}

// Operations condition titles and summaries: semantic codes written by the
// server, resolved here in en/de/ar (see operations-condition-messages.ts).
export * from "./operations-condition-messages.js";
export * from "./operations-remediation-copy.js";
// The personal notification feed's category / source / tone / read-view
// vocabulary, resolved here in en/de/ar (see notification-presentation.ts).
export * from "./notification-presentation.js";
// Reports & Artifacts: the page's words for its bounded server values (en/de/ar).
export * from "./reports-copy.js";
