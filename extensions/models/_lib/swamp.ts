/**
 * Asking swamp something, as JSON and without telemetry.
 *
 * @module
 */
import { type Exec, LIMIT_MS, oneLine, reasonOf } from "./exec.ts";

/** What swamp answered, or what went wrong. */
export interface Answer {
  /** Its JSON answer. */
  body: Record<string, unknown>;
  /** Null when it answered. */
  error: string | null;
}

function json(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text);
    return typeof v === "object" && v !== null ? v : null;
  } catch {
    return null;
  }
}

/** Run one reading swamp command. swamp prints an error as JSON too, on either stream. */
export async function askSwamp(exec: Exec, args: string[]): Promise<Answer> {
  const r = await exec(
    "swamp",
    [...args, "--json", "--no-telemetry"],
    LIMIT_MS,
  );
  const failed = (error: string) => ({ body: {}, error });
  if (r.failure !== null) return failed(reasonOf(r));
  const body = json(r.stdout) ?? json(r.stderr);
  if (typeof body?.error === "string") return failed(oneLine(body.error));
  if (r.code !== 0) return failed(reasonOf(r));
  return body ? { body, error: null } : failed("its answer could not be read");
}
