"use client";
import { useExpansionCopy } from "../../lib/expansion-copy/use-expansion-copy";
import type { RefObject } from "react";

import type { CameraMode, FacingMode } from "../../app/(app)/capture/_lib/types";

type Props = {
  cameraOpen: boolean;
  flashEnabled: boolean;
  cameraMode: CameraMode;
  isRecording: boolean;
  recordingSeconds: number;
  facingMode: FacingMode;
  busy: boolean;
  cameraStarting: boolean;
  cameraError: string | null;
  sessionItemsCount: number;
  videoPreviewRef: RefObject<HTMLVideoElement | null>;
  closeCamera: () => void;
  handleToggleFlash: () => void;
  handleFlipCamera: () => void;
  capturePhotoFromCamera: () => void;
  startVideoRecording: () => void;
  stopVideoRecording: () => void;
  formatRecordingTime: (seconds: number) => string;
};

export function CaptureCameraOverlay({
  cameraOpen,
  flashEnabled,
  cameraMode,
  isRecording,
  recordingSeconds,
  facingMode,
  busy,
  cameraStarting,
  cameraError,
  sessionItemsCount,
  videoPreviewRef,
  closeCamera,
  handleToggleFlash,
  handleFlipCamera,
  capturePhotoFromCamera,
  startVideoRecording,
  stopVideoRecording,
  formatRecordingTime,
}: Props) {
  const expansionCopy = useExpansionCopy();
  if (!cameraOpen) return null;

  return (
    <div data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className={`camera-overlay ${flashEnabled ? "camera-overlay-flash" : ""}`}>
      <video
        ref={videoPreviewRef as RefObject<HTMLVideoElement>}
        autoPlay
        muted={cameraMode !== "VIDEO" || !isRecording}
        playsInline
        className="camera-preview"
      />

      <div className="camera-topbar">
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="camera-icon-btn"
          onClick={closeCamera}
          disabled={busy || cameraStarting}
        >{expansionCopy.text("Close")}</button>

        <div className="camera-topbar-title-group">
          <div className="camera-title">
            {expansionCopy.text(cameraMode === "PHOTO" ? "Capture Photo" : "Record Video")}
          </div>

          {expansionCopy.text(cameraMode === "VIDEO" && isRecording ? (
            <div className="camera-recording-indicator">
              <span className="camera-recording-dot" />{expansionCopy.text("REC ")}{expansionCopy.text(formatRecordingTime(recordingSeconds))}
            </div>
          ) : (
            <div className="camera-subtitle">
              {expansionCopy.text(facingMode === "environment" ? "Rear camera" : "Front camera")}
            </div>
          ))}
        </div>

        <div className="camera-topbar-group camera-topbar-group-right">
          {expansionCopy.text(cameraMode === "PHOTO" ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className={`camera-icon-btn ${flashEnabled ? "active" : ""}`}
              onClick={handleToggleFlash}
              disabled={busy || cameraStarting}
            >{expansionCopy.text("Flash")}</button>
          ) : null)}

          <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            type="button"
            className="camera-icon-btn"
            onClick={handleFlipCamera}
            disabled={busy || cameraStarting || isRecording}
          >{expansionCopy.text("Flip")}</button>
        </div>
      </div>

      <div className="camera-added-pill">{sessionItemsCount}{expansionCopy.text(" added")}</div>

      <div className="camera-bottombar">
        <div className="camera-bottombar-meta">
          {expansionCopy.text(cameraError ? (
            <div className="camera-inline-error">{expansionCopy.text(cameraError)}</div>
          ) : cameraMode === "PHOTO" ? (
            <div className="camera-helper-text">{expansionCopy.text("Capture repeatedly to add multiple photos into one evidence record.")}</div>
          ) : !isRecording ? (
            <div className="camera-helper-text">{expansionCopy.text("Record a clip, it will be auto-added to the same evidence session.")}</div>
          ) : (
            <div className="camera-helper-text">{expansionCopy.text("Recording… ")}{expansionCopy.text(formatRecordingTime(recordingSeconds))}
            </div>
          ))}
        </div>

        <div className="camera-bottombar-actions">
          {expansionCopy.text(cameraMode === "PHOTO" ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="camera-capture-btn"
              onClick={capturePhotoFromCamera}
              disabled={busy || cameraStarting}
            >{expansionCopy.text("Add to Evidence Session")}</button>
          ) : !isRecording ? (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="camera-capture-btn"
              onClick={startVideoRecording}
              disabled={busy || cameraStarting}
            >{expansionCopy.text("Record")}</button>
          ) : (
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="camera-capture-btn danger"
              onClick={stopVideoRecording}
              disabled={busy}
            >{expansionCopy.text("Stop & Add")}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
