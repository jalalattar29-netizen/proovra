"use client";
import {RouteErrorLocaleScope} from "../../lib/public-completion-copy/RouteErrorLocaleScope";
import {usePublicCompletionCopy as useExpansionCopy} from "../../lib/public-completion-copy/use-public-completion-copy";

import { useEffect } from "react";

import { ProovraSystemState } from "../../components/feedback/ProovraSystemState";
import { captureException } from "../../lib/sentry";

/**
 * Authenticated error boundary for the `(app)` route group. Any uncaught
 * render error inside an operator surface (that isn't caught by a nested
 * section boundary) resolves HERE, so it renders INSIDE the App Shell —
 * sidebar + app header + workspace context stay mounted. Recovery stays
 * in-app; the raw message/stack is never shown (only the opaque digest,
 * via ProovraSupportReference).
 */
function AppErrorContent({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  useEffect(() => {
    captureException(error, { feature: "web_app_error" });
  }, [error]);

  return (
    <ProovraSystemState
      kind="server-error"
      context="authenticated"
      testId="app-error"
      supportReference={error.digest}
      actions={[
        { label: expansionCopy.text("Try again"), onClick: () => reset(), variant: "primary" },
        { label: expansionCopy.text("Return to dashboard"), href: "/home", variant: "secondary" },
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

export default function AppError(props:Parameters<typeof AppErrorContent>[0]){return <RouteErrorLocaleScope><AppErrorContent {...props}/></RouteErrorLocaleScope>;}
