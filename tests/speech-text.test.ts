import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseAnswer } from "@/lib/counselor/answer-format";
import { SPEECH_MAX_CHARS, toSpeechText } from "@/lib/counselor/speech-text";

// The words a player sees, in order, mirroring how the composer renders an
// answer: list numbers come from the list's `start`, and "[n]" markers that
// point at a source render as links rather than words.
function displayedWords(answer: string, sourceCount: number): string[] {
  const visible = (text: string) =>
    text.replace(/\[(\d{1,2})\]/g, (marker, n) => (Number(n) >= 1 && Number(n) <= sourceCount ? " " : marker));
  const pieces: string[] = [];
  for (const block of parseAnswer(answer)) {
    if (block.type === "paragraph") pieces.push(visible(block.text));
    else block.items.forEach((item, i) => pieces.push(`${block.type === "steps" ? `${block.start + i} ` : ""}${visible(item)}`));
  }
  return words(pieces.join(" "));
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// Every spoken word must appear in the displayed answer, in the same order.
function assertDerived(spoken: string, answer: string, sourceCount: number) {
  const shown = displayedWords(answer, sourceCount);
  let at = 0;
  for (const word of words(spoken)) {
    while (at < shown.length && shown[at] !== word) at += 1;
    assert.ok(at < shown.length, `"${word}" is not in the displayed answer (in order)\nspoken: ${spoken}`);
    at += 1;
  }
}

const ANSWERS: { name: string; answer: string; sources: number }[] = [
  {
    name: "steps with citations",
    answer:
      "The closest Ammu-Nation to the Vice City safehouse is on Ocean Drive [1].\n\n1. Open the map and set a waypoint [1]\n2. Drive north for about 2 blocks\n3. Buy the shotgun for $1,250 [2]",
    sources: 2,
  },
  {
    name: "tips, bold and a heading",
    answer: "## Losing a 5-star wanted level\n\n**Short answer:** break line of sight first [1].\n\n- Hide under a bridge\n- Swap cars *quickly*\n- Don't shoot back!",
    sources: 1,
  },
  {
    name: "URLs and markdown links",
    answer:
      "Check the official guide at https://www.rockstargames.com/VI/guide. You can also read [IGN's walkthrough](https://www.ign.com/gta6) or www.gtaforums.com (fan notes).",
    sources: 0,
  },
  {
    name: "a bracketed number with no source stays",
    answer: "Press [2] to switch to Lucia [1]. Marker [9] has no source.",
    sources: 1,
  },
  { name: "steps starting at 4", answer: "Continue from step 4:\n4. Retry Checkpoint\n5) Equip armor", sources: 0 },
];

describe("toSpeechText", () => {
  it("removes citation markers that point at a source, and URLs", () => {
    const { text, truncated } = toSpeechText(ANSWERS[0].answer, 2);
    assert.equal(truncated, false);
    assert.equal(
      text,
      "The closest Ammu-Nation to the Vice City safehouse is on Ocean Drive.\n1. Open the map and set a waypoint.\n2. Drive north for about 2 blocks.\n3. Buy the shotgun for $1,250.",
    );
    assert.equal(toSpeechText(ANSWERS[2].answer, 0).text, "Check the official guide at. You can also read IGN's walkthrough or (fan notes).");
  });

  it("drops Markdown and ends each line with punctuation, keeping existing punctuation", () => {
    assert.equal(
      toSpeechText(ANSWERS[1].answer, 1).text,
      "Losing a 5-star wanted level.\nShort answer: break line of sight first.\nHide under a bridge.\nSwap cars quickly.\nDon't shoot back!",
    );
  });

  it("keeps a single tilde, which means 'about'", () => {
    assert.equal(toSpeechText("It takes ~2 minutes.", 0).text, "It takes ~2 minutes.");
    assert.equal(toSpeechText("It costs ~$500.", 0).text, "It costs ~$500.");
    assert.equal(toSpeechText("Expect ~2 to ~3 stars", 0).text, "Expect ~2 to ~3 stars.");
    assert.equal(toSpeechText("1. Drive ~500 m north\n- Costs ~$1,250", 0).text, "1. Drive ~500 m north.\nCosts ~$1,250.");
  });

  it("drops ~~strikethrough~~ markers but keeps the text, as on screen", () => {
    assert.equal(toSpeechText("Use the ~~old~~ new route.", 0).text, "Use the old new route.");
    assert.equal(toSpeechText("~~Two words~~ here and ~~more~~ there.", 0).text, "Two words here and more there.");
    assert.equal(toSpeechText("Skip ~~the~~ ~2 minute wait.", 0).text, "Skip the ~2 minute wait.", "both in one line");
    assert.equal(toSpeechText("A ~~ lone pair ~~ stays.", 0).text, "A ~~ lone pair ~~ stays.", "not strikethrough: spaces inside");
  });

  it("still strips nearby Markdown the same way", () => {
    assert.equal(toSpeechText("**Bold**, *italic*, __under__ and `code`.", 0).text, "Bold, italic, under and code.");
    assert.equal(toSpeechText("- **~$500** for the ~~old~~ *Vapid* `Dominator`", 0).text, "~$500 for the old Vapid Dominator.");
    assert.equal(toSpeechText("Costs ~$500 [1] at Ammu-Nation [2].", 2).text, "Costs ~$500 at Ammu-Nation.");
  });

  it("keeps bracketed numbers that aren't citations, as the screen shows them", () => {
    assert.equal(toSpeechText(ANSWERS[3].answer, 1).text, "Press [2] to switch to Lucia. Marker [9] has no source.");
    assert.equal(toSpeechText("Lucia [1].", 0).text, "Lucia [1].", "no sources: nothing is a citation");
  });

  it("numbers steps the way the list on screen does", () => {
    assert.equal(toSpeechText(ANSWERS[4].answer, 0).text, "Continue from step 4:\n4. Retry Checkpoint.\n5. Equip armor.");
    assert.equal(toSpeechText("1. a\n1. b\n1. c", 0).text, "1. a.\n2. b.\n3. c.");
  });

  it("is deterministic", () => {
    for (const { answer, sources } of ANSWERS) assert.deepEqual(toSpeechText(answer, sources), toSpeechText(answer, sources));
  });

  it("only uses words from the displayed answer, in order", () => {
    for (const { name, answer, sources } of ANSWERS) {
      const { text } = toSpeechText(answer, sources);
      assert.ok(text, name);
      assertDerived(text, answer, sources);
    }
  });

  it("returns empty text when there is nothing to say", () => {
    assert.deepEqual(toSpeechText("https://example.com [1]", 1), { text: "", truncated: false, totalChars: 0 });
  });
});

describe("toSpeechText length limit", () => {
  const sentence = (i: number) => `Mission ${i} starts at the Vice Beach pier and pays $${i * 100}.`;
  const long = Array.from({ length: 80 }, (_, i) => sentence(i + 1)).join(" ");

  it("leaves answers at the limit alone", () => {
    const exact = "a".repeat(SPEECH_MAX_CHARS - 1) + ".";
    assert.deepEqual(toSpeechText(exact, 0), { text: exact, truncated: false, totalChars: SPEECH_MAX_CHARS });
  });

  it("cuts long answers at the last whole sentence and reports it", () => {
    const full = toSpeechText(long, 0, Infinity).text;
    const result = toSpeechText(long, 0);
    assert.ok(full.length > SPEECH_MAX_CHARS);
    assert.equal(result.truncated, true);
    assert.equal(result.totalChars, full.length);
    assert.ok(result.text.length <= SPEECH_MAX_CHARS);
    assert.ok(result.text.length > SPEECH_MAX_CHARS - sentence(80).length, "uses as much as fits");
    assert.ok(full.startsWith(result.text), "a prefix of the full speech");
    assert.match(result.text, /\.$/);
    assert.match(full.slice(result.text.length), /^ Mission/, "cut between sentences");
    assertDerived(result.text, long, 0);
  });

  it("never cuts right after a step number", () => {
    const answer = "Steps:\n1. Go to the docks and wait for Jason\n2. Follow the boat";
    const { text, truncated } = toSpeechText(answer, 0, 50);
    assert.equal(truncated, true);
    assert.equal(text, "Steps:\n1. Go to the docks and wait for Jason.");
  });

  it("falls back to a word boundary with an ellipsis, never sounding finished", () => {
    const run = "word ".repeat(1000).trim();
    const { text, truncated } = toSpeechText(run, 0);
    assert.equal(truncated, true);
    assert.ok(text.length <= SPEECH_MAX_CHARS);
    assert.match(text, /word…$/);
    assertDerived(text, run, 0);
  });
});
