// A tool's answer as text for the model, never cut silently. The old code did
// JSON.stringify(out).slice(0, 30000): past ~33 elevators the list ended
// mid-record with nothing saying so, and the assistant would total or count from
// the part it saw — confidently wrong (stress test, 2026-11-28). Now a list that
// doesn't fit is cut at a whole item and SAYS how much is missing and what to do.
export const TOOL_TEXT_LIMIT = 30000;

export function fitToolResult(out: unknown, limit = TOOL_TEXT_LIMIT): string {
  const full = JSON.stringify(out) ?? "null";
  if (full.length <= limit) return full;
  if (Array.isArray(out)) {
    const items: unknown[] = [];
    let size = 400; // room for the wrapper below
    for (const it of out) {
      const s = JSON.stringify(it).length + 1;
      if (size + s > limit) break;
      items.push(it);
      size += s;
    }
    return JSON.stringify({
      truncated: true,
      shown: items.length,
      total: out.length,
      note: `Only the first ${items.length} of ${out.length} fit. Do NOT count or total from this partial list — narrow it with a search (building, account, city, OK #), or use get_overview for counts and money totals, and tell the user if the answer may be incomplete.`,
      items,
    });
  }
  return JSON.stringify({
    truncated: true,
    note: "This answer was too long and is cut off — don't rely on anything that may be missing; ask for something narrower.",
    partial: full.slice(0, limit - 300),
  });
}
