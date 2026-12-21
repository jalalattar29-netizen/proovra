/**
 * AUD-0015 — this public segment's content is the page's one `<main>`.
 * The page itself must not render another; see PublicMain in MarketingPage.
 */
export { PublicMainLayout as default } from "../../components/marketing/page-shell/MarketingPage";

import {sectorMetadata} from "../../lib/sector-copy/metadata";
export async function generateMetadata(){return sectorMetadata("investigations");}
