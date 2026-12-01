import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseAnswer } from "@/lib/counselor/answer-format";
import { SPEECH_MAX_CHARS, toSpeechText } from "@/lib/counselor/speech-text";

// The words a player sees, in order, mirroring how the composer renders an
// answer: list numbers come from the list's `start`, and "[n]" markers that
// point at a source render as links rather than words. The approved spoken
// forms (below) are applied before splitting into words.
function displayedWords(answer: string, sourceCount: number): string[] {
  const visible = (text: string) =>
    text.replace(/\[(\d{1,2})\]/g, (marker, n) => (Number(n) >= 1 && Number(n) <= sourceCount ? " " : marker));
  const pieces: string[] = [];
  for (const block of parseAnswer(answer)) {
    if (block.type === "paragraph") pieces.push(visible(block.text));
    else block.items.forEach((item, i) => pieces.push(`${block.type === "steps" ? `${block.start + i} ` : ""}${visible(item)}`));
  }
  return words(approvedSpokenForms(pieces.join(" ")));
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// The only speech substitutions the invariant below allows, written out here
// independently of speech-text.ts so that a new substitution there fails these
// tests until it is reviewed and added: a dash between two numbers is read
// "to", and Ammu-Nation is respelled "Am-yoo-Nation".
function approvedSpokenForms(text: string): string {
  return text
    .replace(/\bammu(?:[-‐‑]|\s+)?nation/gi, "Am-yoo-Nation")
    .replace(/(\d[%kKmMbBs]?)\s*[–—]\s*(?=[~$]*\d)/g, "$1 to ");
}

// Every spoken word must appear in the displayed answer, in the same order,
// allowing only the approved substitutions above.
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
  {
    name: "ranges and Ammu-Nation in steps and tips",
    answer:
      "Expect $900–$15,000 at AMMU-NATION [1].\n\n1. Visit 2 — 3 Ammunations\n2. Budget ~$500–$700\n\n- Ammu Nation’s rifles cost 10%—15% more\n- The ammunition lasts 10–15 minutes",
    sources: 1,
  },
];

describe("toSpeechText", () => {
  it("removes citation markers that point at a source, and URLs", () => {
    const { text, truncated } = toSpeechText(ANSWERS[0].answer, 2);
    assert.equal(truncated, false);
    assert.equal(
      text,
      "The closest Am-yoo-Nation to the Vice City safehouse is on Ocean Drive.\n1. Open the map and set a waypoint.\n2. Drive north for about 2 blocks.\n3. Buy the shotgun for $1,250.",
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
    assert.equal(toSpeechText("Costs ~$500 [1] at Ammu-Nation [2].", 2).text, "Costs ~$500 at Am-yoo-Nation.");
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

describe("toSpeechText: numeric ranges are read with \"to\"", () => {
  const spoken = (text: string) => toSpeechText(text, 0).text;

  it("reads an en or em dash between numbers as \"to\", with or without spaces", () => {
    const cases: [string, string][] = [
      ["It costs $900–$15,000.", "It costs $900 to $15,000."],
      ["Answer in 1–3 sentences.", "Answer in 1 to 3 sentences."],
      ["About ~$500–$700.", "About ~$500 to $700."],
      ["Wait 10–15 minutes.", "Wait 10 to 15 minutes."],
      ["Wait 10 – 15 minutes.", "Wait 10 to 15 minutes."],
      ["Wait 10—15 minutes.", "Wait 10 to 15 minutes."],
      ["Wait 10 — 15 minutes.", "Wait 10 to 15 minutes."],
      ["Wait 10 –15 minutes.", "Wait 10 to 15 minutes."],
    ];
    for (const [answer, expected] of cases) assert.equal(spoken(answer), expected, answer);
  });

  it("handles currency, commas, decimals, percentages and suffixes", () => {
    const cases: [string, string][] = [
      ["$1,250–$2,500", "$1,250 to $2,500."],
      ["$900–15,000", "$900 to 15,000."],
      ["~2–~3 stars", "~2 to ~3 stars."],
      ["1.5–2.5 km", "1.5 to 2.5 km."],
      ["$1.2M–$1.5M", "$1.2M to $1.5M."],
      ["10k–20k views", "10k to 20k views."],
      ["10%–20% off", "10% to 20% off."],
      ["10–20% off", "10 to 20% off."],
      ["the 1980s–1990s", "the 1980s to 1990s."],
      ["Pays $1,000,000–$2,000,000.", "Pays $1,000,000 to $2,000,000."],
      ["Costs (~$500–$700) total", "Costs (~$500 to $700) total."],
      ["Ranges: 1–3, 4–6.", "Ranges: 1 to 3, 4 to 6."],
    ];
    for (const [answer, expected] of cases) assert.equal(spoken(answer), expected, answer);
  });

  it("leaves hyphens, dates, scores, negatives, codes and word dashes alone", () => {
    const unchanged = [
      "Lose a 5-star wanted level.",
      "Released 2026-11-30.",
      "They won 3-2.",
      "Items A–Z.",
      "It drops to -5 degrees.",
      "It drops to −5 degrees.",
      "Spend $900-$1,200.",
      "Vice City – Leonida.",
      "Vice City—Leonida.",
      "Mission 3 – the heist.",
      "The heist — 3 crew.",
      "Patch v1.5–2.0.",
      "Call 555–0100.",
      "Dial 1–800–555–0199.",
      "Score 2–3–1.",
      "Chapter 1–A.",
      "Use 3–4x zoom.",
    ];
    for (const answer of unchanged) assert.equal(spoken(answer), answer, answer);
  });

  it("applies inside numbered steps and bullets", () => {
    assert.equal(
      toSpeechText("1. Save $900–$1,200\n2. Wait 10—15 minutes\n\n- Costs ~$500–$700\n- **2–3** stars", 0).text,
      "1. Save $900 to $1,200.\n2. Wait 10 to 15 minutes.\nCosts ~$500 to $700.\n2 to 3 stars.",
    );
  });
});

describe("toSpeechText: Ammu-Nation pronunciation", () => {
  const spoken = (text: string) => toSpeechText(text, 0).text;

  it("respells every form of the name as Am-yoo-Nation", () => {
    const cases: [string, string][] = [
      ["Go to Ammu-Nation.", "Go to Am-yoo-Nation."],
      ["Go to Ammu Nation.", "Go to Am-yoo-Nation."],
      ["Go to Ammunation.", "Go to Am-yoo-Nation."],
      ["Go to AMMU-NATION.", "Go to Am-yoo-Nation."],
      ["Go to ammu-nation.", "Go to Am-yoo-Nation."],
      ["Go to AmmuNation.", "Go to Am-yoo-Nation."],
      ["Go to Ammu‑Nation.", "Go to Am-yoo-Nation."],
      ["Visit two Ammu-Nations.", "Visit two Am-yoo-Nations."],
      ["Visit two AMMU-NATIONS.", "Visit two Am-yoo-Nations."],
      ["Visit two Ammunations.", "Visit two Am-yoo-Nations."],
      ["Ammu-Nation's stock grows.", "Am-yoo-Nation's stock grows."],
      ["Ammu-Nation’s stock grows.", "Am-yoo-Nation’s stock grows."],
      ["The Ammu-Nations' prices vary.", "The Am-yoo-Nations' prices vary."],
      ["**Ammu-Nation** [1], then Ammu-Nation again.", "Am-yoo-Nation, then Am-yoo-Nation again."],
    ];
    for (const [answer, expected] of cases) assert.equal(toSpeechText(answer, 1).text, expected, answer);
  });

  it("leaves ammunition and other words alone", () => {
    for (const answer of [
      "Buy ammunition first.",
      "AMMUNITION is cheap.",
      "Ammunitions run low.",
      "Ammu is not a word.",
      "The nation is Leonida.",
      "Hammu-Nation is a typo.",
      "Ammu-Nationwide sales.",
    ]) {
      assert.equal(spoken(answer), answer, answer);
    }
  });

  it("applies inside numbered steps and bullets", () => {
    assert.equal(
      toSpeechText("1. Open Ammu-Nation\n2. Buy ammunition\n\n- Ammunations restock daily", 0).text,
      "1. Open Am-yoo-Nation.\n2. Buy ammunition.\nAm-yoo-Nations restock daily.",
    );
  });
});

describe("toSpeechText: substitutions are speech-only", () => {
  const answer = "## Gear up\n\nExpect $900–$15,000 at Ammu-Nation [1].\n\n1. Visit 2–3 Ammu-Nations\n- Buy ammunition";

  it("leaves the displayed answer and its parse unchanged", () => {
    const before = JSON.stringify(parseAnswer(answer));
    const copy = answer.slice();
    toSpeechText(answer, 1);
    assert.equal(answer, copy);
    assert.equal(JSON.stringify(parseAnswer(answer)), before);
    assert.deepEqual(parseAnswer(answer), [
      { type: "paragraph", text: "Gear up" },
      { type: "paragraph", text: "Expect $900–$15,000 at Ammu-Nation [1]." },
      { type: "steps", start: 1, items: ["Visit 2–3 Ammu-Nations"] },
      { type: "tips", items: ["Buy ammunition"] },
    ]);
  });

  it("speaks the substituted text", () => {
    assert.equal(
      toSpeechText(answer, 1).text,
      "Gear up.\nExpect $900 to $15,000 at Am-yoo-Nation.\n1. Visit 2 to 3 Am-yoo-Nations.\nBuy ammunition.",
    );
  });

  it("the derived-words check refuses anything beyond the approved substitutions", () => {
    assert.throws(() => assertDerived("Expect $900 to $15,000 at Ammo Nation.", "Expect $900–$15,000 at Ammu-Nation.", 0));
    assert.throws(() => assertDerived("Wait 10 to 15 minutes.", "Wait 10-15 minutes.", 0), "an ASCII hyphen isn't a range");
    assert.throws(() => assertDerived("Pick A to Z.", "Pick A–Z.", 0));
    assertDerived("Expect $900 to $15,000 at Am-yoo-Nation.", "Expect $900–$15,000 at Ammu-Nation.", 0);
  });

  it("keeps the 2,500-character limit, measured after substitution", () => {
    const sentence = (i: number) => `Stop ${i} at Ammu-Nation costs $${i}00–$${i + 1}00.`;
    const long = Array.from({ length: 80 }, (_, i) => sentence(i + 1)).join(" ");
    const full = toSpeechText(long, 0, Infinity).text;
    const result = toSpeechText(long, 0);
    assert.ok(full.length > SPEECH_MAX_CHARS);
    assert.ok(full.length > long.length, "substitutions lengthen the speech");
    assert.equal(result.truncated, true);
    assert.equal(result.totalChars, full.length);
    assert.ok(result.text.length <= SPEECH_MAX_CHARS);
    assert.ok(full.startsWith(result.text));
    assert.match(result.text, /00\.$/);
    assert.ok(!/[–—]|Ammu-Nation/.test(result.text));
    assertDerived(result.text, long, 0);
  });
});
