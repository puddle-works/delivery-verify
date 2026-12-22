/**
 * What the registry has of one extension: its latest versions by the signed-in
 * `swamp extension info`, and every published version by the registry's public
 * page, which has nothing of a private extension.
 *
 * @module
 */
import { type Exec, LIMIT_MS } from "./exec.ts";
import { Unread } from "./part.ts";
import { askSwamp } from "./swamp.ts";

/** One GET of a public page. `status` is 0 when it could not be read. */
export type Page = (url: string) => Promise<{ status: number; body: string }>;

/** Where the registry's public pages are. */
const PAGES = "https://swamp-club.com/api/v1/extensions";
/** The most pages of versions read. */
const MOST_PAGES = 50;

/** Read a real page: a GET with no sign-in. */
export const page: Page = async (url) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(LIMIT_MS) });
    return { status: r.status, body: await r.text() };
  } catch {
    return { status: 0, body: "" };
  }
};

/** A published version. */
export interface Version {
  /** Its version. */
  version: string;
  /** When it was published, or null when the registry didn't say. */
  at: string | null;
  /** Whether it was yanked since. */
  yanked: boolean;
}

/** The versions the registry lists, and why any may be missing from the list. */
export type Versions =
  | { kind: "private" }
  | { kind: "listed"; list: Version[]; missing: string | null };

/** How two versions of numbers and dots stand, or null when either is not one. */
export function compareVersions(a: string, b: string): number | null {
  if (![a, b].every((v) => /^\d+(\.\d+)*$/.test(v))) return null;
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

const text = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

/** One extension in the registry. Each answer is read once and kept. */
export class Extension {
  #info?: Promise<{
    latest: string | null;
    newest: string[];
    repository: string | null;
  }>;
  #versions?: Promise<Versions>;

  /** `name` is @collective/name, already checked to be one. */
  constructor(
    readonly exec: Exec,
    readonly get: Page,
    readonly name: string,
  ) {}

  /** Its latest version, the latest of each channel, and its repository. */
  info() {
    return this.#info ??= (async () => {
      const r = await askSwamp(this.exec, ["extension", "info", this.name]);
      if (r.error !== null) {
        throw new Unread(
          /not found in the registry/i.test(r.error)
            ? "the extension was not found; it was never published, or is private and not visible to this sign-in"
            : `swamp could not read the registry: ${r.error}`,
        );
      }
      const of = (key: string) => text(r.body[key]);
      const newest = ["latestVersion", "latestRc", "latestBeta"].map(of)
        .filter((v) => v !== null);
      if (newest.length === 0) {
        throw new Unread("the registry gives no version of it");
      }
      return {
        latest: of("latestVersion") ?? newest[0],
        newest,
        repository: of("repository"),
      };
    })();
  }

  /** Every published version, as far as the public pages can be read. */
  versions(): Promise<Versions> {
    return this.#versions ??= (async () => {
      const about = await this.get(`${PAGES}/${this.name}`);
      if (about.status === 404) return { kind: "private" };
      const unread = "the registry's list of versions could not be read";
      const list: Version[] = [];
      const seen = new Set<string>();
      const read = async (n: number) => {
        const r = await this.get(`${PAGES}/${this.name}/versions?page=${n}`);
        try {
          const body = JSON.parse(r.body);
          if (r.status !== 200 || !Array.isArray(body.versions)) return null;
          return {
            versions: body.versions as Array<Record<string, unknown>>,
            total: Number(body.meta?.total),
            perPage: Number(body.meta?.perPage),
          };
        } catch {
          return null;
        }
      };
      const first = about.status === 200 ? await read(1) : null;
      if (!first || !(first.total >= 0) || !(first.perPage > 0)) {
        return { kind: "listed", list, missing: unread };
      }
      const pages = Math.ceil(first.total / first.perPage);
      const got = [first];
      let failed = false;
      for (let n = 2; n <= Math.min(pages, MOST_PAGES); n += 5) {
        const some = await Promise.all(
          Array.from(
            { length: Math.min(5, Math.min(pages, MOST_PAGES) - n + 1) },
            (_, i) => read(n + i),
          ),
        );
        for (const p of some) {
          if (p) got.push(p);
          else failed = true;
        }
      }
      for (const v of got.flatMap((p) => p.versions)) {
        const version = text(v.version);
        if (!version || seen.has(version)) continue;
        seen.add(version);
        list.push({
          version,
          at: text(v.publishedAt),
          yanked: text(v.yankedAt) !== null,
        });
      }
      return {
        kind: "listed",
        list,
        missing: failed
          ? unread
          : pages > MOST_PAGES
          ? `only its newest ${list.length} versions were read`
          : list.length < first.total
          ? unread
          : null,
      };
    })();
  }
}
