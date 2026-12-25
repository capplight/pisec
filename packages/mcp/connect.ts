import type { Io } from "../cli/main.ts";
/** Client connection helper (implemented in a later step). */
export function connectCommand(_client: string | undefined, _o: { dataDir: string; print: boolean; config?: string }, io: Io): number {
  io.err("pisec connect: not implemented yet");
  return 2;
}
