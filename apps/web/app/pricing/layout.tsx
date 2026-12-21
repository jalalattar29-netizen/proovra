import {expansionMetadata} from "../../lib/expansion-copy/server-metadata";
export async function generateMetadata(){return expansionMetadata({"title":"Pricing & Plans — PROOVRA","description":"Flexible plans for professionals, teams, and enterprise organizations that require trusted evidence operations."});}
/**
 * AUD-0015 — this public segment's content is the page's one `<main>`.
 * The page itself must not render another; see PublicMain in MarketingPage.
 */
export { PublicMainLayout as default } from "../../components/marketing/page-shell/MarketingPage";
