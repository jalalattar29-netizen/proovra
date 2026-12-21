"use client";
import { useOptionalLocale } from "./locale-context";
import { sharedUiCopyFor } from "./shared-ui-copy";

export function useSharedUiCopy() {
  return sharedUiCopyFor(useOptionalLocale());
}
