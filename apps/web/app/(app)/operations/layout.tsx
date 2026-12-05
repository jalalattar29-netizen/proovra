"use client";

/**
 * OA-27 — the Operations section's sub-navigation, mounted ONCE for
 * `/operations` and every page below it.
 *
 * `/operations` linked to none of its sub-pages, and the sub-pages linked
 * neither back nor to each other. Rendering the row here, above the page
 * boundary, means no page in the section can omit it — the same argument the
 * `/admin` layout makes for the console navigation.
 *
 * This layout GATES NOTHING. Every page keeps its own `PageRouteGate`, and
 * the row lists only destinations the canonical resolver says would load for
 * this actor (lib/navigation/sectionNavigation), so it never advertises a
 * page the actor's role or plan does not include.
 */

import type { ReactNode } from "react";

import { OperationsSubNav } from "../../../components/navigation/SectionSubNav";

export default function OperationsSectionLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <OperationsSubNav />
      {children}
    </>
  );
}
