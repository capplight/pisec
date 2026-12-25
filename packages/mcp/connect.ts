/**
 * `pisec connect claude-desktop | claude-code` — registers the MCP server in a client.
 * Claude Desktop: edits claude_desktop_config.json (a timestamped backup is written first).
 * Claude Code: prints the `claude mcp add` command (we do not run other programs for the user).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Io } from "../cli/main.ts";
import { defaultDataDir } from "../core/src/paths.ts";

export interface ConnectOptions {
  dataDir: string;
  print: boolean;
  /** Override the Claude Desktop config path (tests, Microsoft Store installs). */
  config?: string;
}

/** Command + args that start `pisec mcp` from the current installation. */
export function mcpLaunch(dataDir: string): { command: string; args: string[] } {
  const exe = process.execPath;
  const isBun = /^bun(\.exe)?$/i.test(basename(exe));
  const args = isBun ? [resolve(process.argv[1] ?? "packages/cli/main.ts"), "mcp"] : ["mcp"];
  if (resolve(dataDir) !== resolve(defaultDataDir())) args.push("--data", resolve(dataDir));
  return { command: exe, args };
}

export function claudeDesktopConfigPath(): string {
  const home = homedir();
  if (process.platform === "win32") return join(process.env.APPDATA || join(home, "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
  if (process.platform === "darwin") return join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  return join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "Claude", "claude_desktop_config.json");
}

/**
 * Quotes one argument for pasting into a terminal. Windows (cmd, PowerShell): double quotes,
 * backslashes stay single. POSIX shells: single quotes.
 */
export function shellQuote(s: string, platform: string = process.platform): string {
  if (platform === "win32") return /[\s"&|<>^()]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
  return /[^\w@%+=:,./-]/.test(s) ? `'${s.replace(/'/g, `'\\''`)}'` : s;
}

export function claudeCodeCommand(dataDir: string): string {
  const l = mcpLaunch(dataDir);
  return `claude mcp add pisec --scope user -- ${[l.command, ...l.args].map((a) => shellQuote(a)).join(" ")}`;
}

/** Adds/updates `mcpServers.pisec` in the Claude Desktop config. Returns the backup path, if any. */
export function writeClaudeDesktopConfig(file: string, dataDir: string): { file: string; backup: string | null } {
  let cfg: Record<string, any> = {};
  let backup: string | null = null;
  if (existsSync(file)) {
    // Some Windows editors save JSON with a UTF-8 BOM: JSON.parse does not accept it.
    const raw = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    try {
      cfg = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      throw new Error(`${file} is not valid JSON; fix or remove it first (nothing was changed)`);
    }
    const servers = (cfg as Record<string, unknown> | null)?.mcpServers;
    if (servers !== undefined && servers !== null && (typeof servers !== "object" || Array.isArray(servers))) {
      throw new Error(`${file}: "mcpServers" is not an object; fix it first (nothing was changed)`);
    }
    backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    copyFileSync(file, backup);
  } else mkdirSync(dirname(file), { recursive: true });
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg)) throw new Error(`${file}: unexpected content`);
  cfg.mcpServers = { ...(cfg.mcpServers ?? {}), pisec: mcpLaunch(dataDir) };
  writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
  return { file, backup };
}

export function connectCommand(client: string | undefined, o: ConnectOptions, io: Io): number {
  if (client === "claude-desktop") {
    const file = o.config ?? claudeDesktopConfigPath();
    const entry = { mcpServers: { pisec: mcpLaunch(o.dataDir) } };
    if (o.print) {
      io.out(`Add this to ${file}:\n${JSON.stringify(entry, null, 2)}`);
      return 0;
    }
    try {
      const r = writeClaudeDesktopConfig(file, o.dataDir);
      io.out(`Updated ${r.file}${r.backup ? ` (backup: ${r.backup})` : ""}.`);
      io.out("Restart Claude Desktop, then ask: \"What did I discuss with ChatGPT about my vacation?\"");
      return 0;
    } catch (e) {
      io.err((e as Error).message);
      return 1;
    }
  }
  if (client === "claude-code") {
    io.out("Run this in a terminal:");
    io.out(claudeCodeCommand(o.dataDir));
    return 0;
  }
  io.err("usage: pisec connect claude-desktop [--print] [--config <file>] | pisec connect claude-code");
  return 2;
}
