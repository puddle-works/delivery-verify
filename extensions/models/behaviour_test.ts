/**
 * Tests of what a claim is checked against and what is said of each part.
 * GitHub, the registry and swamp are stand-ins; the exchange is a real git
 * repo in a temporary folder.
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
} from "jsr:@std/assert@1.0.19";
import {
  behaviour,
  type GlobalArgs,
  model,
  type Part,
  ResultSchema,
  type RunArgs,
  RunArgsSchema,
} from "./delivery_verify.ts";
import { exec } from "./_lib/exec.ts";
import {
  done,
  execOf,
  type FakeRepo,
  pageOf,
  sha,
  type World,
} from "./_lib/testing.ts";

const EXT = "@acme/widgets";
const HISTORY = "going by the branch's history, not the published files";

/** Main: a1 sets .01.1; a2; a3 sets .02.1; a4; (publish) a5; a6 sets .03.1; (publish) a7. */
function widgets(): FakeRepo {
  return {
    defaultBranch: "main",
    branches: { main: sha("a7"), "feature/x": sha("b1") },
    commits: {
      [sha("a1")]: { parents: [], version: "2026.12.01.1" },
      [sha("a2")]: { parents: [sha("a1")], version: "2026.12.01.1" },
      [sha("b1")]: { parents: [sha("a2")], version: "2026.12.01.1" },
      [sha("a3")]: { parents: [sha("a2")], version: "2026.12.02.1" },
      [sha("a4")]: { parents: [sha("a3")], version: "2026.12.02.1" },
      [sha("a5")]: { parents: [sha("a4")], version: "2026.12.02.1" },
      [sha("a6")]: { parents: [sha("a5")], version: "2026.12.03.1" },
      [sha("a7")]: { parents: [sha("a6")], version: "2026.12.03.1" },
    },
    pulls: {
      12: {
        merged: true,
        state: "closed",
        mergeCommit: sha("a5"),
        commits: [sha("b1")],
      },
      13: { merged: false, state: "open" },
      14: { merged: false, state: "closed" },
    },
    moves: [
      { timestamp: "2026-12-04T11:00:00Z", after: sha("a7") },
      { timestamp: "2026-12-03T11:00:00Z", after: sha("a6") },
      { timestamp: "2026-12-02T11:00:00Z", after: sha("a4") },
      { timestamp: "2026-12-01T11:00:00Z", after: sha("a1") },
    ],
  };
}

function world(): World {
  return {
    repos: { "acme/widgets": widgets() },
    extensions: {
      [EXT]: {
        versions: [
          { version: "2026.12.03.1", at: "2026-12-03T12:00:00.500Z" },
          { version: "2026.12.02.1", at: "2026-12-02T12:00:00.500Z" },
          { version: "2026.12.01.1", at: "2026-12-01T12:00:00.500Z" },
        ],
      },
    },
    installed: {},
    requests: [
      { number: 7, status: "released" },
      { number: 8, status: "ready_for_agreement" },
    ],
    broken: [],
    calls: [],
  };
}

const SETTINGS: GlobalArgs = { root: "~/dev", desk: "/desk", exchange: "" };

/** Check a claim against `w`. */
async function check(
  w: World,
  claim: Partial<RunArgs>,
  settings: Partial<GlobalArgs> = {},
): Promise<Part[]> {
  const old = { ...behaviour };
  behaviour.exec = execOf(w, exec);
  behaviour.page = pageOf(w);
  behaviour.home = () => "/h";
  behaviour.isFolder = (path) =>
    Promise.resolve(path === "/desk" || path in w.installed);
  try {
    return await behaviour.run(RunArgsSchema.parse(claim), {
      ...SETTINGS,
      ...settings,
    });
  } finally {
    Object.assign(behaviour, old);
  }
}

/** The one part of a claim that has one. */
async function only(
  w: World,
  claim: Partial<RunArgs>,
  settings: Partial<GlobalArgs> = {},
): Promise<Part> {
  const parts = await check(w, claim, settings);
  assertEquals(parts.length, 1, JSON.stringify(parts));
  return parts[0];
}
const said = (p: Part) => `${p.verdict}: ${p.text}`;
const part = (parts: Part[], name: Part["part"]) => {
  const found = parts.filter((p) => p.part === name);
  assertEquals(found.length, 1, name);
  return found[0];
};
const repository = "acme/widgets";

// --- pull request, branch, commit ---

Deno.test("AC1: a merged pull request is confirmed with its merge commit", async () => {
  const p = await only(world(), { repository, pullRequest: 12 });
  assertEquals(
    said(p),
    `confirmed: pull request 12 of acme/widgets is merged into main, as ${
      sha("a5").slice(0, 7)
    }`,
  );
  assertEquals(p.evidence.mergeCommit, sha("a5"));
  assertEquals(p.evidence.mergedAt, "2026-12-01T10:00:00Z");
});

Deno.test("a pull request that is open, closed or not there is contradicted", async () => {
  const of = async (pullRequest: number) =>
    said(await only(world(), { repository, pullRequest }));
  assertEquals(
    await of(13),
    "contradicted: pull request 13 of acme/widgets is not merged; it is open",
  );
  assertEquals(
    await of(14),
    "contradicted: pull request 14 of acme/widgets is not merged; it was closed without merging",
  );
  assertEquals(
    await of(99),
    "contradicted: acme/widgets has no pull request 99",
  );
});

Deno.test("AC2: a claimed head that is not the branch's is contradicted with the actual head", async () => {
  const p = await only(world(), {
    repository,
    branch: "main",
    commit: sha("a5"),
  });
  assertEquals(
    said(p),
    `contradicted: main of acme/widgets is not at a500000; its head is ${
      sha("a7")
    }`,
  );
  assertEquals(p.evidence.head, sha("a7"));
});

Deno.test("a branch's real head is confirmed, whole or shortened, in any letter case", async () => {
  for (const commit of [sha("a7"), "A700000", " a7000000 "]) {
    const p = await only(world(), { repository, branch: "main", commit });
    assertEquals(
      said(p),
      `confirmed: main of acme/widgets is at ${sha("a7")}`,
    );
  }
});

Deno.test("a branch that isn't there is contradicted, one alone is confirmed with its head", async () => {
  assertEquals(
    said(
      await only(world(), { repository, branch: "gone", commit: sha("a7") }),
    ),
    "contradicted: acme/widgets has no branch gone now; it may have been deleted",
  );
  assertEquals(
    said(await only(world(), { repository, branch: "feature/x" })),
    `confirmed: feature/x of acme/widgets is there, at ${sha("b1")}`,
  );
});

Deno.test("a commit alone: on main, a branch's head, or in a pull request", async () => {
  const w = world();
  const of = async (commit: string) =>
    said(await only(w, { repository, commit }));
  assertEquals(
    await of("a200000"),
    `confirmed: acme/widgets has ${sha("a2")}, on main`,
  );
  assertEquals(
    await of(sha("b1")),
    `confirmed: acme/widgets has ${sha("b1")}, as the head of feature/x`,
  );
  delete w.repos[repository].branches["feature/x"];
  assertEquals(
    await of(sha("b1")),
    `confirmed: acme/widgets has ${sha("b1")}, in pull request 12`,
  );
});

Deno.test("a branch's head whose history has nothing in common with main's is confirmed", async () => {
  const w = world();
  w.repos[repository].commits[sha("c9")] = { parents: [] };
  w.repos[repository].branches["gh-pages"] = sha("c9");
  assertEquals(
    said(await only(w, { repository, commit: sha("c9") })),
    `confirmed: acme/widgets has ${sha("c9")}, as the head of gh-pages`,
  );
});

Deno.test("a commit nobody knows, one too short to tell, and one from a fork", async () => {
  const w = world();
  w.repos[repository].forkCommits = [sha("f1")];
  const of = async (commit: string) =>
    said(await only(w, { repository, commit }));
  assertEquals(
    await of(sha("dd")),
    `contradicted: acme/widgets has no commit ${sha("dd")}`,
  );
  assertEquals(
    await of("dd00000"),
    "unverifiable: GitHub finds no single commit dd00000 in acme/widgets; it may be wrong, or too short to be only one",
  );
  assertMatch(
    said(await only(w, { repository, commit: sha("f1") })),
    /^unverifiable: .*on no branch or pull request found; GitHub also serves commits of forks$/,
  );
});

Deno.test("a repository gh can't see makes every GitHub part unverifiable, never contradicted", async () => {
  const parts = await check(world(), {
    repository: "acme/secret",
    branch: "main",
    pullRequest: 12,
  });
  assertEquals(parts.map(said), [
    "unverifiable: the head of main of acme/secret: GitHub has no repository acme/secret that gh can see",
    "unverifiable: pull request 12 of acme/secret: GitHub has no repository acme/secret that gh can see",
  ]);
});

// --- registry ---

const version = (extensionVersion: string) => ({
  extension: EXT,
  extensionVersion,
});

Deno.test("AC3: a version that is not published is contradicted with the latest one", async () => {
  const p = await only(world(), version("2026.12.09.1"));
  assertEquals(
    said(p),
    "contradicted: @acme/widgets 2026.12.09.1 is not published; the latest is 2026.12.03.1",
  );
  assertEquals(p.evidence.latest, "2026.12.03.1");
});

Deno.test("a published version is confirmed: the latest, an older one, an rc or a beta", async () => {
  const w = world();
  w.extensions[EXT].rc = "2026.12.04.1";
  w.extensions[EXT].beta = "2026.12.05.1";
  for (
    const v of [
      "2026.12.03.1",
      "2026.12.01.1",
      "2026.12.04.1",
      "2026.12.05.1",
    ]
  ) {
    assertEquals(
      said(await only(w, version(v))),
      `confirmed: @acme/widgets ${v} is published`,
    );
  }
});

/** An extension with 45 versions, 20 to a page. */
function many(): World {
  const w = world();
  w.extensions[EXT].versions = Array.from({ length: 45 }, (_, i) => ({
    version: `2026.11.01.${45 - i}`,
    at: "2026-11-01T00:00:00Z",
  }));
  return w;
}

Deno.test("a version on a later page is found, and not listed counts only when every page was read", async () => {
  const w = many();
  assertEquals(
    said(await only(w, version("2026.11.01.2"))),
    "confirmed: @acme/widgets 2026.11.01.2 is published",
  );
  assertEquals(
    (await only(w, version("2026.11.02.1"))).verdict,
    "contradicted",
  );
  w.broken = [{ match: "page=2", how: {} }];
  assertEquals(
    said(await only(w, version("2026.11.02.1"))),
    "unverifiable: @acme/widgets 2026.11.02.1: the registry's list of versions could not be read",
  );
  // Found on a page that was read: that is enough.
  assertEquals((await only(w, version("2026.11.01.44"))).verdict, "confirmed");
});

Deno.test("more pages than are read make a version that wasn't found unverifiable", async () => {
  const w = world();
  w.extensions[EXT].versions = Array.from({ length: 1001 }, (_, i) => ({
    version: `2026.11.01.${1001 - i}`,
    at: "2026-11-01T00:00:00Z",
  }));
  assertMatch(
    said(await only(w, version("2026.11.01.1"))),
    /^unverifiable: .*only its newest 1000 versions were read$/,
  );
});

Deno.test("a yanked version is contradicted", async () => {
  const w = world();
  w.extensions[EXT].versions[1].yanked = "2026-12-03T13:00:00Z";
  assertEquals(
    said(await only(w, version("2026.12.02.1"))),
    "contradicted: @acme/widgets 2026.12.02.1 was published and then yanked; the latest is 2026.12.03.1",
  );
});

Deno.test("a private extension: its latest versions, a newer one, and one that can't be told", async () => {
  const w = world();
  w.extensions[EXT] = {
    private: true,
    latest: "2026.12.02.1",
    beta: "2026.12.04.1",
    versions: [],
  };
  const of = async (v: string) => said(await only(w, version(v)));
  assertEquals(
    await of("2026.12.04.1"),
    "confirmed: @acme/widgets 2026.12.04.1 is published",
  );
  assertEquals(
    await of("2026.12.05.1"),
    "contradicted: @acme/widgets 2026.12.05.1 is not published; the latest is 2026.12.02.1",
  );
  for (const v of ["2026.12.03.1", "2026.12.01.1", "odd"]) {
    assertEquals(
      await of(v),
      `unverifiable: @acme/widgets ${v}: the extension is private, so the registry lists only its latest versions (2026.12.02.1, 2026.12.04.1)`,
    );
  }
  // The public page failing is not the same as there being none.
  w.broken = [{ match: `GET `, how: {} }];
  assertMatch(await of("2026.12.05.1"), /^unverifiable: .*could not be read$/);
});

Deno.test("an extension the registry doesn't have is unverifiable, with both possible reasons", async () => {
  assertEquals(
    said(
      await only(world(), {
        extension: "@acme/nope",
        extensionVersion: "2026.12.01.1",
      }),
    ),
    "unverifiable: @acme/nope 2026.12.01.1: the extension was not found; it was never published, or is private and not visible to this sign-in",
  );
});

Deno.test("an extension with no version claimed is confirmed with its latest", async () => {
  assertEquals(
    said(await only(world(), { extension: EXT })),
    "confirmed: @acme/widgets is published; its latest version is 2026.12.03.1",
  );
});

// --- does the version contain the change ---

const release = async (
  w: World,
  change: Partial<RunArgs>,
  extensionVersion = "2026.12.02.1",
) =>
  part(
    await check(w, { repository, extension: EXT, extensionVersion, ...change }),
    "release",
  );

Deno.test("contains: a change at or before the commit that set the version", async () => {
  for (const commit of ["a1", "a2", "a3"]) {
    const p = await release(world(), { commit: sha(commit) });
    assertEquals(
      said(p),
      `confirmed: @acme/widgets 2026.12.02.1 contains ${
        sha(commit).slice(0, 7)
      }, ${HISTORY}`,
    );
    assertEquals(p.evidence.versionCommit, sha("a3"));
  }
});

Deno.test("contains: a change between the version's commit and the publish can't be told", async () => {
  assertEquals(
    said(await release(world(), { commit: sha("a4") })),
    `unverifiable: whether @acme/widgets 2026.12.02.1 contains a400000: it reached main between the commit that set the version and the publish`,
  );
});

Deno.test("contains: a change that came after the publish is contradicted with the first version that has it", async () => {
  const p = await release(world(), { pullRequest: 12 });
  assertEquals(
    said(p),
    `contradicted: @acme/widgets 2026.12.02.1 does not contain pull request 12 (a500000), which reached main after it was published; the first version that has it is 2026.12.03.1, ${HISTORY}`,
  );
  assertEquals(
    said(await release(world(), { commit: sha("a7") })),
    `contradicted: @acme/widgets 2026.12.02.1 does not contain a700000, which reached main after it was published; no later version has it, ${HISTORY}`,
  );
});

Deno.test("PR3-2: a later version that can't be told is named, also when a still later one has the change", async () => {
  const w = world();
  const repo = w.repos[repository];
  // .03.1 was published before its version commit reached main; .04.1 after.
  w.extensions[EXT].versions[0].at = "2026-12-03T10:00:00Z";
  assertEquals(
    said(await release(w, { commit: sha("a5") })),
    `contradicted: @acme/widgets 2026.12.02.1 does not contain a500000, which reached main after it was published; no later version is known to have it, but it couldn't be told for 2026.12.03.1, ${HISTORY}`,
  );
  repo.commits[sha("a8")] = {
    parents: [sha("a7")],
    version: "2026.12.04.1",
  };
  repo.branches.main = sha("a8");
  repo.moves.unshift({ timestamp: "2026-12-05T11:00:00Z", after: sha("a8") });
  w.extensions[EXT].versions.unshift({
    version: "2026.12.04.1",
    at: "2026-12-05T12:00:00Z",
  });
  assertEquals(
    said(await release(w, { commit: sha("a5") })),
    `contradicted: @acme/widgets 2026.12.02.1 does not contain a500000, which reached main after it was published; it is in 2026.12.04.1, and couldn't be told for the earlier 2026.12.03.1, ${HISTORY}`,
  );
});

Deno.test("contains: of many versions that can't be told, a few are named, and the answer keeps how it was worked out", async () => {
  const w = world();
  const { versions } = w.extensions[EXT];
  for (let i = 1; i <= 25; i++) {
    versions.unshift({
      version: `2026.12.05.${i}`,
      at: `2026-12-05T12:00:${String(i).padStart(2, "0")}Z`,
    });
  }
  versions.splice(versions.findIndex((v) => v.version === "2026.12.03.1"), 1);
  const text = said(await release(w, { commit: sha("a5") }));
  assertMatch(text, /2026\.12\.05\.1, 2026\.12\.05\.2, .* and 20 more/);
  assert(text.endsWith(HISTORY), text);
});

Deno.test("contains: a version published from its branch and merged afterwards can't be told", async () => {
  const w = world();
  w.extensions[EXT].versions[1].at = "2026-12-02T10:00:00Z";
  // The version commit itself, a change in it, and one from long before.
  for (const c of ["a3", "a2", "a1"]) {
    const p = await release(w, { commit: sha(c) });
    assertEquals(
      said(p),
      `unverifiable: whether @acme/widgets 2026.12.02.1 contains ${
        sha(c).slice(0, 7)
      }: it was published before the commit that set it reached main`,
    );
  }
});

Deno.test("contains: a version set on main but never published, and a registry that can't be read", async () => {
  const w = world();
  w.extensions[EXT].versions.splice(1, 1);
  assertEquals(
    said(await release(w, { commit: sha("a1") })),
    "unverifiable: whether @acme/widgets 2026.12.02.1 contains a100000: that version is not published",
  );
  const x = world();
  x.broken = [{ match: "GET ", how: {} }];
  assertMatch(
    said(await release(x, { commit: sha("a1") })),
    /^unverifiable: .*the registry's list of versions could not be read$/,
  );
  // The latest version is known without the list, but not when it was published.
  assertMatch(
    said(await release(x, { commit: sha("a1") }, "2026.12.03.1")),
    /^unverifiable: .*could not be read$/,
  );
});

Deno.test("contains: a private extension gives no publish time", async () => {
  const w = world();
  w.extensions[EXT] = { private: true, latest: "2026.12.02.1", versions: [] };
  assertEquals(
    said(await release(w, { commit: sha("a1") })),
    "unverifiable: whether @acme/widgets 2026.12.02.1 contains a100000: the extension is private, so the registry gives no publish time",
  );
});

Deno.test("contains: the pushes don't go back to the publish, or name a commit that is gone", async () => {
  const w = world();
  w.repos[repository].moves.splice(1);
  assertMatch(
    said(await release(w, { commit: sha("a1") })),
    /^unverifiable: .*GitHub's record of pushes to main doesn't go back to the publish$/,
  );
  const x = world();
  x.repos[repository].moves[2].after = "0".repeat(40);
  assertMatch(
    said(await release(x, { commit: sha("a1") })),
    /^unverifiable: .*doesn't go back to the publish$/,
  );
});

Deno.test("contains: the record of pushes is read past its first page", async () => {
  const w = world();
  const repo = w.repos[repository];
  repo.moves.unshift(
    ...Array.from({ length: 150 }, () => ({
      timestamp: "2026-12-05T11:00:00Z",
      after: sha("a7"),
    })),
  );
  assertEquals((await release(w, { commit: sha("a2") })).verdict, "confirmed");
});

Deno.test("contains: a commit that isn't on main, such as one that was squashed", async () => {
  assertEquals(
    said(await release(world(), { commit: sha("b1") })),
    "unverifiable: whether @acme/widgets 2026.12.02.1 contains b100000: it is not on main; if it was squashed, claim its pull request instead",
  );
});

Deno.test("contains: a pull request that isn't merged, and a commit GitHub doesn't have", async () => {
  assertMatch(
    said(await release(world(), { pullRequest: 13 })),
    /^unverifiable: .*contains pull request 13: it is not merged$/,
  );
  assertMatch(
    said(await release(world(), { commit: sha("dd") })),
    /^unverifiable: .*contains dd00000: GitHub finds no such commit$/,
  );
});

Deno.test("contains: another repository, no repository, or another extension's manifest", async () => {
  const w = world();
  w.extensions[EXT].repository = "https://github.com/acme/other.git";
  assertMatch(
    said(await release(w, { commit: sha("a1") })),
    /^unverifiable: .*the registry says it comes from https:\/\/github.com\/acme\/other.git$/,
  );
  w.extensions[EXT].repository = null;
  assertMatch(
    said(await release(w, { commit: sha("a1") })),
    /^unverifiable: .*the registry names no repository for it$/,
  );
  const x = world();
  for (const c of Object.values(x.repos[repository].commits)) c.name = "@a/b";
  assertMatch(
    said(await release(x, { commit: sha("a1") })),
    /^unverifiable: .*no commit read on main sets that version of it in manifest.yaml$/,
  );
  // A renamed repository is still the same one.
  const y = world();
  y.repos[repository].fullName = "acme/gadgets";
  y.repos["acme/gadgets"] = y.repos[repository];
  y.extensions[EXT].repository = "https://github.com/Acme/Gadgets";
  assertEquals((await release(y, { commit: sha("a1") })).verdict, "confirmed");
});

Deno.test("PR2-2: two commits that set one version: the earliest counts", async () => {
  const w = world();
  const repo = w.repos[repository];
  // a4 takes the version back, a5 sets it again, both before the publish.
  repo.commits[sha("a4")].version = "2026.12.01.1";
  repo.moves[2].after = sha("a5");
  assertEquals(
    (await release(w, { commit: sha("a3") })).evidence.versionCommit,
    sha("a3"),
  );
  assertEquals(
    (await release(w, { commit: sha("a5") })).verdict,
    "unverifiable",
  );
});

Deno.test("contains: a version older than the manifest changes read counts as not found", async () => {
  const w = world();
  const repo = w.repos[repository];
  let last = sha("a7");
  for (let i = 0; i < 120; i++) {
    const c = i.toString(16).padStart(4, "0").padStart(6, "e").padEnd(40, "1");
    repo.commits[c] = { parents: [last], version: `2026.12.05.${i + 1}` };
    last = c;
  }
  repo.branches.main = last;
  assertMatch(
    said(await release(w, { commit: sha("a1") })),
    /^unverifiable: .*no commit read on main sets that version/,
  );
});

Deno.test("contains, no version claimed: the first published version that has it", async () => {
  const of = async (w: World, commit: string) =>
    said(await release(w, { commit: sha(commit) }, ""));
  assertEquals(
    await of(world(), "a2"),
    `confirmed: a200000 is in @acme/widgets since 2026.12.02.1, ${HISTORY}`,
  );
  assertEquals(
    await of(world(), "a7"),
    `contradicted: no published version of @acme/widgets has a700000, ${HISTORY}`,
  );
  // a4 came between .02.1's commit and its publish.
  assertEquals(
    await of(world(), "a4"),
    `confirmed: a400000 is in @acme/widgets 2026.12.03.1, and couldn't be told for the earlier 2026.12.02.1, ${HISTORY}`,
  );
  const w = world();
  w.extensions[EXT].versions[0].at = "2026-12-03T10:00:00Z";
  assertEquals(
    await of(w, "a5"),
    "unverifiable: which version of @acme/widgets has a500000: it couldn't be told for 2026.12.03.1",
  );
});

Deno.test("there is no release part without both an extension and a change", async () => {
  const names = async (claim: Partial<RunArgs>) =>
    (await check(world(), claim)).map((p) => p.part);
  assertEquals(await names({ repository, pullRequest: 12 }), ["pull request"]);
  assertEquals(await names({ repository, branch: "main", extension: EXT }), [
    "branch",
    "version",
  ]);
  assertEquals(await names({ repository, pullRequest: 12, extension: EXT }), [
    "pull request",
    "version",
    "release",
  ]);
});

// --- installed ---

Deno.test("AC4: each consumer repo is checked and reported on its own", async () => {
  const w = world();
  w.installed = {
    "/h/dev/one": { [EXT]: "2026.12.02.1" },
    "/h/dev/two": { [EXT]: "2026.12.01.1" },
    "/srv/three": { "@acme/other": "2026.12.02.1" },
    "/h/dev/four": null,
  };
  const parts = await check(w, {
    ...version("2026.12.02.1"),
    consumers: "one, two,/srv/three, ~/dev/four,five,one,",
  });
  assertEquals(parts.filter((p) => p.part === "installed").map(said), [
    "confirmed: @acme/widgets 2026.12.02.1 is installed in ~/dev/one",
    "contradicted: @acme/widgets 2026.12.02.1 is not installed in ~/dev/two; 2026.12.01.1 is",
    "contradicted: @acme/widgets is not installed in /srv/three",
    "unverifiable: @acme/widgets 2026.12.02.1 in ~/dev/four: it is not a swamp repo",
    "unverifiable: @acme/widgets 2026.12.02.1 in ~/dev/five: there is no such folder",
  ]);
});

// --- Capture ---

Deno.test("AC5: a claimed Capture status is confirmed or contradicted against the latest record", async () => {
  const of = async (request: number, requestStatus: string) =>
    await only(world(), { request, requestStatus });
  const good = await of(7, "Released");
  assertEquals(said(good), "confirmed: Capture request 7 is released");
  assertEquals(good.evidence.recordVersion, 3);
  assertEquals(
    said(await of(7, "building")),
    "contradicted: Capture request 7 is not building; it is released",
  );
  for (const s of ["ready for agreement", "ready-for_Agreement"]) {
    assertEquals(
      said(await of(8, s)),
      "confirmed: Capture request 8 is ready for agreement",
    );
  }
});

Deno.test("a request Capture doesn't have, a desk without Capture, and no desk", async () => {
  const claim = { request: 99, requestStatus: "released" };
  assertEquals(
    said(await only(world(), claim)),
    "contradicted: Capture has no request 99",
  );
  const w = world();
  w.requests = [];
  assertEquals(
    said(await only(w, claim)),
    "unverifiable: Capture request 99: the desk holds no Capture requests",
  );
  w.requests = [{ number: 99, status: "a" }, { number: 99, status: "b" }];
  assertEquals(
    said(await only(w, claim)),
    "unverifiable: Capture request 99: the desk has 2 requests with that number",
  );
  assertEquals(
    said(await only(world(), claim, { desk: "" })),
    "unverifiable: Capture request 99: the desk setting is empty",
  );
});

// --- handoff ---

/** A throwaway exchange with four handoffs. */
async function inExchange(
  use: (path: string, git: (...args: string[]) => Promise<string>) => Promise<
    void
  >,
): Promise<void> {
  const path = await Deno.realPath(await Deno.makeTempDir());
  const git = async (...args: string[]) => {
    const r = await exec("git", [
      "-C",
      path,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      ...args,
    ], 10_000);
    assertEquals(r.code, 0, r.stderr);
    return r.stdout.trim();
  };
  const put = async (file: string) => {
    await Deno.mkdir(`${path}/${file.slice(0, file.lastIndexOf("/"))}`, {
      recursive: true,
    });
    await Deno.writeTextFile(`${path}/${file}`, "x\n");
  };
  try {
    await git("init", "-q", "-b", "main");
    const at = "workspaces/factory/in/from-capture";
    for (const name of ["closed", "claimed", "open", "undone", "twice"]) {
      await put(`${at}/${name}/syn.md`);
      if (name !== "open") await put(`${at}/${name}/syn-ack.md`);
    }
    await put("workspaces/desk/in/from-me/twice/syn.md");
    // A record about a handoff is not the handoff.
    await put("workspaces/factory/out/factory/open/ack.md");
    await git("add", ".");
    await git("commit", "-q", "-m", "handoffs");
    await put(`${at}/closed/ack.md`);
    await put("workspaces/desk/in/from-me/twice/ack.md");
    await git("add", ".");
    await git("commit", "-q", "-m", "close");
    await put(`${at}/undone/ack.md`);
    await use(path, git);
  } finally {
    await Deno.remove(path, { recursive: true });
  }
}

Deno.test("AC6: a handoff is confirmed closed only when its ack.md is committed in the exchange", async () => {
  await inExchange(async (exchange, git) => {
    const of = async (handoff: string) =>
      await only(world(), { handoff }, { exchange });
    const head = await git("rev-parse", "HEAD");
    const closed = await of("closed");
    assertEquals(
      said(closed),
      `confirmed: handoff factory/closed is closed, by ${head.slice(0, 7)}`,
    );
    assertEquals(
      closed.evidence.path,
      "workspaces/factory/in/from-capture/closed/ack.md",
    );
    assertEquals(closed.evidence.commit, head);
    assertEquals(
      said(await of("factory/claimed")),
      "contradicted: handoff factory/claimed is not closed; it is claimed",
    );
    assertEquals(
      said(await of("open")),
      "contradicted: handoff factory/open is not closed; it is open",
    );
    assertEquals(
      said(await of("undone")),
      "contradicted: handoff factory/undone is not closed; its ack.md is not committed",
    );
    assertEquals(
      said(await of("nowhere")),
      "contradicted: the exchange has no handoff nowhere",
    );
    assertEquals(
      said(await of("desk/closed")),
      "contradicted: the exchange has no handoff desk/closed",
    );
    assertEquals(
      said(await of("twice")),
      "unverifiable: handoff twice: there are 2 of that name (desk/twice, factory/twice)",
    );
    assertEquals((await of("desk/twice")).verdict, "confirmed");
  });
});

Deno.test("a git that shows signatures doesn't change which commit closed a handoff", async () => {
  await inExchange(async (exchange, git) => {
    await git("config", "log.showSignature", "true");
    const calls = world();
    const closed = await only(calls, { handoff: "closed" }, { exchange });
    assertEquals(closed.evidence.commit, await git("rev-parse", "HEAD"));
    assert(
      calls.calls.some((c) =>
        c.includes(" log ") && c.includes("--no-show-signature")
      ),
    );
    const w = world();
    w.broken.push({
      match: " log ",
      how: { code: 0, stdout: "No signature\n" },
    });
    assertEquals(
      said(await only(w, { handoff: "closed" }, { exchange })),
      "unverifiable: handoff closed: the commit that closed it was not found",
    );
  });
});

Deno.test("an exchange that isn't set, isn't there or isn't a git repo is unverifiable", async () => {
  assertEquals(
    said(await only(world(), { handoff: "x" })),
    "unverifiable: handoff x: the exchange setting is empty",
  );
  const folder = await Deno.realPath(await Deno.makeTempDir());
  try {
    for (const exchange of [folder, `${folder}/none`]) {
      const p = await only(world(), { handoff: "x" }, { exchange });
      assertEquals(p.verdict, "unverifiable");
    }
  } finally {
    await Deno.remove(folder);
  }
});

Deno.test("checking changes nothing in the exchange, and only reads anywhere", async () => {
  await inExchange(async (exchange, git) => {
    const state = async () => {
      const files: string[] = [];
      const walk = async (dir: string) => {
        for await (const f of Deno.readDir(dir)) {
          const p = `${dir}/${f.name}`;
          if (f.isDirectory) await walk(p);
          else {
            const { mtime, size } = await Deno.stat(p);
            files.push(`${p} ${size} ${mtime?.getTime()}`);
          }
        }
      };
      await walk(exchange);
      return files.sort();
    };
    const before = await state();
    const w = world();
    w.installed = { "/h/dev/one": { [EXT]: "2026.12.02.1" } };
    await check(w, {
      repository,
      branch: "main",
      commit: sha("a7"),
      pullRequest: 12,
      ...version("2026.12.02.1"),
      consumers: "one",
      request: 7,
      requestStatus: "released",
      handoff: "closed",
    }, { exchange });
    assertEquals(await state(), before);
    await git("status", "--porcelain");
    const reads = [
      /^gh api (-i )?repos\/acme\/widgets(\/[^ ]*)?$/,
      /^swamp extension (info|list) .* --json --no-telemetry$/,
      /^swamp data query .* --json --no-telemetry$/,
      /^git -C [^ ]+ (rev-parse|ls-tree|log) /,
      /^GET https:\/\/swamp-club\.com\/api\/v1\/extensions\/@acme\/widgets/,
    ];
    for (const call of w.calls) {
      assert(reads.some((r) => r.test(call)), call);
    }
  });
});

// --- one source failing ---

Deno.test("AC7: a source that fails or hangs makes only its own parts unverifiable, with the reason", async () => {
  await inExchange(async (exchange) => {
    const claim = {
      repository,
      pullRequest: 12,
      ...version("2026.12.03.1"),
      consumers: "one,two",
      request: 7,
      requestStatus: "released",
      handoff: "closed",
    };
    const fresh = () => {
      const w = world();
      w.installed = {
        "/h/dev/one": { [EXT]: "2026.12.03.1" },
        "/h/dev/two": { [EXT]: "2026.12.03.1" },
      };
      return w;
    };
    const verdicts = (parts: Part[]) =>
      parts.map((p) => p.verdict === "confirmed" ? "+" : "?").join("");
    const good = await check(fresh(), claim, { exchange });
    assertEquals(good.map((p) => p.part), [
      "pull request",
      "version",
      "release",
      "installed",
      "installed",
      "request",
      "handoff",
    ]);
    assertEquals(verdicts(good), "+++++++");
    const sources: Array<[string, string]> = [
      ["gh ", "?+?++++"],
      ["swamp extension info", "+??++++"],
      ["GET ", "++?++++"],
      ["list --repo-dir /h/dev/one", "+++?+++"],
      ["swamp data query", "+++++?+"],
      ["git ", "++++++?"],
    ];
    const ways: Array<[Partial<Parameters<typeof done>[0]>, RegExp]> = [
      [{ code: 1, stderr: "error: no route to host\n" }, /no route to host/],
      [{ code: -1, failure: "timeout" }, /it took too long/],
      [{ code: -1, failure: "missing" }, /it isn't installed/],
      [{ code: 0, stdout: "not json" }, /./],
    ];
    for (const [match, expected] of sources) {
      for (const [how, reason] of ways) {
        const w = fresh();
        w.broken = [{ match, how: { code: 0, ...how } }];
        const parts = await check(w, claim, { exchange });
        assertEquals(verdicts(parts), expected, `${match} ${how.failure}`);
        for (const p of parts.filter((p) => p.verdict !== "confirmed")) {
          assertEquals(p.verdict, "unverifiable", said(p));
          if (match !== "GET ") assertMatch(p.text, reason);
        }
      }
    }
  });
});

Deno.test("control characters in what was read or claimed reach neither the evidence nor the record", async () => {
  const w = world();
  w.installed["/h/dev/one"] = { [EXT]: "2026.12.01.1\u001b[31m\u202e" };
  const claim = { ...version("2026.12.01.1"), consumers: "one" };
  assertEquals(
    part(await check(w, claim), "installed").evidence.installed,
    "2026.12.01.1[31m",
  );
  const s = stored();
  await s.run(world(), { ...claim, consumers: "/x/\u001b[31mone" });
  const record = s.store.get(claims(s.store)[0])!.at(-1)!;
  assertEquals(
    (record.args as RunArgs).consumers,
    "/x/[31mone",
  );
});

Deno.test("an extension claimed with capitals is looked up as the registry and swamp write it", async () => {
  const w = world();
  w.installed["/h/dev/one"] = { [EXT]: "2026.12.03.1" };
  const parts = await check(w, {
    extension: "@Acme/Widgets",
    extensionVersion: "2026.12.03.1",
    consumers: "one",
  });
  assertEquals(parts.map((p) => p.verdict), ["confirmed", "confirmed"]);
});

Deno.test("a cancelled run stops its commands and stores nothing", async () => {
  const s = stored();
  await assertRejects(
    () =>
      s.run(
        world(),
        { repository, pullRequest: 12 },
        AbortSignal.abort(new Error("cancelled")),
      ),
    Error,
    "cancelled",
  );
  assertEquals(s.store.size, 0);
});

Deno.test("a login in what a program said is never kept", async () => {
  const w = world();
  w.broken = [{
    match: "gh ",
    how: { stderr: `fatal: ${["https://u:pw", "h/a"].join("\u0040")} no\n` },
  }];
  const p = await only(w, { repository, pullRequest: 12 });
  assert(!JSON.stringify(p).includes("pw"), p.text);
});

// --- claims that are refused ---

Deno.test("a claim that is malformed, incomplete or empty is refused before anything is read", async () => {
  const cases: Array<[Partial<RunArgs>, RegExp]> = [
    [{}, /nothing to check/],
    [{ request: 7 }, /nothing to check/],
    [{ repository }, /nothing to check/],
    [{ repository: "acme", branch: "main" }, /repository/],
    [{ repository: "acme/..", branch: "main" }, /repository/],
    [{ repository: "a/b/c", branch: "main" }, /repository/],
    [{ repository: "-a/b?x", branch: "main" }, /repository/],
    [{ branch: "main" }, /branch needs repository/],
    [{ commit: sha("a1") }, /commit needs repository/],
    [{ pullRequest: 1 }, /pullRequest needs repository/],
    [{ repository, commit: "a1" }, /commit/],
    [{ repository, commit: "main" }, /commit/],
    [{ repository, commit: "a".repeat(41) }, /commit/],
    [{ repository, branch: "a b" }, /branch/],
    [{ repository, branch: "a/../b" }, /branch/],
    [{ repository, branch: "-x" }, /branch/],
    [{ repository, pullRequest: -1 }, /pullRequest/],
    [{ request: -1, requestStatus: "released" }, /request/],
    [{ requestStatus: "released" }, /requestStatus needs request/],
    [{ extension: "widgets" }, /extension/],
    [{ extension: "--x" }, /extension/],
    [{ extensionVersion: "1" }, /extensionVersion needs extension/],
    [{ extension: EXT, extensionVersion: "a b" }, /extensionVersion/],
    [{ extension: EXT, consumers: "one" }, /consumers needs extension/],
    [{ ...version("1"), consumers: "a/b" }, /consumers/],
    [{ ...version("1"), consumers: ".." }, /consumers/],
    [{ handoff: "a/b/c" }, /handoff/],
    [{ handoff: "../x" }, /handoff/],
  ];
  for (const [claim, reason] of cases) {
    const w = world();
    const e = await assertRejects(() => check(w, claim), Error);
    assertMatch(e.message, reason, JSON.stringify(claim));
    assertEquals(w.calls, []);
  }
});

// --- what is stored, and what the recipe says ---

/** The model with a store of its own. */
function stored() {
  const store = new Map<string, Record<string, unknown>[]>();
  const context = (w: World) => ({
    globalArgs: SETTINGS,
    writeResource: (
      spec: string,
      name: string,
      data: Record<string, unknown>,
    ) => {
      assert(spec in model.resources, spec);
      store.set(name, [
        ...(store.get(name) ?? []),
        JSON.parse(JSON.stringify(data)),
      ]);
      return Promise.resolve({ name });
    },
    readResource: (name: string) =>
      Promise.resolve(store.get(name)?.at(-1) ?? null),
    w,
  });
  const run = async (
    w: World,
    claim: Partial<RunArgs>,
    signal?: AbortSignal,
  ) => {
    const old = { ...behaviour };
    behaviour.exec = execOf(w, exec);
    behaviour.page = pageOf(w);
    try {
      return await model.methods.run.execute(
        RunArgsSchema.parse(claim),
        { ...context(w), signal },
      );
    } finally {
      Object.assign(behaviour, old);
    }
  };
  const latest = async (request: number) => {
    await model.methods.latest.execute({ request }, context(world()));
    return store.get("answer")!.at(-1)! as {
      items: Array<{ text: string }>;
    };
  };
  return { store, run, latest };
}
const claims = (store: Map<string, unknown[]>) =>
  [...store.keys()].filter((k) => k.startsWith("claim-"));

Deno.test("one record per claim: the same claim again is a new version of it", async () => {
  const s = stored();
  const claim = { request: 7, requestStatus: "released" };
  await s.run(world(), claim);
  await s.run(world(), { request: 7, requestStatus: " released " });
  assertEquals(claims(s.store).length, 1);
  assertEquals(s.store.get(claims(s.store)[0])!.length, 2);
  await s.run(world(), { request: 7, requestStatus: "building" });
  assertEquals(claims(s.store).length, 2);
  for (const name of claims(s.store)) {
    for (const r of s.store.get(name)!) {
      assert(ResultSchema.safeParse(r).success);
    }
  }
});

Deno.test("a claim without a request number stores only its record, and a refused one nothing", async () => {
  const s = stored();
  await s.run(world(), { repository, pullRequest: 12 });
  assertEquals([...s.store.keys()], claims(s.store));
  const t = stored();
  await assertRejects(() => t.run(world(), { request: 7 }));
  assertEquals(t.store.size, 0);
});

Deno.test("AC8: the phrase answers each part of the latest verification for that request", async () => {
  const s = stored();
  await s.run(world(), { request: 7, requestStatus: "building" });
  await s.run(world(), {
    request: 7,
    requestStatus: "released",
    repository,
    pullRequest: 13,
    handoff: "x",
  });
  await s.run(world(), { request: 8, requestStatus: "released" });
  const { items } = await s.latest(7);
  assertEquals(items.length, 1);
  const [first, ...lines] = items[0].text.split("\n");
  assertMatch(
    first,
    /^Request 7, checked \d{4}-\d\d-\d\d \d\d:\d\d UTC: 1 confirmed, 1 contradicted, 1 unverifiable$/,
  );
  assertEquals(lines, [
    "- contradicted: pull request 13 of acme/widgets is not merged; it is open",
    "- confirmed: Capture request 7 is released",
    "- unverifiable: handoff x: the exchange setting is empty",
  ]);
  // The first claim checked again is the latest again.
  await s.run(world(), { request: 7, requestStatus: "building" });
  assertEquals(
    (await s.latest(7)).items[0].text.split("\n").slice(1),
    ["- contradicted: Capture request 7 is not building; it is released"],
  );
});

Deno.test("AC8: a request nothing was verified for has no items, so the recipe's own answer", async () => {
  const s = stored();
  await s.run(world(), { request: 7, requestStatus: "released" });
  assertEquals((await s.latest(70)).items, []);
  assertEquals((await s.latest(140)).items, []);
});
