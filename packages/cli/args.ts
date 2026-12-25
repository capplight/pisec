/** Tiny argument parser: positional args, --flag, --key value, --key=value. */
export interface Args {
  _: string[];
  flags: Record<string, string | true>;
}

export function parseArgs(argv: string[], booleans: string[] = []): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { out._.push(...argv.slice(i + 1)); break; }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) out.flags[a.slice(2, eq)] = a.slice(eq + 1);
      else {
        const k = a.slice(2);
        if (booleans.includes(k) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) out.flags[k] = true;
        else out.flags[k] = argv[++i];
      }
    } else out._.push(a);
  }
  return out;
}

export const str = (v: string | true | undefined): string | undefined => (typeof v === "string" ? v : undefined);
