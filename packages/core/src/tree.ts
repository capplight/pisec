/** Helpers for message trees (branches). */
import type { OcaMessage } from "./oca.ts";

/**
 * Removes parent links that would form a cycle. Linear: every message is walked at most once
 * (0 = not seen, 1 = on the current walk, 2 = known to lead to a root). In a cycle the link
 * from its first message reached on the walk is cut, so messages hanging below stay attached.
 */
export function breakCycles(msgs: Map<string, OcaMessage>) {
  const byId = new Map([...msgs.values()].map((m) => [m.id, m]));
  const state = new Map<string, 1 | 2>();
  const path: OcaMessage[] = [];
  for (const start of byId.values()) {
    if (state.has(start.id)) continue;
    let cur: OcaMessage | undefined = start;
    while (cur && !state.has(cur.id)) {
      state.set(cur.id, 1);
      path.push(cur);
      cur = cur.parent ? byId.get(cur.parent) : undefined;
    }
    if (cur && state.get(cur.id) === 1) cur.parent = null; // back on this walk: a cycle, entered at `cur`
    for (const m of path) state.set(m.id, 2);
    path.length = 0;
  }
}

/** Parents before children; siblings by time. */
export function orderMessages(msgs: OcaMessage[]): OcaMessage[] {
  const kids = new Map<string | null, OcaMessage[]>();
  const ids = new Set(msgs.map((m) => m.id));
  for (const m of msgs) {
    const p = m.parent && ids.has(m.parent) ? m.parent : null;
    (kids.get(p) ?? kids.set(p, []).get(p)!).push(m);
  }
  const t = (m: OcaMessage) => (m.created_at ? Date.parse(m.created_at) : 0);
  for (const arr of kids.values()) arr.sort((a, b) => t(a) - t(b));
  const out: OcaMessage[] = [];
  const stack = [...(kids.get(null) ?? [])].reverse();
  while (stack.length) {
    const m = stack.pop()!;
    out.push(m);
    const ch = kids.get(m.id);
    if (ch) for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
  }
  return out;
}
