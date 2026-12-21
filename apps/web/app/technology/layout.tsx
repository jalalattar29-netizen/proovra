import {expansionMetadata} from "../../lib/expansion-copy/server-metadata";
export async function generateMetadata(){return expansionMetadata({"title":"Technology — PROOVRA","description":"PROOVRA combines cryptographic fingerprints, trusted timestamp context, custody history, governed access, independent verification, and reviewer-ready reporting into one evidence operations architecture."});}
/**
 * AUD-0015 — this public segment's content is the page's one `<main>`.
 * The page itself must not render another; see PublicMain in MarketingPage.
 */
export { PublicMainLayout as default } from "../../components/marketing/page-shell/MarketingPage";
