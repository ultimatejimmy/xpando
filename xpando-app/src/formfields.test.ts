// Run: node --test --experimental-strip-types src/formfields.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendToLayout,
  layoutNames,
  newField,
  parseFields,
  renameInLayout,
  serializeFields,
  uniqueFieldName,
} from "./formfields.ts";

test("reads the usual shape", () => {
  const f = parseFields(
    [
      "name:",
      "  type: text",
      "  default: \"Ann\"",
      "  multiline: true",
      "pick:",
      "  type: choice",
      "  values:",
      "    - a",
      "    - 'it''s'",
      "  default: a",
      "many:",
      "  type: list",
      "  values: [x, \"y, z\"]",
      "  separator: \" / \"",
    ].join("\n"),
  );
  assert.ok(f);
  assert.equal(f.length, 3);
  assert.deepEqual(f[0], {
    name: "name",
    kind: "text",
    default: "Ann",
    multiline: true,
    values: [],
    separator: "",
    format: "",
    yesText: "",
    noText: "",
    display: "",
  });
  assert.deepEqual(f[1].values, ["a", "it's"]);
  assert.equal(f[1].default, "a");
  assert.deepEqual(f[2].values, ["x", "y, z"]);
  assert.equal(f[2].separator, " / ");
});

test("type defaults to text, empty input is no fields, indentation is relative", () => {
  assert.equal(parseFields("")?.length, 0);
  const f = parseFields("    who:\n      default: x\n");
  assert.equal(f?.[0].kind, "text");
  assert.equal(f?.[0].default, "x");
  // A block list written at the same indent as `values:`.
  const g = parseFields("p:\n  type: choice\n  values:\n  - a\n  - b\n");
  assert.deepEqual(g?.[0].values, ["a", "b"]);
});

test("anything unusual is left to the YAML box", () => {
  assert.equal(parseFields("# note\nwho:\n  type: text"), null);
  assert.equal(parseFields("who:\n  type: text # why"), null);
  assert.equal(parseFields("who:\n  type: slider"), null);
  assert.equal(parseFields("who:\n  color: red"), null);
  assert.equal(parseFields("who:\n  default: |\n    a"), null);
  assert.equal(parseFields("who:\n  type: text\nwho:\n  type: text"), null);
  assert.equal(parseFields("who: {type: text}"), null);
  assert.equal(parseFields("- a\n- b"), null);
  assert.equal(parseFields("who:\n  type: text\n   default: x"), null);
});

test("writes what it reads", () => {
  const src = [
    "name:",
    "  type: text",
    "  default: \"A \\\"quoted\\\" one\"",
    "  multiline: true",
    "pick:",
    "  type: choice",
    "  default: \"b\"",
    "  values:",
    "    - \"a\"",
    "    - \"b\"",
    "many:",
    "  type: list",
    "  separator: \", \"",
    "  values: []",
  ].join("\n");
  const f = parseFields(src);
  assert.ok(f);
  assert.equal(serializeFields(f), src);
  assert.deepEqual(parseFields(serializeFields(f)), f);
});

test("fields without a usable name are not written", () => {
  const a = newField("ok");
  const b = newField("not ok");
  const c = newField("ok");
  const d = newField("");
  assert.equal(serializeFields([a, b, c, d]), "ok:\n  type: text");
  assert.equal(serializeFields([]), "");
});

test("layout helpers", () => {
  assert.deepEqual(layoutNames("Hi [[a]], [[b]] and [[a]] {{x}}"), ["a", "b"]);
  assert.equal(renameInLayout("[[a]] [[b]] [[a]]", "a", "z"), "[[z]] [[b]] [[z]]");
  assert.equal(appendToLayout("", "a"), "[[a]]");
  assert.equal(appendToLayout("Name: [[a]]\n\n", "b"), "Name: [[a]]\n[[b]]");
  assert.equal(uniqueFieldName("q", [newField("q"), newField("q2")]), "q3");
});

import { buildLayout, parseLayout } from "./formfields.ts";

test("builder-written layouts round-trip", () => {
  const fields = [{ name: "who" }, { name: "when" }];
  const labels = { who: "Who is it for?", when: "" };
  const layout = buildLayout("Reply details", fields, labels);
  assert.equal(layout, "Reply details\n\nWho is it for?\n[[who]]\n\n[[when]]");
  assert.deepEqual(parseLayout(layout), { intro: "Reply details", labels });
  assert.equal(buildLayout("", [], {}), "");
  assert.deepEqual(parseLayout(""), { intro: "", labels: {} });
});

test("other layouts are left to the user", () => {
  assert.equal(parseLayout("Name: [[who]]"), null);
  assert.equal(parseLayout("[[a]] [[b]]"), null);
  assert.equal(parseLayout("[[a]]\nthanks"), null);
  assert.equal(parseLayout("one\ntwo\n[[a]]"), null);
  assert.equal(parseLayout("[[a]]\n\n[[a]]"), null);
  assert.equal(parseLayout("[[a]]\n\nlater text"), null);
});

test("date, time, yes/no and drop-down settings round-trip", () => {
  const raw = [
    "when:",
    "  type: text",
    "  input: date",
    '  default: "today"',
    '  format: "%Y-%m-%d"',
    "at:",
    "  type: text",
    "  input: time",
    '  format: "%H:%M"',
    "ok:",
    "  type: text",
    "  input: yesno",
    '  yes_text: "attached"',
    '  no_text: ""',
    "pick:",
    "  type: choice",
    '  display: "dropdown"',
    "  values:",
    '    - "a"',
    '    - "b"',
  ].join("\n");
  const fields = parseFields(raw);
  assert.ok(fields);
  assert.deepEqual(fields.map((x) => x.kind), ["date", "time", "yesno", "choice"]);
  assert.equal(fields[0].format, "%Y-%m-%d");
  assert.equal(fields[2].yesText, "attached");
  assert.equal(fields[3].display, "dropdown");
  assert.equal(serializeFields(fields), raw);
});

test("an input kind on a pick list is not understood", () => {
  assert.equal(parseFields("x:\n  type: choice\n  input: date\n  values: []"), null);
});
