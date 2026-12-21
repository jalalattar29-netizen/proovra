"use client";
import { useExpansionCopy } from "../../../../lib/expansion-copy/use-expansion-copy";

/**
 * Capture — browser screen recording card (getDisplayMedia).
 *
 * Presentation only; the behaviour is `useCaptureScreenRecorder`. The copy is
 * held to what the code proves: the browser asks for permission, the surface
 * is browser-reported, audio only if granted, no device/OS attestation, and
 * the recording is staged like any other file and sealed by the same Finish &
 * Sign path.
 *
 * NO "READY" CARD. Screen in the add-evidence actions opens the browser's
 * chooser directly (one click, inside the user gesture). This card appears
 * only once there is something to show: the chooser is open, a recording is
 * live or waiting to be added, or the last attempt was cancelled or failed.
 * `shouldShowScreenRecorderCard` is that rule, so the page and the tests read
 * one definition.
 */

import { CircleHelp, MonitorUp, Pause, Play, Square, Trash2, X } from "lucide-react";

import type {
  ScreenRecorderState,
  ScreenRecordingFacts,
} from "../_hooks/useCaptureScreenRecorder";
import {screenDisplayFacts} from "../../../../lib/expansion-copy/capture-display";

type Props = {
  state: ScreenRecorderState;
  error: string | null;
  facts: ScreenRecordingFacts;
  hasRecording: boolean;
  /** Recorded time excluding pauses. */
  elapsedMs?: number;
  disabled?: boolean;
  offline?: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onDiscard: () => void;
  onAdd: () => void;
  onClose: () => void;
};

const STATE_TEXT: Record<ScreenRecorderState, string> = {
  unsupported: "Not available in this browser",
  idle: "Nothing was recorded",
  requesting: "Choose a screen, window or tab in your browser's dialog…",
  recording: "Recording",
  paused: "Paused",
  stopped: "Recording stopped — add it to the session or discard it",
  adding: "Adding to the session…",
  failed: "Recording failed",
};

/** The one rule for whether the card is on screen. */
export function shouldShowScreenRecorderCard(state: ScreenRecorderState, error: string | null): boolean {
  if (state === "unsupported") return false;
  if (state === "idle") return Boolean(error);
  return true;
}

export function formatRecordedTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(total / 60).toString().padStart(2, "0");
  const secs = (total % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

/**
 * The limitations, on demand. A native `<details>` so it is keyboard- and
 * screen-reader-operable without any state of its own.
 */
export function CaptureScreenRecordingHelp({ className }: { className?: string }) {
  const expansionCopy = useExpansionCopy();
  return (
    <details data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className={`capture-screen-help ${className ?? ""}`} data-capture-screen-help>
      <summary>
        <CircleHelp size={14} aria-hidden="true" />{expansionCopy.text("About screen recording")}</summary>
      <ul className="capture-screen-card__limits" data-screen-recorder-limitations>
        <li>{expansionCopy.text("Your browser asks which screen, window or tab to share; nothing is recorded before you choose.")}</li>
        <li>{expansionCopy.text("The shared surface is what the browser reports. PROOVRA does not verify it.")}</li>
        <li>{expansionCopy.text("Audio is included only if you allow it in the browser's dialog.")}</li>
        <li>{expansionCopy.text("No device or operating-system attestation: this is a browser recording, uploaded and sealed like any other file in this session.")}</li>
        <li>{expansionCopy.text("Screen recording is a video of what you share. It is not the PROOVRA browser extension's web page capture.")}</li>
      </ul>
    </details>
  );
}

export function CaptureScreenRecorderCard({
  state,
  error,
  facts,
  hasRecording,
  elapsedMs = 0,
  disabled,
  offline,
  onStart,
  onPause,
  onResume,
  onStop,
  onDiscard,
  onAdd,
  onClose,
}: Props) {
  const expansionCopy = useExpansionCopy();
  const live = state === "recording" || state === "paused";
  const closable = !live && state !== "adding" && state !== "requesting";
  return (
    <section data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className={`capture-screen-card ${live ? "is-live" : ""}`}
      data-capture-screen-recorder
      data-screen-recorder-state={state}
      aria-labelledby="capture-screen-recorder-heading"
    >
      <div className="capture-screen-card__head">
        <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id="capture-screen-recorder-heading">
          {expansionCopy.text(live ? (
            <span className="capture-screen-card__live-dot" aria-hidden="true" />
          ) : (
            <MonitorUp size={16} aria-hidden="true" />
          ))}{expansionCopy.text("Screen recording")}</strong>
        {expansionCopy.text(live || state === "stopped" ? (
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-screen-card__time" data-screen-recorder-elapsed aria-label={expansionCopy.text("Recorded time")}>
            {expansionCopy.text(formatRecordedTime(elapsedMs))}
          </span>
        ) : null)}
        {expansionCopy.text(closable ? (
          <button
            type="button"
            className="capture-icon-button"
            onClick={onClose}
            aria-label={expansionCopy.text("Close screen recording")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        ) : null)}
      </div>

      <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-screen-card__state" role="status" aria-live="polite">
        {expansionCopy.text(state === "idle" && error ? error : STATE_TEXT[state])}
      </p>

      {expansionCopy.text(live || state === "stopped" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="capture-screen-card__facts" data-screen-recorder-facts>
          {screenDisplayFacts(facts, expansionCopy.locale)}
        </p>
      ) : null)}

      {expansionCopy.text(offline ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} role="alert">{expansionCopy.text("You are offline. You can record, but adding and uploading need a connection.")}</p>
      ) : null)}

      {expansionCopy.text(error && state !== "idle" ? (
        <p role="alert" className="capture-error-text">
          {expansionCopy.text(error)}
        </p>
      ) : null)}

      {/* Its OWN action row on the canonical action primitives. It used to reuse
          the dropzone's tile grid (.capture-upload-actions) and the legacy audio
          card class, whose !important tile/hover rules turned the primary button
          white-on-white on hover and removed its focus ring. */}
      <div className="capture-screen-card__actions">
        {/* The primary action of each state comes first: Stop while live, Add once stopped. */}
        {expansionCopy.text(live ? (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-primary-action" onClick={onStop} data-screen-recorder-stop>
            <Square size={16} aria-hidden="true" />{expansionCopy.text(" Stop recording")}</button>
        ) : null)}
        {expansionCopy.text(state === "recording" ? (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onPause}>
            <Pause size={16} aria-hidden="true" />{expansionCopy.text(" Pause")}</button>
        ) : null)}
        {expansionCopy.text(state === "paused" ? (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onResume}>
            <Play size={16} aria-hidden="true" />{expansionCopy.text(" Resume")}</button>
        ) : null)}
        {expansionCopy.text(state === "stopped" && hasRecording ? (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-primary-action" onClick={onAdd} disabled={disabled || offline}>{expansionCopy.text("Add recording to session")}</button>
        ) : null)}
        {/* Retry is a fresh click, so the browser receives a new user gesture. */}
        {expansionCopy.text((state === "idle" && error) || state === "failed" ? (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action" onClick={onStart} disabled={disabled}>
            <MonitorUp size={16} aria-hidden="true" />{expansionCopy.text(" Try again")}</button>
        ) : null)}
        {expansionCopy.text(live || state === "stopped" ? (
          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} type="button" className="app-secondary-action app-secondary-action--danger" onClick={onDiscard}>
            <Trash2 size={16} aria-hidden="true" />{expansionCopy.text(" Discard")}</button>
        ) : null)}
      </div>

      <CaptureScreenRecordingHelp />
    </section>
  );
}

export default CaptureScreenRecorderCard;
