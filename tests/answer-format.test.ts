// parseAnswer moved out of the composer unchanged. These pin its behavior so
// the on-screen answer and the spoken answer keep sharing the same parse.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseAnswer, stripEmphasis } from "@/lib/counselor/answer-format";

describe("parseAnswer", () => {
  it("joins paragraph lines and splits paragraphs on blank lines", () => {
    assert.deepEqual(parseAnswer("First line\nsame paragraph.\n\nSecond paragraph."), [
      { type: "paragraph", text: "First line same paragraph." },
      { type: "paragraph", text: "Second paragraph." },
    ]);
  });

  it("groups numbered steps, keeping the first number as the list start", () => {
    assert.deepEqual(parseAnswer("Do this:\n3. Open the map [1]\n4) Pick **Ammu-Nation**\n\nDone."), [
      { type: "paragraph", text: "Do this:" },
      { type: "steps", start: 3, items: ["Open the map [1]", "Pick Ammu-Nation"] },
      { type: "paragraph", text: "Done." },
    ]);
  });

  it("groups -, * and • bullets as tips", () => {
    assert.deepEqual(parseAnswer("- one\n* *two*\n• three"), [{ type: "tips", items: ["one", "two", "three"] }]);
  });

  it("starts a new list when the kind changes", () => {
    assert.deepEqual(parseAnswer("1. a\n- b\n2. c"), [
      { type: "steps", start: 1, items: ["a"] },
      { type: "tips", items: ["b"] },
      { type: "steps", start: 2, items: ["c"] },
    ]);
  });

  it("drops heading markers and trims whitespace", () => {
    assert.deepEqual(parseAnswer("  ## Where to go  \n\n\n  text  "), [
      { type: "paragraph", text: "Where to go" },
      { type: "paragraph", text: "text" },
    ]);
  });

  it("returns no blocks for empty text", () => {
    assert.deepEqual(parseAnswer(""), []);
    assert.deepEqual(parseAnswer("\n \n"), []);
  });
});

describe("stripEmphasis", () => {
  it("removes bold and italic markers but not lone asterisks", () => {
    assert.equal(stripEmphasis("**Bold** and *italic* text"), "Bold and italic text");
    assert.equal(stripEmphasis("5 * 3 = 15"), "5 * 3 = 15");
  });
});
