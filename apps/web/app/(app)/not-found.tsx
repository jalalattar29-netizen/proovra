"use client";
import {RouteErrorLocaleScope} from "../../lib/public-completion-copy/RouteErrorLocaleScope";
import {usePublicCompletionCopy as useExpansionCopy} from "../../lib/public-completion-copy/use-public-completion-copy";

import { useRouter } from "next/navigation";

import { ProovraSystemState } from "../../components/feedback/ProovraSystemState";

/**
 * Authenticated not-found boundary. Any `notFound()` raised inside the
 * `(app)` route group resolves HERE, so it renders INSIDE the App Shell
 * (sidebar + app header + workspace context stay mounted via the
 * `(app)/layout.tsx`). Recovery actions stay in-app — never the public
 * marketing site — so the user never appears signed out.
 */
function AppNotFoundContent() {
  const expansionCopy = useExpansionCopy();
  const router = useRouter();

  return (
    <ProovraSystemState
      kind="not-found"
      context="authenticated"
      testId="app-not-found"
      message={expansionCopy.text("The page may have moved or been renamed, or you may not have access to it in this workspace. Your session and evidence data are unaffected.")}
      actions={[
        { label: expansionCopy.text("Return to dashboard"), href: "/home", variant: "primary" },
        { label: expansionCopy.text("Go back"), onClick: () => router.back(), variant: "secondary" },
        {
          label: expansionCopy.text("Contact support"),
          href: "/support",
          variant: "text",
          external: true,
        },
      ]}
    />
  );
}

export default function AppNotFound(){return <RouteErrorLocaleScope><AppNotFoundContent/></RouteErrorLocaleScope>;}
