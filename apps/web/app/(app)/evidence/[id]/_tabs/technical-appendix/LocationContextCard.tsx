/**
 * LocationContextCard — Section 5.
 *
 * Renders the browser/device-reported capture location with an explicit
 * boundary statement. Coordinates are shown to the authenticated reviewer
 * (the same data is in the review-workspace payload and the PDF report),
 * with copy-coordinates and open-map affordances. The card states the
 * canonical location state (recorded / not recorded / not shared /
 * unavailable / invalid); coordinates appear only for a recorded state.
 */

"use client";
import { useEvidenceCopy as useExpansionCopy } from "../../../../../../lib/evidence-copy/use-evidence-copy";

import { MapPin } from "lucide-react";
import { TechnicalAppendixCard } from "./TechnicalAppendixCard";
import {
  AdvisoryNote,
  CopyButton,
  MetadataRows,
} from "./MetadataRow";
import { rows } from "./sections-model";
import { useOptionalLocale } from "../../../../../providers";
import LocationStateNote, {
  readLocationState,
  type LocationStateView,
} from "../../../../../../components/capture-location/LocationStateNote";
import { formatCaptureLocationCoordinate } from "@proovra/shared";

export type SourceCaptureLocation = {
  statusLabel: string;
  description: string;
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  capturedAtUtc: string;
  deviceTimeIso: string | null;
  source: string;
  externalMapUrl: string | null;
  legalBoundary: string;
} | null;

const DEFAULT_BOUNDARY =
  "Location is device/browser-reported and permission-based. It may support context, but it does not independently prove physical presence.";

export function LocationContextCard({
  location: recorded,
  locationState,
}: {
  location: SourceCaptureLocation;
  locationState?: LocationStateView | null;
}) {
  const expansionCopy = useExpansionCopy();
  const state = readLocationState(locationState, recorded, useOptionalLocale());
  // Coordinates only for the canonical RECORDED state.
  const location = state.state === "RECORDED" ? recorded : null;
  const hasCoords =
    location != null && location.lat != null && location.lng != null;

  const coordString = hasCoords
    ? // AUD-47 (2026-10-20) — THE shared coordinate format (six places, trailing zeros trimmed).
      `${formatCaptureLocationCoordinate(location!.lat)}, ${formatCaptureLocationCoordinate(location!.lng)}`
    : null;

  const bodyRows = location
    ? rows([
        {
          label: "Latitude",
          value: location.lat != null ? formatCaptureLocationCoordinate(location.lat) : null,
          mono: true,
        },
        {
          label: "Longitude",
          value: location.lng != null ? formatCaptureLocationCoordinate(location.lng) : null,
          mono: true,
        },
        {
          label: "Accuracy radius",
          value:
            location.accuracyMeters != null
              ? `± ${Math.round(location.accuracyMeters)} m`
              : null,
        },
        { label: "Source", value: location.source },
        { label: "Recorded at (server UTC)", value: location.capturedAtUtc },
      ])
    : [];

  return (
    <TechnicalAppendixCard
      icon={MapPin}
      title={expansionCopy.text("Location")}
      subtitle={state.label}
      testId="ta-section-location"
    >
      {expansionCopy.text(!location ? (
        <div className="ta-empty" data-testid="ta-empty">
          <LocationStateNote location={state} />
        </div>
      ) : (
        <>
          <MetadataRows rows={bodyRows} empty="Location was not provided." />
          {expansionCopy.text(coordString ? (
            <div className="ta-location-actions">
              <span className="ta-location-coords ta-mono">{coordString}</span>
              <CopyButton value={coordString} label={expansionCopy.text("Copy coordinates")} />
              {expansionCopy.text(location.externalMapUrl ? (
                <a data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  className="ta-link-btn"
                  href={location.externalMapUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >{expansionCopy.text("Open map")}</a>
              ) : null)}
            </div>
          ) : null)}
          <AdvisoryNote>{expansionCopy.text(location.legalBoundary || DEFAULT_BOUNDARY)}</AdvisoryNote>
        </>
      ))}
    </TechnicalAppendixCard>
  );
}
