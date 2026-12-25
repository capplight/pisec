/**
 * YYYY-MM-DD or an ISO date-time whose date exists in the calendar. `Date.parse` alone accepts
 * 2024-02-30 and silently moves it to 1 March (QA2-8); the CLI, MCP and web API all use this check.
 */
export function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(s);
  if (!m) return false;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.getUTCMonth() + 1 !== Number(m[2]) || d.getUTCDate() !== Number(m[3])) return false;
  return !m[4] || !Number.isNaN(Date.parse(s));
}
