// Run: node --test --experimental-strip-types src/formlogic.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerText, fitsAsButtons, initialAnswer, normalize, parseRows, previewText } from "./formlogic.ts";

test("layout lines become notes and boxes", () => {
  assert.deepEqual(parseRows("Intro\n\nWho?\n[[who]]\n\n[[when]]"), [
    { kind: "note", text: "Intro" },
    { kind: "field", name: "who", label: "Who?" },
    { kind: "field", name: "when", label: "" },
  ]);
  // Text beside boxes: the text is the prompt of the first, every box gets its own row.
  assert.deepEqual(parseRows("Name: [[a]] [[b]]"), [
    { kind: "field", name: "a", label: "Name:" },
    { kind: "field", name: "b", label: "" },
  ]);
  assert.deepEqual(parseRows(""), []);
});

test("starting answers", () => {
  const choice = normalize({ type: "choice", values: ["a", "b"], default: "b" });
  assert.equal(initialAnswer(choice), "b");
  assert.equal(initialAnswer(normalize({ type: "choice", values: ["a", "b"] })), "a");
  assert.deepEqual(initialAnswer(normalize({ type: "list", values: ["a", "b"], default: "a" })), ["a"]);
  assert.deepEqual(initialAnswer(normalize({ type: "list", values: ["a"] })), []);
  assert.equal(initialAnswer(normalize({ default: "x", multiline: true })), "x");
  assert.equal(normalize(undefined).type, "text");
});

test("a pick-several is joined in option order", () => {
  const f = normalize({ type: "list", values: ["a", "b", "c"], separator: " / " });
  assert.equal(answerText(f, ["c", "a"]), "a / c");
  assert.equal(answerText(f, []), "");
  assert.equal(normalize({ type: "list" }).separator, ", ");
});

test("short lists are buttons", () => {
  assert.equal(fitsAsButtons(normalize({ type: "choice", values: ["Today", "Tomorrow"] })), true);
  assert.equal(fitsAsButtons(normalize({ type: "choice", values: Array.from({ length: 7 }, (_, i) => `${i}`) })), false);
  assert.equal(fitsAsButtons(normalize({ type: "choice", values: ["x".repeat(61)] })), false);
  assert.equal(fitsAsButtons(normalize({ type: "choice" })), false);
});

test("the preview puts in this form's answers only", () => {
  const body = "Hi {{form.who}}, {{ form.when }} {{form.nope}} {{date}} {{other.who}}";
  assert.equal(
    previewText(body, "form", { who: "Maya", when: "today" }),
    "Hi Maya, today {{form.nope}} {{date}} {{other.who}}",
  );
});
