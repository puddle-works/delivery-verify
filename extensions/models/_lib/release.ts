/**
 * Whether a published version contains a change, worked out from the default
 * branch's history: the registry doesn't say which commit a version was built
 * from. Whatever the history can't settle is not told.
 *
 * @module
 */
import type { ManifestChange, Repository } from "./github.ts";
import { type Finding, Unread } from "./part.ts";
import { compareVersions, type Extension, type Version } from "./registry.ts";

/** Versions by name, a few of them and then how many more. */
const named = (versions: string[]): string =>
  versions.slice(0, 5).join(", ") +
  (versions.length > 5 ? ` and ${versions.length - 5} more` : "");

/** Said with every answer. */
const HOW = "going by the branch's history, not the published files";
/** The most versions tried when looking for the first that has a change. */
const MOST_TRIED = 30;
/** How long all of GitHub's answers for this part may take. */
const RELEASE_MS = 90_000;

/** The change a claim names: its commit, and how it is called. */
export interface Change {
  /** The whole SHA. */
  sha: string;
  /** How the answer names it. */
  name: string;
}

/** owner/name in lower case of a github.com address, or null. */
function onGitHub(address: string): string | null {
  const m = address.match(
    /^(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i,
  );
  return m ? m[1].toLowerCase() : null;
}

/** The commit that set a version: the earliest with it, or null when none was found for certain. */
async function versionCommit(
  repo: Repository,
  extension: string,
  version: string,
): Promise<string | null> {
  const { list, more } = await repo.manifestChanges();
  // With more changes than were read, one before these may have had the
  // version already, unless an older version was still seen.
  const reached = !more ||
    list.some((c) =>
      c.version !== null && compareVersions(c.version, version) === -1
    );
  if (!reached) return null;
  const set: ManifestChange[] = [];
  for (const c of list) {
    if (c.version !== version || c.name !== extension) continue;
    const before = await Promise.all(c.parents.map((p) => repo.manifest(p)));
    if (!before.some((m) => m.version === version)) set.push(c);
  }
  for (const c of set) {
    const first = await Promise.all(set.map((o) => repo.has(o.sha, c.sha)));
    if (first.every(Boolean)) return c.sha;
  }
  return null;
}

/** Whether one published version has a change, or why it can't be told. */
async function contains(
  repo: Repository,
  extension: string,
  version: Version,
  change: string,
): Promise<{ has: boolean | string; commit?: string }> {
  const { defaultBranch: main } = await repo.about();
  if (version.at === null) {
    return { has: "the registry gives no publish time for it" };
  }
  const then = await repo.headAt(version.at);
  if (then === null) {
    return {
      has:
        `GitHub's record of pushes to ${main} doesn't go back to the publish`,
    };
  }
  const commit = await versionCommit(repo, extension, version.version);
  if (commit === null) {
    return {
      has: `no commit read on ${main} sets that version of it in manifest.yaml`,
    };
  }
  if (!await repo.has(then, commit)) {
    return {
      has: `it was published before the commit that set it reached ${main}`,
    };
  }
  if (!await repo.has(then, change)) return { has: false, commit };
  if (await repo.has(commit, change)) return { has: true, commit };
  return {
    has:
      `it reached ${main} between the commit that set the version and the publish`,
    commit,
  };
}

/** Published versions that weren't yanked, oldest first. */
const byTime = (list: Version[]) =>
  list.filter((v) => !v.yanked && v.at !== null)
    .sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!));

/** Check whether `version` (or, when empty, any version) of an extension has a change. */
export async function checkRelease(
  repo: Repository,
  extension: Extension,
  version: string,
  change: Change,
): Promise<Finding> {
  const [{ repository }, versions, about] = await Promise.all([
    extension.info(),
    extension.versions(),
    repo.about(),
  ]);
  if (versions.kind === "private") {
    throw new Unread(
      "the extension is private, so the registry gives no publish time",
    );
  }
  const { list, missing } = versions;
  const claimed = list.find((v) => v.version === version);
  if (version !== "" && !claimed) {
    throw new Unread(missing ?? "that version is not published");
  }
  if (repository === null) {
    throw new Unread("the registry names no repository for it");
  }
  if (onGitHub(repository) !== about.name.toLowerCase()) {
    throw new Unread(`the registry says it comes from ${repository}`);
  }
  repo.within(RELEASE_MS);
  const main = about.defaultBranch;
  if (!await repo.has(await repo.mainHead(), change.sha)) {
    throw new Unread(
      `it is not on ${main}; if it was squashed, claim its pull request instead`,
    );
  }
  const name = extension.name;
  const evidence = { change: change.sha };
  if (!claimed) {
    if (missing !== null) throw new Unread(missing);
    return await firstWith(repo, name, byTime(list), change);
  }
  const { has, commit } = await contains(repo, name, claimed, change.sha);
  if (typeof has === "string") throw new Unread(has);
  const known = {
    ...evidence,
    versionCommit: commit!,
    publishedAt: claimed.at!,
  };
  if (has) {
    return [
      "confirmed",
      `${name} ${version} contains ${change.name}, ${HOW}`,
      known,
    ];
  }
  const later = byTime(list).filter((v) =>
    Date.parse(v.at!) > Date.parse(claimed.at!)
  );
  const untold: string[] = [];
  let first: string | null = null;
  for (const v of later.slice(0, MOST_TRIED)) {
    const r = await contains(repo, name, v, change.sha);
    if (r.has === true) {
      first = v.version;
      break;
    }
    if (r.has !== false) untold.push(v.version);
  }
  const more = first === null && later.length > MOST_TRIED
    ? `; only the next ${MOST_TRIED} versions were looked at`
    : missing !== null
    ? `; ${missing}`
    : "";
  const where = first !== null
    ? untold.length === 0
      ? `the first version that has it is ${first}`
      : `it is in ${first}, and couldn't be told for the earlier ${
        named(untold)
      }`
    : untold.length === 0
    ? more === ""
      ? "no later version has it"
      : "no later version is known to have it"
    : `no later version is known to have it, but it couldn't be told for ${
      named(untold)
    }`;
  return [
    "contradicted",
    `${name} ${version} does not contain ${change.name}, which reached ${main} after it was published; ${where}${more}, ${HOW}`,
    first === null ? known : { ...known, foundIn: first },
  ];
}

/** The first published version that has a change: newest to oldest, until one that doesn't. */
async function firstWith(
  repo: Repository,
  name: string,
  versions: Version[],
  change: Change,
): Promise<Finding> {
  let first: string | null = null;
  let untold: string[] = [];
  const newest = versions.toReversed();
  let ended = newest.length <= MOST_TRIED;
  const seen: string[] = [];
  for (const v of newest.slice(0, MOST_TRIED)) {
    const { has } = await contains(repo, name, v, change.sha);
    if (has === false) {
      ended = true;
      break;
    }
    if (has === true) {
      first = v.version;
      seen.length = 0;
    } else {
      seen.unshift(v.version);
    }
  }
  untold = seen;
  if (first === null) {
    if (untold.length > 0) {
      throw new Unread(`it couldn't be told for ${named(untold)}`);
    }
    return [
      "contradicted",
      `no published version of ${name} has ${change.name}, ${HOW}`,
      { change: change.sha },
    ];
  }
  const text = untold.length > 0
    ? `${change.name} is in ${name} ${first}, and couldn't be told for the earlier ${
      named(untold)
    }`
    : ended
    ? `${change.name} is in ${name} since ${first}`
    : `${change.name} is in ${name} ${first}; versions before it were not looked at`;
  return [
    "confirmed",
    `${text}, ${HOW}`,
    { change: change.sha, foundIn: first },
  ];
}
