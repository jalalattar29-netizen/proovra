/** Inspect coordinate data without mistaking a valid ISO instant for a GPS field. */
export function privateCoordinateDisclosurePaths(value: unknown, coordinates: readonly string[]): string[] {
  const found: string[] = [];
  function visit(item: unknown, path: string): void {
    if (typeof item === "string") {
      const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
      if (iso.test(item) && Number.isFinite(Date.parse(item))) return;
      if (coordinates.some(c => item.includes(c))) found.push(path);
    } else if (typeof item === "number") {
      if (coordinates.some(c => String(item).includes(c) || item === Number(c))) found.push(path);
    } else if (Array.isArray(item)) {
      item.forEach((v, i) => visit(v, path + "[" + i + "]"));
    } else if (item && typeof item === "object") {
      for (const [key, val] of Object.entries(item)) visit(val, path + "." + key);
    }
  }
  visit(value, "$local");
  return found;
}
