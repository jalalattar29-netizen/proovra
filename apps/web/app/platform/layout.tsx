import {expansionMetadata} from "../../lib/expansion-copy/server-metadata";
export async function generateMetadata(){return expansionMetadata({"title":"Platform — PROOVRA","description":"PROOVRA secures the entire evidence lifecycle — capture, preserve, verify, report, and govern — with cryptographic integrity, tamper-evident custody, and review-ready outputs."});}
/**
 * AUD-0015 — this public segment's content is the page's one `<main>`.
 * The page itself must not render another; see PublicMain in MarketingPage.
 */
export { PublicMainLayout as default } from "../../components/marketing/page-shell/MarketingPage";
