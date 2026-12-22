/**
 * What is on this computer: the version installed in a swamp repo, a Capture
 * request's status in the desk and a handoff in the agent exchange.
 *
 * @module
 */
import { statusOf } from "./claim.ts";
import { type Exec, LIMIT_MS, reasonOf } from "./exec.ts";
import { type Finding, Unread } from "./part.ts";
import { askSwamp } from "./swamp.ts";

/** Whether a version of an extension is installed in the swamp repo at `path`, called `shown`. */
export async function checkInstalled(
  exec: Exec,
  isFolder: (path: string) => Promise<boolean>,
  path: string,
  shown: string,
  extension: string,
  version: string,
): Promise<Finding> {
  if (!await isFolder(path)) throw new Unread("there is no such folder");
  const r = await askSwamp(exec, ["extension", "list", "--repo-dir", path]);
  if (r.error !== null) {
    throw new Unread(
      /^not a swamp repo/i.test(r.error)
        ? "it is not a swamp repo"
        : `swamp could not list its extensions: ${r.error}`,
    );
  }
  if (!Array.isArray(r.body.extensions)) {
    throw new Unread("swamp's list of its extensions could not be read");
  }
  const found = r.body.extensions.find((e) => e?.name === extension)?.version;
  if (found === undefined) {
    return ["contradicted", `${extension} is not installed in ${shown}`];
  }
  return found === version
    ? [
      "confirmed",
      `${extension} ${version} is installed in ${shown}`,
      { installed: version },
    ]
    : [
      "contradicted",
      `${extension} ${version} is not installed in ${shown}; ${found} is`,
      { installed: String(found) },
    ];
}

const REQUESTS = 'modelName=="capture" && specName=="request"';

/** Whether a Capture request has a status, by the desk's latest record of it. */
export async function checkRequest(
  exec: Exec,
  desk: string,
  request: number,
  claimed: string,
): Promise<Finding> {
  if (desk === "") throw new Unread("the desk setting is empty");
  const query = async (where: string, select: string, more: string[] = []) => {
    const r = await askSwamp(exec, [
      "data",
      "query",
      where,
      "--repo-dir",
      desk,
      "--select",
      select,
      ...more,
    ]);
    if (r.error !== null) {
      throw new Unread(`swamp could not read the desk: ${r.error}`);
    }
    if (!Array.isArray(r.body.results)) {
      throw new Unread("swamp's answer about the desk could not be read");
    }
    return r.body.results;
  };
  const found = await query(
    `${REQUESTS} && attributes.number==${request}`,
    '{"status": attributes.status, "record": name, "version": version, "at": createdAt}',
  );
  if (found.length === 0) {
    const any = await query(REQUESTS, "name", ["--limit", "1"]);
    if (any.length === 0) {
      throw new Unread("the desk holds no Capture requests");
    }
    return ["contradicted", `Capture has no request ${request}`];
  }
  if (found.length > 1) {
    throw new Unread(`the desk has ${found.length} requests with that number`);
  }
  const { status, record, version, at } = found[0];
  if (typeof status !== "string") {
    throw new Unread("the desk's record of it has no status");
  }
  const words = (s: string) => statusOf(s).replaceAll("_", " ");
  const evidence = {
    status,
    record: String(record),
    recordVersion: Number(version),
    recordedAt: String(at),
  };
  return statusOf(status) === claimed
    ? [
      "confirmed",
      `Capture request ${request} is ${words(status)}`,
      evidence,
    ]
    : [
      "contradicted",
      `Capture request ${request} is not ${words(claimed)}; it is ${
        words(status)
      }`,
      evidence,
    ];
}

/** Whether a handoff is closed: its ack.md is committed in the exchange. */
export async function checkHandoff(
  exec: Exec,
  isFile: (path: string) => Promise<boolean>,
  exchange: string,
  handoff: string,
): Promise<Finding> {
  if (exchange === "") throw new Unread("the exchange setting is empty");
  const git = async (...args: string[]) => {
    const r = await exec("git", ["-C", exchange, ...args], LIMIT_MS);
    if (r.code !== 0 || r.failure !== null) {
      throw new Unread(`git could not read the exchange: ${reasonOf(r)}`);
    }
    return r.stdout;
  };
  if ((await git("rev-parse", "--show-prefix")).trim() !== "") {
    throw new Unread("the exchange setting is not the top of a git repo");
  }
  const files = (await git(
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    "HEAD",
    "--",
    "workspaces",
  )).split("\0");
  const [name, to] = handoff.split("/").reverse();
  const places = new Map<string, { to: string; has: Set<string> }>();
  let any = false;
  for (const file of files) {
    const m = file.match(
      /^(workspaces\/([^/]+)\/in\/from-[^/]+\/([^/]+))\/(syn|syn-ack|ack)\.md$/,
    );
    if (!m) continue;
    any = true;
    if (m[3] !== name || (to !== undefined && m[2] !== to)) continue;
    const place = places.get(m[1]) ?? { to: m[2], has: new Set() };
    places.set(m[1], place);
    place.has.add(m[4]);
  }
  if (!any) throw new Unread("the exchange holds no handoffs");
  if (places.size === 0) {
    return ["contradicted", `the exchange has no handoff ${handoff}`];
  }
  if (places.size > 1) {
    const names = [...places.values()].map((p) => `${p.to}/${name}`).sort();
    throw new Unread(
      `there are ${places.size} of that name (${names.join(", ")})`,
    );
  }
  const [[folder, place]] = places;
  const shown = `handoff ${place.to}/${name}`;
  const path = `${folder}/ack.md`;
  if (place.has.has("ack")) {
    const [commit, at] = (await git(
      "log",
      "-1",
      "--no-show-signature",
      "--diff-filter=A",
      "--format=%H %cI",
      "HEAD",
      "--",
      path,
    )).trim().split(" ");
    if (!/^[0-9a-f]{40,64}$/.test(commit)) {
      throw new Unread("the commit that closed it was not found");
    }
    return [
      "confirmed",
      `${shown} is closed, by ${commit.slice(0, 7)}`,
      { path, commit, committedAt: at },
    ];
  }
  const state = await isFile(`${exchange}/${path}`)
    ? "its ack.md is not committed"
    : `it is ${place.has.has("syn-ack") ? "claimed" : "open"}`;
  return ["contradicted", `${shown} is not closed; ${state}`, {
    path: folder,
  }];
}
