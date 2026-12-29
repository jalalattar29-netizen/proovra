type InitialState = { otsStatus: string | null; otsProofBase64: string | null };

export async function awaitInitialReportOts(
  initial: InitialState,
  read: () => Promise<{ otsStatus: string | null } | null>,
  timeoutMs: number,
): Promise<void> {
  if (initial.otsStatus != null || initial.otsProofBase64) return;
  const deadline = performance.now() + Math.min(timeoutMs, 30_000);
  let delay = 100;
  for (;;) {
    const row = await read();
    if (!row || row.otsStatus != null) return;
    const remaining = deadline - performance.now();
    if (remaining <= 0) return;
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(delay, remaining)));
    delay = Math.min(delay * 2, 2000);
  }
}
