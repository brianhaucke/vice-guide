// Local mock data for the prototype. Replace `createMockReply` with a real
// counselor service in a future phase; nothing here leaves the browser.

export type HelpMode = "quick" | "walkthrough" | "improve";

export type HelpModeOption = {
  value: HelpMode;
  label: string;
  description: string;
};

export const HELP_MODES: HelpModeOption[] = [
  {
    value: "quick",
    label: "Quick Answer",
    description: "Get straight to the point.",
  },
  {
    value: "walkthrough",
    label: "Walk Me Through It",
    description: "Follow step-by-step instructions.",
  },
  {
    value: "improve",
    label: "Help Me Get Better",
    description: "Understand mechanics and improve your strategy.",
  },
];

export type PlayerMessage = {
  id: number;
  role: "player";
  text: string;
};

export type CounselorMessage = {
  id: number;
  role: "counselor";
  mode: HelpMode;
  intro: string;
  body?: string;
  list?: { style: "steps" | "tips"; items: string[] };
};

export type ConversationMessage = PlayerMessage | CounselorMessage;

export type SuggestedQuestion = {
  genre: string;
  question: string;
};

// Game titles are invented so the samples never imply real game facts.
export const SUGGESTED_QUESTIONS: SuggestedQuestion[] = [
  {
    genre: "RPG",
    question: "I’m playing Lanternfall Chronicles. I’m lost on my next quest. Where should I be heading?",
  },
  {
    genre: "Action",
    question: "I’m playing Ironclad Rift. How do I beat this boss? I keep losing in the second phase.",
  },
  {
    genre: "Build advice",
    question: "I’m playing Hollow Ember. What skills should I invest in first?",
  },
  {
    genre: "Strategy",
    question: "I’m playing Kingdoms of Brass. Why does my current strategy keep failing?",
  },
  {
    genre: "Puzzle",
    question: "I can’t figure out how to solve this puzzle room. Any tips for getting unstuck?",
  },
];

export function getModeLabel(mode: HelpMode): string {
  return HELP_MODES.find((option) => option.value === mode)?.label ?? "";
}

/**
 * Best-effort guess at a game title from phrasing like "I'm playing Halo 3."
 * Returns null when nothing title-like follows "playing".
 */
export function detectGame(question: string): string | null {
  const match = question.match(/\b[Pp]laying\s+([A-Z0-9][^.,!?;:\n]*)/);
  if (!match) return null;
  const title = match[1].split(/\s+(?:and|but|on|with|because|where|when)\s+/)[0].trim();
  return title && title.length <= 40 ? title : null;
}

export function createMockReply(
  game: string | null,
  mode: HelpMode,
  isFollowUp: boolean,
): Omit<CounselorMessage, "id"> {
  const inGame = game ? ` in ${game}` : "";

  switch (mode) {
    case "quick":
      return {
        role: "counselor",
        mode,
        intro: isFollowUp
          ? "Got it. Here’s a quick take on your follow-up."
          : `Here’s the short version${game ? ` for ${game}` : ""}.`,
        body: isFollowUp
          ? "Change one thing at a time so you can tell what actually helps. If nothing shifts after a few attempts, take a short break. Fresh eyes often spot what you missed."
          : "Retrace your last few steps before trying something new. Check your objective screen or map for the active goal, and look for anything you skipped: an unexplored path, an unread hint, or a character you haven’t talked to yet.",
      };
    case "walkthrough":
      return {
        role: "counselor",
        mode,
        intro: isFollowUp
          ? "Let’s work through your follow-up step by step."
          : `Let’s take this one step at a time${inGame}.`,
        list: {
          style: "steps",
          items: isFollowUp
            ? [
                "Think back to your last attempt and note where it started to go wrong.",
                "Pick the single biggest problem from that attempt to focus on.",
                "Try again while concentrating only on that problem.",
                "Once it feels manageable, move on to the next issue.",
              ]
            : [
                "Note where you are, your current objective, and the last thing you completed.",
                "Open your quest log, map, or objective screen to confirm what the game wants next.",
                "Return to the last place or character tied to that objective and look for anything you can interact with.",
                "If a fight is blocking you, spend one attempt just watching patterns instead of trying to win.",
                "Adjust one thing, such as your gear, route, or timing, then try again and compare.",
              ],
        },
      };
    case "improve":
      return {
        role: "counselor",
        mode,
        intro: isFollowUp
          ? "Let’s build on that with a few more ideas."
          : `Here are a few ways to sharpen your approach${inGame}.`,
        list: {
          style: "tips",
          items: isFollowUp
            ? [
                "Notice what went well last time so you can repeat it on purpose.",
                "Look for patterns in your losses, like timing, positioning, or running low on resources.",
                "Set a small goal for your next session, such as surviving longer or trying one new technique.",
              ]
            : [
                "Learn before you optimize: watch how enemies, systems, or opponents behave before committing to a plan.",
                "Change one variable per attempt so you can see exactly what made the difference.",
                "Revisit tutorials, tooltips, or in-game guides. They often make more sense once you’ve played a while.",
                "Practice the hardest part on its own if the game allows it, then put everything back together.",
              ],
        },
      };
  }
}
