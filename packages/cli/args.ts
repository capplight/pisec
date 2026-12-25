/** Tiny argument parser: positional args, --flag, --key value, --key=value. */
export interface Args {
  _: string[];
  flags: Record<string, string | true>;
}

/** Wrong command line: printed as one line, exit code 2. */
export class UsageError extends Error {}

export interface ParseSpec {
  /** Flags without a value. */
  booleans?: string[];
  /** Flags that require a value. When given, any other flag is an error. */
  values?: string[];
  /** Short aliases, e.g. { h: "help" }. */
  aliases?: Record<string, string>;
}

export function parseArgs(argv: string[], spec: ParseSpec | string[] = {}): Args {
  const s: ParseSpec = Array.isArray(spec) ? { booleans: spec } : spec;
  const booleans = s.booleans ?? [];
  const strict = !!s.values;
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (a === "--") { out._.push(...argv.slice(i + 1)); break; }
    const short = /^-([A-Za-z])$/.exec(a);
    if (short && s.aliases?.[short[1]]) a = `--${s.aliases[short[1]]}`;
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const eq = a.indexOf("=");
    const k = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (booleans.includes(k)) {
      if (eq > 0) throw new UsageError(`option --${k} does not take a value`);
      out.flags[k] = true;
      continue;
    }
    if (strict && !s.values!.includes(k)) throw new UsageError(`unknown option --${k} (see pisec --help)`);
    if (eq > 0) out.flags[k] = a.slice(eq + 1);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out.flags[k] = argv[++i];
    else out.flags[k] = true;
    if (strict && (out.flags[k] === true || out.flags[k] === "")) throw new UsageError(`option --${k} requires a value`);
  }
  return out;
}

export const str = (v: string | true | undefined): string | undefined => (typeof v === "string" ? v : undefined);

/** Whole number within [min, max], or the default when absent. */
export function intFlag(v: string | true | undefined, name: string, def: number, min: number, max: number): number {
  const s = str(v);
  if (s === undefined) return def;
  if (!/^\d+$/.test(s) || Number(s) < min || Number(s) > max) throw new UsageError(`--${name} must be a whole number from ${min} to ${max}, got "${s}"`);
  return Number(s);
}

/** One of the allowed values, or the default when absent. */
export function choiceFlag<T extends string>(v: string | true | undefined, name: string, allowed: readonly T[], def?: T): T | undefined {
  const s = str(v);
  if (s === undefined) return def;
  if (!(allowed as readonly string[]).includes(s)) throw new UsageError(`--${name} must be one of ${allowed.join(", ")}, got "${s}"`);
  return s as T;
}

/** YYYY-MM-DD (a real calendar date) or a full ISO date-time. */
export function dateFlag(v: string | true | undefined, name: string): string | undefined {
  const s = str(v);
  if (s === undefined) return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(s);
  const d = m ? new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`) : null;
  const real = !!d && !Number.isNaN(d.getTime()) && d.getUTCMonth() + 1 === Number(m![2]) && d.getUTCDate() === Number(m![3]);
  if (!real || (m![4] && Number.isNaN(Date.parse(s)))) throw new UsageError(`--${name} must be a date like 2024-05-31, got "${s}"`);
  return s;
}
