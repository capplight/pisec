/** Personal data filter (filled in by the PII step). */
export type PiiMode = "mask" | "off";

export function resolvePiiMode(flag: string | undefined | null, setting: string | null): PiiMode {
  const v = flag ?? setting ?? "mask";
  return v === "off" ? "off" : "mask";
}

export function makePiiTransform(_mode: PiiMode): (s: string) => string {
  return (s) => s;
}
