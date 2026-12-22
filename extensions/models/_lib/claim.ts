/**
 * A claim: tidied, checked to be one that can be looked up, and named.
 *
 * @module
 */

/** The fields of a claim, as the run method takes them. */
export interface Claim {
  repository: string;
  branch: string;
  commit: string;
  pullRequest: number;
  extension: string;
  extensionVersion: string;
  consumers: string;
  request: number;
  requestStatus: string;
  handoff: string;
}

/** The consumer repos named, without repeats. */
export const consumersOf = (claim: Claim): string[] => [
  ...new Set(
    claim.consumers.split(",").map((s) => s.trim()).filter((s) => s !== ""),
  ),
];

/** A status as Capture writes it. */
export const statusOf = (status: string): string =>
  status.trim().toLowerCase().replace(/[\s_-]+/g, "_");

/** The same claim, without spaces round its fields or letter case that means nothing. */
export function tidy(claim: Claim): Claim {
  const c = Object.fromEntries(
    Object.entries(claim).map(([k, v]) => [
      k,
      typeof v === "string" ? v.trim() : v,
    ]),
  ) as unknown as Claim;
  return {
    ...c,
    commit: c.commit.toLowerCase(),
    // The registry and swamp write names in lower case.
    extension: c.extension.toLowerCase(),
    consumers: consumersOf(c).join(","),
    requestStatus: statusOf(c.requestStatus),
  };
}

/** A git branch name that can be asked for. */
const isBranch = (b: string): boolean =>
  // deno-lint-ignore no-control-regex
  !/[\u0000-\u0020\u007f~^:?*[\\]|\.\.|@\{|\/\/|\.lock(\/|$)|(^|\/)\.|^[-/]|[/.]$/
    .test(b);
/** A name that is one folder. */
const isName = (n: string): boolean =>
  /^[\w.-]+$/.test(n) && !/^\.\.?$/.test(n);

/** Refuse a tidied claim that is malformed, incomplete or has nothing to check. */
export function refuse(c: Claim): void {
  const must = (ok: boolean, message: string) => {
    if (!ok) throw new Error(`This claim can't be checked: ${message}`);
  };
  const given = {
    branch: c.branch !== "",
    commit: c.commit !== "",
    pullRequest: c.pullRequest !== 0,
  };
  for (const [field, is] of Object.entries(given)) {
    must(!is || c.repository !== "", `${field} needs repository.`);
  }
  const repo = c.repository.split("/");
  must(
    c.repository === "" ||
      repo.length === 2 && repo.every(isName) && !repo[0].startsWith("-"),
    "repository must be owner/name.",
  );
  must(c.branch === "" || isBranch(c.branch), "branch is no branch name.");
  must(
    c.commit === "" || /^[0-9a-f]{7,40}$/.test(c.commit),
    "commit must be 7 to 40 hex digits.",
  );
  must(c.pullRequest >= 0, "pullRequest must be a number from 1.");
  must(c.request >= 0, "request must be a number from 1.");
  must(
    c.extension === "" ||
      /^@[a-z0-9][\w.-]*(\/[a-z0-9][\w.-]*)+$/i.test(c.extension),
    "extension must be @collective/name.",
  );
  must(
    c.extensionVersion === "" || c.extension !== "",
    "extensionVersion needs extension.",
  );
  must(
    c.extensionVersion === "" || /^[0-9a-z][\w.+-]*$/i.test(c.extensionVersion),
    "extensionVersion is no version.",
  );
  must(
    c.consumers === "" || c.extensionVersion !== "",
    "consumers needs extension and extensionVersion.",
  );
  must(
    consumersOf(c).every((n) => /^(\/|~\/)/.test(n) || isName(n)),
    "consumers must be folder names or full paths.",
  );
  must(
    c.requestStatus === "" || c.request !== 0,
    "requestStatus needs request.",
  );
  const handoff = c.handoff.split("/");
  must(
    c.handoff === "" || handoff.length <= 2 && handoff.every(isName),
    "handoff must be a name or workspace/name.",
  );
  must(
    given.branch || given.commit || given.pullRequest || c.extension !== "" ||
      c.requestStatus !== "" || c.handoff !== "",
    "it gives nothing to check.",
  );
}

/** The name of a tidied claim's record. */
export async function recordName(claim: Claim): Promise<string> {
  const fields = Object.entries(claim).sort(([a], [b]) => a < b ? -1 : 1);
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(fields)),
  );
  return `claim-${
    [...new Uint8Array(hash)].slice(0, 8)
      .map((b) => b.toString(16).padStart(2, "0")).join("")
  }`;
}
