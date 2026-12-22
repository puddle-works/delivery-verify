/**
 * What the tests read in place of GitHub, the registry and swamp: a small
 * world with a commit graph, answered as gh, swamp and the registry's pages
 * answer. The exchange is a real git repo in a temporary folder.
 *
 * @module
 */
import type { Done, Exec } from "./exec.ts";
import type { Page } from "./registry.ts";

/** A finished command, with what a test gives of it. */
export const done = (part: Partial<Done>): Done => ({
  code: 0,
  stdout: "",
  stderr: "",
  failure: null,
  ...part,
});

/** An address with a login in it, put together here so that no scan takes it for a real one. */
export const withLogin = (login: string, rest: string): string =>
  ["https://", login, "\u0040", rest].join("");

/** A whole SHA from a few hex digits. */
export const sha = (start: string): string => start.padEnd(40, "0");

/** A commit: its parents, and the manifest it has. */
export interface FakeCommit {
  parents: string[];
  version?: string;
  name?: string;
}

/** A pull request. */
export interface FakePull {
  merged: boolean;
  state: "open" | "closed";
  mergeCommit?: string;
  base?: string;
  commits?: string[];
}

/** A repository on GitHub. */
export interface FakeRepo {
  /** Its name now, when it was renamed. */
  fullName?: string;
  defaultBranch: string;
  branches: Record<string, string>;
  commits: Record<string, FakeCommit>;
  pulls: Record<number, FakePull>;
  /** What moved the default branch, newest first. */
  moves: Array<{ timestamp: string; after: string }>;
  /** Commits GitHub serves that belong to a fork. */
  forkCommits?: string[];
}

/** An extension in the registry. */
export interface FakeExtension {
  private?: boolean;
  repository?: string | null;
  latest?: string | null;
  rc?: string;
  beta?: string;
  versions: Array<{ version: string; at: string; yanked?: string }>;
}

/** Everything a claim can be checked against. */
export interface World {
  repos: Record<string, FakeRepo>;
  extensions: Record<string, FakeExtension>;
  /** What is installed, by folder; null is a folder that is no swamp repo. */
  installed: Record<string, Record<string, string> | null>;
  /** Capture's requests on the desk, by number. */
  requests: Array<{ number: number; status: string }>;
  /** Commands and pages that fail or hang, by a piece of them. */
  broken: Array<{ match: string; how: Partial<Done> }>;
  /** Every command and page read, as text. */
  calls: string[];
}

/** Whether `a` is `b` or an ancestor of it. */
function reaches(repo: FakeRepo, a: string, b: string): boolean {
  const seen = new Set<string>();
  const todo = [b];
  while (todo.length > 0) {
    const c = todo.pop()!;
    if (c === a) return true;
    if (seen.has(c)) continue;
    seen.add(c);
    todo.push(...(repo.commits[c]?.parents ?? []));
  }
  return false;
}

const http = (status: number, message: string) =>
  done({
    code: 1,
    stdout: JSON.stringify({ message, status: String(status) }),
    stderr: `gh: ${message} (HTTP ${status})\n`,
  });
const ok = (value: unknown) => done({ stdout: JSON.stringify(value) });

function github(world: World, path: string, args: string[]): Done {
  if (path === "graphql") {
    const query = args.find((a) => a.startsWith("query="))!;
    const owner = args.find((a) => a.startsWith("owner="))!.slice(6);
    const name = args.find((a) => a.startsWith("name="))!.slice(5);
    const repo = world.repos[`${owner}/${name}`];
    const repository: Record<string, unknown> = {};
    for (
      const m of query.matchAll(
        /(\w+): object\(expression: "([0-9a-f]{40}):manifest\.yaml"\)/g,
      )
    ) {
      const c = repo.commits[m[2]];
      repository[m[1]] = c?.version === undefined ? null : {
        text: `manifestVersion: 1\nname: "${
          c.name ?? "@acme/widgets"
        }"\nversion: "${c.version}"\n`,
      };
    }
    return ok({ data: { repository } });
  }
  const [, full, rest = ""] = path.match(
    /^repos\/([^/?]+\/[^/?]+)(?:\/(.*))?$/,
  )!;
  const repo = world.repos[full];
  if (!repo) return http(404, "Not Found");
  if (rest === "") {
    return ok({
      full_name: repo.fullName ?? full,
      default_branch: repo.defaultBranch,
    });
  }
  let m = rest.match(/^git\/ref\/heads\/(.+)$/);
  if (m) {
    const branch = m[1].split("/").map(decodeURIComponent).join("/");
    const head = repo.branches[branch];
    return head
      ? ok({ ref: `refs/heads/${branch}`, object: { sha: head } })
      : http(404, "Not Found");
  }
  m = rest.match(/^pulls\/(\d+)$/);
  if (m) {
    const p = repo.pulls[Number(m[1])];
    return p
      ? ok({
        number: Number(m[1]),
        state: p.state,
        merged: p.merged,
        merge_commit_sha: p.mergeCommit ?? null,
        merged_at: p.merged ? "2026-12-01T10:00:00Z" : null,
        base: { ref: p.base ?? repo.defaultBranch },
      })
      : http(404, "Not Found");
  }
  m = rest.match(/^commits\/([0-9a-f]+)(\/.+)?$/);
  if (m) {
    const all = [...Object.keys(repo.commits), ...(repo.forkCommits ?? [])];
    const found = all.filter((c) => c.startsWith(m![1]));
    if (found.length !== 1) {
      return http(422, `No commit found for SHA: ${m[1]}`);
    }
    if (m[2] === "/branches-where-head") {
      return ok(
        Object.entries(repo.branches).filter(([, h]) => h === found[0]).map((
          [name],
        ) => ({ name })),
      );
    }
    if (m[2] === "/pulls") {
      return ok(
        Object.entries(repo.pulls).filter(([, p]) =>
          p.commits?.includes(found[0])
        ).map(([n]) => ({
          number: Number(n),
          base: { repo: { full_name: repo.fullName ?? full } },
        })),
      );
    }
    return ok({ sha: found[0] });
  }
  m = rest.match(/^compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})\?/);
  if (m) {
    const [, a, b] = m;
    const status = a === b
      ? "identical"
      : reaches(repo, a, b)
      ? "ahead"
      : reaches(repo, b, a)
      ? "behind"
      : "diverged";
    return ok({ status });
  }
  m = rest.match(
    /^commits\?path=manifest\.yaml&sha=([0-9a-f]{40})&per_page=100$/,
  );
  if (m) {
    const head = m[1];
    const list = Object.entries(repo.commits).filter(([c, v]) =>
      reaches(repo, c, head) &&
      (v.parents.length === 0
        ? v.version !== undefined
        : v.parents.every((p) =>
          repo.commits[p].version !== v.version ||
          repo.commits[p].name !== v.name
        ))
    ).reverse();
    return ok(
      list.slice(0, 100).map(([c, v]) => ({
        sha: c,
        parents: v.parents.map((p) => ({ sha: p })),
      })),
    );
  }
  m = rest.match(
    /^activity\?ref=refs%2Fheads%2F([^&]+)&per_page=100(?:&after=(\d+))?$/,
  );
  if (m) {
    const from = Number(m[2] ?? 0);
    const next = from + 100;
    const link = next < repo.moves.length
      ? `Link: <https://api.github.com/x?after=${next}>; rel="next"\r\n`
      : "";
    return done({
      stdout: `HTTP/2.0 200 OK\r\n${link}\r\n${
        JSON.stringify(repo.moves.slice(from, next))
      }`,
    });
  }
  throw new Error(`the world has no ${path}`);
}

function swamp(world: World, args: string[]): Done {
  const flags = args.slice(-2).join(" ");
  if (flags !== "--json --no-telemetry") throw new Error(`flags: ${args}`);
  const [a, b, c, d] = args;
  if (a === "extension" && b === "info") {
    const e = world.extensions[c];
    if (!e) {
      return done({
        code: 1,
        stderr: JSON.stringify({
          error: `Extension ${c} not found in the registry.`,
        }),
      });
    }
    return ok({
      name: c,
      latestVersion: e.latest === undefined
        ? e.versions[0]?.version ?? null
        : e.latest,
      latestRc: e.rc ?? null,
      latestBeta: e.beta ?? null,
      repository: e.repository === undefined
        ? "https://github.com/acme/widgets"
        : e.repository,
    });
  }
  if (a === "extension" && b === "list" && c === "--repo-dir") {
    const list = world.installed[d];
    if (!list) {
      return done({
        code: 1,
        stderr: JSON.stringify({
          error: `Not a swamp repository: ${d}. To initialize, run it.`,
        }),
      });
    }
    return ok({
      extensions: Object.entries(list).map(([name, version]) => ({
        name,
        version,
      })),
    });
  }
  if (a === "data" && b === "query") {
    const n = c.match(/attributes\.number==(\d+)$/)?.[1];
    if (args[3] !== "--repo-dir") throw new Error(`args: ${args}`);
    if (!n) return ok({ results: world.requests.slice(0, 1).map(() => "r") });
    return ok({
      results: world.requests.filter((r) => r.number === Number(n)).map((
        r,
      ) => ({
        status: r.status,
        record: `request-${r.number}`,
        version: 3,
        at: "2026-12-01T09:00:00Z",
      })),
    });
  }
  throw new Error(`the world has no swamp ${args}`);
}

/** The world as an {@link Exec}; git is `real`. */
export function execOf(world: World, real: Exec): Exec {
  return (program, args, ms) => {
    const call = `${program} ${args.join(" ")}`;
    world.calls.push(call);
    const broken = world.broken.find((b) => call.includes(b.match));
    if (broken) return Promise.resolve(done({ code: 1, ...broken.how }));
    if (program === "git") return real(program, args, ms);
    if (program === "swamp") return Promise.resolve(swamp(world, args));
    if (args[0] !== "api") throw new Error(call);
    const path = args.find((a, i) => i > 0 && a !== "-i")!;
    return Promise.resolve(github(world, path, args));
  };
}

/** The registry's public pages in the world. */
export function pageOf(world: World): Page {
  return (url) => {
    world.calls.push(`GET ${url}`);
    if (world.broken.some((b) => `GET ${url}`.includes(b.match))) {
      return Promise.resolve({ status: 0, body: "" });
    }
    const m = url.match(
      /^https:\/\/swamp-club\.com\/api\/v1\/extensions\/(@[^?]+?)(\/versions\?page=(\d+))?$/,
    )!;
    const e = world.extensions[m[1]];
    const answer = (status: number, body: unknown) =>
      Promise.resolve({ status, body: JSON.stringify(body) });
    if (!e || e.private) return answer(404, { error: "Extension not found" });
    if (!m[2]) return answer(200, { name: m[1], isPrivate: false });
    const page = Number(m[3]);
    return answer(200, {
      versions: e.versions.slice((page - 1) * 20, page * 20).map((v) => ({
        version: v.version,
        publishedAt: v.at,
        yankedAt: v.yanked ?? null,
      })),
      meta: { total: e.versions.length, page, perPage: 20 },
    });
  };
}
