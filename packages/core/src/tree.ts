/** Helpers for message trees (branches). */
import type { OcaMessage } from "./oca.ts";

/** Removes parent links that would form a cycle. */
export function breakCycles(msgs: Map<string, OcaMessage>) {
  const byId = new Map([...msgs.values()].map((m) => [m.id, m]));
  for (const m of byId.values()) {
    const seen = new Set<string>([m.id]);
    let cur = m.parent ? byId.get(m.parent) : undefined;
    while (cur) {
      if (seen.has(cur.id)) { m.parent = null; break; }
      seen.add(cur.id);
      cur = cur.parent ? byId.get(cur.parent) : undefined;
    }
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
