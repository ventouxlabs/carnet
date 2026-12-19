/** "Updated HH:mm" caption for pull-to-refresh lists. Local 24h time. */
export function formatUpdatedLabel(builtAt: number | null | undefined): string | null {
  if (!builtAt || !Number.isFinite(builtAt) || builtAt <= 0) return null;
  const d = new Date(builtAt);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `Updated ${hh}:${mm}`;
}
