# Verify reported work against the real systems

For one claim of delivered work, given as fields, check each part the claim names at its source, mark it confirmed, contradicted with what was found or unverifiable with why, and keep one record per claim, without changing anything it reads or calling a model.

## For the user

Your builder will give you a one-line command to run it. It asks for the values below.

| What to enter | Kind | Default |
|---|---|---|
| The GitHub repository, as owner/name. Needed with a branch, commit or pull request. | string | empty |
| A branch of that repository. With a commit, the claim is that the commit is the branch's head; alone, that the branch exists. | string | empty |
| A commit SHA, whole or its first 7 characters or more. Without a branch, the claim is that the repository has it. | string | empty |
| A pull request number claimed to be merged. 0 is none. | integer | `0` |
| A swamp extension, as @collective/name. | string | empty |
| The version of that extension claimed to be published and, when consumers are named, installed. | string | empty |
| The swamp repos claimed to have that version installed, separated by commas: folder names under the root folder, or full paths. | string | empty |
| A Capture request number. The verification is found again by it. 0 is none. | integer | `0` |
| The status that request is claimed to have, such as released. | string | empty |
| An exchange handoff claimed to be closed, as its name or workspace/name. | string | empty |

**You get** one stored record per claim, with each part the claim names checked at its source and marked:

- **confirmed**, with its evidence, such as the merge commit;
- **contradicted**, with what was found instead;
- **unverifiable**, with why. A part that can't be checked is never called confirmed.

A source that can't be read makes only its own parts unverifiable. Checking the same claim again adds a version to its record.

Ask for the latest one through puddlerouter: "verify delivery for request 140". It answers from what is stored and checks nothing again; the first line says when the claim was checked. With nothing stored: "No delivery has been verified for that request yet."

```text
Request 140, checked 2026-12-22 20:10 UTC: 2 confirmed, 1 contradicted, 1 unverifiable
- confirmed: pull request 12 of acme/widgets is merged into main, as 8a01f1f
- contradicted: @acme/widgets 2026.12.03.1 is not published; the latest is 2026.12.01.1
- confirmed: Capture request 140 is released
- unverifiable: handoff request-140-v1: the exchange setting is empty
```

## What each part means

| The claim gives | It is confirmed when |
|---|---|
| a branch and a commit | the commit is the branch's head now |
| a branch | the branch is there now |
| a commit | it is on the default branch, the head of a branch, or in a pull request of that repository |
| a pull request | it is merged |
| an extension and a version | the registry lists that version, not yanked |
| an extension, and a pull request or commit | the published version contains that change (below) |
| consumers | that exact version is installed, each repo on its own |
| a request and its status | the desk's latest Capture record has that status |
| a handoff | its `ack.md` is committed in the exchange |

A claim that is malformed, gives nothing to check, or lacks a field another one needs is refused, and nothing is stored.

**Does a version contain a change?** The registry doesn't say which commit a version was built from, so this is worked out from the default branch's history, and the answer says so. The version must be published, and the commit that set it in the root `manifest.yaml` must have been on the default branch by then. Then it is confirmed when the change is in that commit, and contradicted when the change reached the branch after the publish, naming the first later version known to have it. Everything else is unverifiable: a private extension, whose publish time isn't public; a version published from its own branch before the merge; and a change between the version's commit and the publish. With a pull request and a commit both claimed, the pull request is the change.

## Known limits

- A branch deleted after its merge makes a claim about its head contradicted. The answer says it may have been deleted.
- A shortened commit GitHub doesn't find is unverifiable, as it may be wrong or fit several commits.
- An older version of a private extension is unverifiable: only the latest ones can be read.
- An extension the registry doesn't have is unverifiable, because a private one this sign-in can't see looks the same.
- When a version's commit is on the default branch but the package was built from a branch with more, unmerged work, a change in that work is contradicted.
- Capture is read from a behavior named `capture`.
- Records hold repository names, commits and paths, and stay in swamp's data on this computer.

## For the builder

First draft generated by puddleworks-factory from the app spec `delivery-verify`.
See [CLAUDE.md](CLAUDE.md) for the bounded purpose and what is out of scope.

Spec: [where it was agreed](http://127.0.0.1:3002/requests/dccce8af-e54d-4dc1-ba2b-eca273c86a31), version 1, hash `1f3e6da4c867ecab6cd8321df8b5aead21650487e9fa6c11777f76e220abb13f`.

- Extension: `@puddleworks/delivery-verify` in `extensions/models/delivery_verify.ts`
- Entry point: workflow `@puddleworks/delivery-verify` in
  `workflows/workflow-delivery-verify.yaml`
- Delivery method: `packaged_script`

- Recipe: workflow `@puddleworks/delivery-verify-recipe`, which calls `latest`

Install it and create the model instance the workflows run, with your own paths:

```bash
swamp extension pull @puddleworks/delivery-verify
swamp model create @puddleworks/delivery-verify delivery-verify-model \
  --global-arg root=~/dev \
  --global-arg desk=~/dev/my-desk \
  --global-arg exchange=~/git/my-exchange
```

`root` defaults to `~/dev`. Without `desk`, Capture parts are unverifiable; without `exchange`, handoff parts are.

Check a claim, with only the fields it has:

```bash
swamp workflow run @puddleworks/delivery-verify \
  --input repository=acme/widgets --input pullRequest=12 \
  --input extension='\@acme/widgets' --input extensionVersion=2026.12.01.1 \
  --input consumers=my-desk --input request=140 --input requestStatus=released
swamp workflow run @puddleworks/delivery-verify-recipe --input request=140
swamp data query 'behavior("delivery-verify-model") && name == "answer"' \
  --select content --json | jq -r '.results[0].items[].text'
```

It needs `gh` and `swamp` on the PATH, both signed in, and `git`. It only reads: `gh api` GETs, the registry with `swamp extension info` and its public versions page (which `info` doesn't give), `swamp extension list`, `swamp data query`, and git's `rev-parse`, `ls-tree` and `log`. Each may take 20 seconds. swamp and gh are asked about the repo named and github.com, whatever a variable such as `SWAMP_SERVE_URL` or `GH_HOST` says. swamp refreshes its own ignored index files under `.swamp` in a repo it reads.

Test it:

```bash
DENO=$(swamp doctor extensions --json | jq -r '.denoPath')
$DENO check extensions/models/delivery_verify.ts
$DENO test --allow-read --allow-write --allow-run --allow-env extensions/models/
```

CI (`.github/workflows/ci.yml`) runs the tests and a publish dry run. The
dry run needs two repository secrets, `SWAMP_API_KEY` and
`SWAMP_SIGNIN_TOKEN`: `swamp auth token create` prints both.
