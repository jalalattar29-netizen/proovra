import {expansionMetadata} from "../../lib/expansion-copy/server-metadata";
export async function generateMetadata(){return expansionMetadata({"title":"About PROOVRA","description":"PROOVRA is building an evidence operations platform for organizations that need digital records to remain understandable, reviewable, and independently verifiable long after they are captured or shared."});}
/**
 * AUD-0015 — this public segment's content is the page's one `<main>`.
 * The page itself must not render another; see PublicMain in MarketingPage.
 */
export { PublicMainLayout as default } from "../../components/marketing/page-shell/MarketingPage";
