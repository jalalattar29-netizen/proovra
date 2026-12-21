/**
 * AUD-0015 — this public segment's content is the page's one `<main>`.
 * The page itself must not render another; see PublicMain in MarketingPage.
 */
export { PublicMainLayout as default } from "../../components/marketing/page-shell/MarketingPage";

import {trustMetadata} from "../../lib/assurance-copy/server-metadata";
export async function generateMetadata(){return trustMetadata();}
