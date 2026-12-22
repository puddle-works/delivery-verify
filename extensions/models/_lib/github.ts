/**
 * Reading one GitHub repository with gh, by `gh api` GETs only.
 *
 * @module
 */
import { type Done, type Exec, LIMIT_MS, reasonOf } from "./exec.ts";
import { Unread } from "./part.ts";

/** GitHub refused, with its status when it gave one. */
export class Refused extends Unread {
  /** `status` is GitHub's HTTP status, or null. */
  constructor(message: string, readonly status: number | null) {
    super(message);
  }
}

const SHA = /^[0-9a-f]{40}$/;

/** The most pages read of the record of what moved a branch, 100 to a page. */
const RECORD_PAGES = 10;
/** The most manifest.yaml changes read. */
export const MANIFEST_CHANGES = 100;

/** The manifests read at the same time. */
const AT_ONCE = 8;

/** What a commit's manifest.yaml says, null for what it doesn't. */
export interface Manifest {
  /** The extension its manifest names. */
  name: string | null;
  /** The version its manifest has. */
  version: string | null;
}

/** A commit that changed manifest.yaml. */
export interface ManifestChange extends Manifest {
  /** The commit. */
  sha: string;
  /** The commits before it. */
  parents: string[];
}

/** The value of one top-level field of a manifest.yaml. */
function field(text: string, key: string): string | null {
  const m = text.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"));
  if (!m) return null;
  const v = m[1].trim();
  const quoted = v.match(/^(["'])(.*?)\1/);
  return (quoted ? quoted[2] : v.replace(/\s+#.*$/, "").trim()) || null;
}

/** One repository. Each answer is read once and kept for the run. */
export class Repository {
  readonly #kept = new Map<string, Promise<unknown>>();
  #until = Infinity;

  /** `claimed` is owner/name, already checked to be one. */
  constructor(readonly exec: Exec, readonly claimed: string) {}

  /** Give every read from now on this long in all. */
  within(ms: number): void {
    this.#until = Date.now() + ms;
  }

  async #gh(args: string[]): Promise<Done> {
    const left = Math.min(LIMIT_MS, this.#until - Date.now());
    if (left <= 0) throw new Unread("reading GitHub took too long");
    const r = await this.exec("gh", ["api", ...args], left);
    if (r.code === 0 && r.failure === null) return r;
    const status = r.stderr.match(/\(HTTP (\d{3})\)/)?.[1];
    throw new Refused(
      `gh could not read it: ${reasonOf(r)}`,
      status ? Number(status) : null,
    );
  }

  #once<T>(key: string, read: () => Promise<T>): Promise<T> {
    if (!this.#kept.has(key)) this.#kept.set(key, read());
    return this.#kept.get(key) as Promise<T>;
  }

  /** GET a path; null when GitHub answers one of `absent`. */
  #get<T>(path: string, absent: number[] = []): Promise<T | null> {
    return this.#once(path, async () => {
      try {
        return parse<T>((await this.#gh([path])).stdout);
      } catch (error) {
        if (
          error instanceof Refused && error.status !== null &&
          absent.includes(error.status)
        ) return null;
        throw error;
      }
    });
  }

  /** Its name now and its default branch. Everything else asks this first, so that a 404 there means "not there". */
  async about(): Promise<{ name: string; defaultBranch: string }> {
    const r = await this.#get<{ full_name?: string; default_branch?: string }>(
      `repos/${this.claimed}`,
      [404],
    );
    if (r === null) {
      throw new Unread(
        `GitHub has no repository ${this.claimed} that gh can see`,
      );
    }
    if (!r.full_name || !r.default_branch) {
      throw new Unread("GitHub gave no answer that could be read");
    }
    return { name: r.full_name, defaultBranch: r.default_branch };
  }

  /** A branch's head, or null when there is no such branch. */
  async head(branch: string): Promise<string | null> {
    const { name } = await this.about();
    const path = branch.split("/").map(encodeURIComponent).join("/");
    const r = await this.#get<{ ref?: string; object?: { sha?: string } }>(
      `repos/${name}/git/ref/heads/${path}`,
      [404],
    );
    if (r === null) return null;
    if (r.ref !== `refs/heads/${branch}` || !SHA.test(r.object?.sha ?? "")) {
      throw new Unread("GitHub gave no answer that could be read");
    }
    return r.object!.sha!;
  }

  /** The default branch's head. */
  async mainHead(): Promise<string> {
    const { defaultBranch } = await this.about();
    const head = await this.head(defaultBranch);
    if (head === null) throw new Unread(`it has no branch ${defaultBranch}`);
    return head;
  }

  /** The whole SHA of a commit, or null when GitHub finds no single one. */
  async commit(start: string): Promise<string | null> {
    const { name } = await this.about();
    const r = await this.#get<{ sha?: string }>(
      `repos/${name}/commits/${start}`,
      [404, 422],
    );
    // GitHub also takes a branch's name here, which can look like a short SHA.
    return r?.sha?.startsWith(start) ? r.sha : null;
  }

  /** The branches whose head a commit is. */
  async headOf(sha: string): Promise<string[]> {
    const { name } = await this.about();
    const r = await this.#get<Array<{ name: string }>>(
      `repos/${name}/commits/${sha}/branches-where-head`,
    );
    return r!.map((b) => b.name);
  }

  /** This repository's own pull requests a commit belongs to. */
  async pullsOf(sha: string): Promise<number[]> {
    const { name } = await this.about();
    const r = await this.#get<
      Array<{ number: number; base?: { repo?: { full_name?: string } } }>
    >(`repos/${name}/commits/${sha}/pulls`);
    return r!.filter((p) => p.base?.repo?.full_name === name)
      .map((p) => p.number);
  }

  /** A pull request, or null when there is none of that number. */
  async pull(number: number): Promise<
    {
      merged: boolean;
      state: string;
      mergeCommit: string | null;
      mergedAt: string | null;
      base: string;
    } | null
  > {
    const { name } = await this.about();
    const r = await this.#get<{
      merged?: boolean;
      state?: string;
      merge_commit_sha?: string | null;
      merged_at?: string | null;
      base?: { ref?: string };
    }>(`repos/${name}/pulls/${number}`, [404]);
    if (r === null) return null;
    if (typeof r.merged !== "boolean" || !r.state) {
      throw new Unread("GitHub gave no answer that could be read");
    }
    return {
      merged: r.merged,
      state: r.state,
      mergeCommit: r.merge_commit_sha ?? null,
      mergedAt: r.merged_at ?? null,
      base: r.base?.ref ?? "",
    };
  }

  /** Whether `commit` is `head` or an ancestor of it. */
  async has(head: string, commit: string): Promise<boolean> {
    if (head === commit) return true;
    const { name } = await this.about();
    let r: { status?: string } | null;
    try {
      r = await this.#get(
        `repos/${name}/compare/${commit}...${head}?per_page=1`,
      );
    } catch (error) {
      // How GitHub answers for two histories with nothing in common.
      if (
        error instanceof Refused && error.status === 404 &&
        error.message.includes("No common ancestor")
      ) return false;
      throw error;
    }
    switch (r!.status) {
      case "ahead":
      case "identical":
        return true;
      case "behind":
      case "diverged":
        return false;
      default:
        throw new Unread("GitHub's comparison could not be read");
    }
  }

  /** Every push and merge that moved the default branch, newest first, as far as it is read. */
  #moves(): Promise<Array<{ timestamp: string; after: string }>> {
    return this.#once("moves", async () => {
      const { name, defaultBranch } = await this.about();
      const all: Array<{ timestamp: string; after: string }> = [];
      let cursor = "";
      for (let page = 0; page < RECORD_PAGES; page++) {
        const { stdout } = await this.#gh([
          "-i",
          `repos/${name}/activity?ref=${
            encodeURIComponent(`refs/heads/${defaultBranch}`)
          }&per_page=100${cursor}`,
        ]);
        const split = stdout.search(/\r?\n\r?\n/);
        all.push(...parse<typeof all>(stdout.slice(Math.max(split, 0))));
        const next = stdout.slice(0, Math.max(split, 0))
          .match(/^link:.*<([^>]+)>;\s*rel="next"/im)?.[1];
        const after = next && new URL(next).searchParams.get("after");
        if (!after) break;
        cursor = `&after=${encodeURIComponent(after)}`;
      }
      return all;
    });
  }

  /** The default branch's head at a time, or null when the record doesn't say. */
  async headAt(time: string): Promise<string | null> {
    const at = Date.parse(time);
    if (Number.isNaN(at)) return null;
    const move = (await this.#moves()).find((m) =>
      Date.parse(m.timestamp) <= at
    );
    // All zeros: the branch was deleted then.
    return move && SHA.test(move.after) && !/^0+$/.test(move.after)
      ? move.after
      : null;
  }

  /** What a commit's manifest.yaml says. */
  async manifest(sha: string): Promise<Manifest> {
    const { name } = await this.about();
    const r = await this.#get<{ encoding?: string; content?: string }>(
      `repos/${name}/contents/manifest.yaml?ref=${sha}`,
      [404],
    );
    if (r === null) return { name: null, version: null };
    if (r.encoding !== "base64" || typeof r.content !== "string") {
      throw new Unread("GitHub's manifests could not be read");
    }
    const bytes = Uint8Array.from(
      atob(r.content.replace(/\s/g, "")),
      (c) => c.charCodeAt(0),
    );
    const text = new TextDecoder().decode(bytes);
    return { name: field(text, "name"), version: field(text, "version") };
  }

  /** The newest changes to manifest.yaml in the default branch, and whether there are more. */
  manifestChanges(): Promise<{ list: ManifestChange[]; more: boolean }> {
    return this.#once("manifest", async () => {
      const { name } = await this.about();
      const head = await this.mainHead();
      const commits = parse<Array<{ sha: string; parents: { sha: string }[] }>>(
        (await this.#gh([
          `repos/${name}/commits?path=manifest.yaml&sha=${head}&per_page=${MANIFEST_CHANGES}`,
        ])).stdout,
      );
      if (
        !commits.every((c) =>
          [c, ...c.parents].every((one) => SHA.test(one.sha))
        )
      ) throw new Unread("GitHub gave no answer that could be read");
      const list: ManifestChange[] = [];
      for (let i = 0; i < commits.length; i += AT_ONCE) {
        list.push(
          ...await Promise.all(
            commits.slice(i, i + AT_ONCE).map(async (c) => ({
              ...await this.manifest(c.sha),
              sha: c.sha,
              parents: c.parents.map((p) => p.sha),
            })),
          ),
        );
      }
      return { list, more: commits.length >= MANIFEST_CHANGES };
    });
  }
}

/** JSON as `T`, or an answer that couldn't be read. */
function parse<T>(text: string): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Said below.
  }
  if (typeof value !== "object" || value === null) {
    throw new Unread("GitHub gave no answer that could be read");
  }
  return value as T;
}
