/** OS-standard data folder. Override with PISEC_HOME or --data. */
import { homedir } from "node:os";
import { join } from "node:path";

export function defaultDataDir(): string {
  if (process.env.PISEC_HOME) return process.env.PISEC_HOME;
  const home = homedir();
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA || join(home, "AppData", "Local"), "Pisec");
  if (process.platform === "darwin") return join(home, "Library", "Application Support", "Pisec");
  return join(process.env.XDG_DATA_HOME || join(home, ".local", "share"), "pisec");
}
