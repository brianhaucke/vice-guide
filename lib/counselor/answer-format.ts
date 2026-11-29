// Splits a counselor answer into the blocks the composer renders. Shared by the
// on-screen answer and the spoken answer (speech-text.ts) so both are derived
// from the same parse. Pure and safe for the browser.

export type Block =
  | { type: "paragraph"; text: string }
  | { type: "steps"; start: number; items: string[] }
  | { type: "tips"; items: string[] };

export function stripEmphasis(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|\W)\*(\S(?:.*?\S)?)\*(?=\W|$)/g, "$1$2");
}

export function parseAnswer(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    const step = line.match(/^(\d+)[.)]\s+(.*)$/);
    const tip = line.match(/^[-*•]\s+(.*)$/);
    const last = blocks[blocks.length - 1];

    if (!line) {
      flushParagraph();
    } else if (step) {
      flushParagraph();
      const item = stripEmphasis(step[2]);
      if (last?.type === "steps") last.items.push(item);
      else blocks.push({ type: "steps", start: Number(step[1]), items: [item] });
    } else if (tip) {
      flushParagraph();
      const item = stripEmphasis(tip[1]);
      if (last?.type === "tips") last.items.push(item);
      else blocks.push({ type: "tips", items: [item] });
    } else {
      paragraph.push(stripEmphasis(line.replace(/^#+\s*/, "")));
    }
  }
  flushParagraph();
  return blocks;
}
