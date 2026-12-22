/**
 * Tests of the recipe: what it answers, what it leaves alone and the number it
 * passes on.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.0.10";

const read = async (name: string) =>
  parse(await Deno.readTextFile(new URL(`../../${name}`, import.meta.url)));
const recipe = await read("workflows/workflow-delivery-verify-recipe.yaml") as {
  tags: { puddlerouterRecipe: string };
  jobs: Array<{ steps: Array<{ task: Record<string, unknown> }> }>;
};
const tag = JSON.parse(recipe.tags.puddlerouterRecipe);
// As the recipe engine compiles it: the whole turn, in any letter case.
const pattern = new RegExp(`^(?:${tag.pattern})$`, "i");
const numberIn = (text: string) => pattern.exec(text)?.[1] ?? null;

Deno.test("AC8: the agreed phrase, with and without closing punctuation, and other numbers", () => {
  for (const end of ["", ".", "...", "?", "!", " ?", "?!"]) {
    assertEquals(numberIn(`verify delivery for request 140${end}`), "140", end);
  }
  assertEquals(numberIn("Verify Delivery For Request #7"), "7");
});

Deno.test("other sentences are left alone", () => {
  for (
    const text of [
      "verify delivery for request",
      "verify delivery for request abc",
      "verify delivery for request 140 and 141",
      "verify delivery for request 140 again",
      "verify delivery for request -1",
      "verify delivery for request 1.5",
      "verify delivery for request 12345678901",
      "verify delivery of request 140",
      "please verify delivery for request 140",
      "verify request 140",
    ]
  ) assertEquals(numberIn(text), null, text);
});

Deno.test("the recipe shows the answer's text, and the agreed empty answer", () => {
  assertEquals(tag.id, "delivery-verify");
  assertEquals(tag.extension, "@puddleworks/delivery-verify");
  assertEquals(tag.dataName, "answer");
  assertEquals(tag.each, { path: "items", line: "{text}" });
  assertEquals(tag.template, "{lines}");
  assertEquals(
    tag.empty,
    "No delivery has been verified for that request yet.",
  );
  assertEquals(tag.inputs, { request: { capture: 1, as: "int" } });
  const tasks = recipe.jobs.flatMap((j) => j.steps.map((s) => s.task));
  assertEquals(tasks, [{
    type: "model_method",
    modelIdOrName: "delivery-verify-model",
    methodName: "latest",
    inputs: { request: "${{ inputs.request }}" },
  }]);
});

Deno.test("the manifest offers the recipe, as one that only reads", async () => {
  const manifest = await read("manifest.yaml") as Record<string, string[]>;
  assertEquals(manifest.labels, ["puddlerouter-recipe", "effects-read"]);
  assertEquals(manifest.workflows, [
    "workflow-delivery-verify.yaml",
    "workflow-delivery-verify-recipe.yaml",
  ]);
});
