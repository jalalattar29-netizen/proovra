"use client";
import {RouteErrorLocaleScope} from "../lib/public-completion-copy/RouteErrorLocaleScope";
import {usePublicCompletionCopy as useExpansionCopy} from "../lib/public-completion-copy/use-public-completion-copy";

import { useEffect } from "react";

import { ProovraSystemState } from "../components/feedback/ProovraSystemState";
import { captureException } from "../lib/sentry";

/**
 * Root error boundary — catches failures in public/root segments (the
 * authenticated `(app)` group has its own in-shell boundary). Reassures
 * that data is unchanged, offers retry + a safe public escape, and
 * surfaces the trace id only as a copyable support reference (never a
 * raw message/stack).
 */
function RootErrorContent({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  useEffect(() => {
    captureException(error, { feature: "web_root_error" });
  }, [error]);

  return (
    <ProovraSystemState
      kind="server-error"
      context="public"
      testId="root-error"
      supportReference={error.digest}
      actions={[
        { label: expansionCopy.text("Try again"), onClick: () => reset(), variant: "primary" },
        { label: expansionCopy.text("Go to homepage"), href: "/", variant: "secondary" },
        { label: expansionCopy.text("Contact support"), href: "/support", variant: "text" },
      ]}
    />
  );
}

export default function RootError(props:Parameters<typeof RootErrorContent>[0]){return <RouteErrorLocaleScope><RootErrorContent {...props}/></RouteErrorLocaleScope>;}
