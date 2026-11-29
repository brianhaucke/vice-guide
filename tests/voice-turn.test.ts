import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  initialVoiceState,
  voiceReducer,
  voiceStatusText,
  type VoiceEvent,
  type VoiceState,
} from "@/lib/voice/browser/voice-turn";

const run = (events: VoiceEvent[], from: VoiceState = initialVoiceState) => events.reduce(voiceReducer, from);

const toAnswer: VoiceEvent[] = [
  { type: "start", turn: 1, target: "question" },
  { type: "recorded", turn: 1 },
  { type: "transcribed", turn: 1 },
  { type: "answered", turn: 1, messageId: 2, canSpeak: true },
];

describe("voiceReducer: the happy path", () => {
  it("goes recording → transcribing → asking → speaking → idle", () => {
    const phases: string[] = [];
    let state = initialVoiceState;
    for (const event of [
      ...toAnswer,
      { type: "speech", turn: 1, status: "playing" } as const,
      { type: "speech", turn: 1, status: "ended" } as const,
    ]) {
      state = voiceReducer(state, event);
      phases.push(state.phase);
    }
    assert.deepEqual(phases, ["recording", "transcribing", "asking", "speaking", "speaking", "idle"]);
    assert.deepEqual(state.speech, { messageId: 2, status: "ended", truncated: false, message: undefined });
  });

  it("tracks the recording timer only while recording", () => {
    let state = run([{ type: "start", turn: 1, target: "followUp" }, { type: "tick", turn: 1, seconds: 4.5 }]);
    assert.equal(state.seconds, 4.5);
    assert.equal(state.target, "followUp");
    state = run([{ type: "recorded", turn: 1 }, { type: "tick", turn: 1, seconds: 9 }], state);
    assert.equal(state.seconds, 4.5);
  });

  it("notes when only the start of the answer is spoken", () => {
    const state = run([...toAnswer, { type: "truncated", turn: 1 }]);
    assert.equal(state.speech?.truncated, true);
  });

  it("answers without a speech grant go to idle with a notice", () => {
    const state = run([...toAnswer.slice(0, 3), { type: "answered", turn: 1, messageId: 2, canSpeak: false }]);
    assert.equal(state.phase, "idle");
    assert.equal(state.speech?.status, "no_voice");
  });
});

describe("voiceReducer: stale events", () => {
  it("ignores every event from an older turn", () => {
    const newer = run([...toAnswer, { type: "start", turn: 2, target: "question" }]);
    for (const event of [
      { type: "tick", turn: 1, seconds: 30 },
      { type: "recorded", turn: 1 },
      { type: "transcribed", turn: 1 },
      { type: "answered", turn: 1, messageId: 9, canSpeak: true },
      { type: "speech", turn: 1, status: "playing" },
      { type: "truncated", turn: 1 },
      { type: "end", turn: 1 },
      { type: "stopSpeech", turn: 1 },
      { type: "cancel", turn: 1 },
      { type: "start", turn: 1, target: "followUp" },
    ] as VoiceEvent[]) {
      assert.equal(voiceReducer(newer, event), newer, JSON.stringify(event));
    }
  });

  it("ignores events that don't fit the current stage", () => {
    const recording = run(toAnswer.slice(0, 1));
    assert.equal(voiceReducer(recording, { type: "transcribed", turn: 1 }), recording);
    assert.equal(voiceReducer(recording, { type: "answered", turn: 1, messageId: 2, canSpeak: true }), recording);
    assert.equal(voiceReducer(recording, { type: "speech", turn: 1, status: "playing" }), recording);
  });
});

describe("voiceReducer: cancelling and interrupting", () => {
  const stages = [1, 2, 3, 4].map((count) => run(toAnswer.slice(0, count)));

  it("cancel from any stage returns to idle under a newer turn", () => {
    for (const state of stages) {
      const cancelled = voiceReducer(state, { type: "cancel", turn: 2 });
      assert.deepEqual(cancelled, { ...initialVoiceState, turn: 2 }, state.phase);
      // The cancelled turn's late results change nothing.
      assert.equal(voiceReducer(cancelled, { type: "answered", turn: 1, messageId: 2, canSpeak: true }), cancelled);
    }
  });

  it("a mic tap while Vicki is speaking starts a new recording", () => {
    const state = voiceReducer(stages[3], { type: "start", turn: 2, target: "followUp" });
    assert.equal(state.phase, "recording");
    assert.equal(state.speech, null);
  });

  it("Stop silences speech but keeps the answer's notice state", () => {
    const state = voiceReducer(run([{ type: "speech", turn: 1, status: "playing" }], stages[3]), { type: "stopSpeech", turn: 1 });
    assert.equal(state.phase, "idle");
    assert.equal(state.speech?.status, "stopped");
    assert.equal(voiceReducer(state, { type: "stopSpeech", turn: 1 }), state, "stopping twice is a no-op");
  });

  it("an error before the answer ends the turn without speech", () => {
    const state = voiceReducer(stages[1], { type: "end", turn: 1 });
    assert.equal(state.phase, "idle");
    assert.equal(state.speech, null);
  });

  it("blocked playback stays in speaking until a tap; a retry goes back to loading", () => {
    let state = run([{ type: "speech", turn: 1, status: "blocked" }], stages[3]);
    assert.equal(state.phase, "speaking");
    state = run([{ type: "speech", turn: 1, status: "failed", message: "x" }, { type: "speech", turn: 1, status: "loading" }], state);
    assert.equal(state.phase, "speaking");
    assert.equal(state.speech?.status, "loading");
  });
});

describe("voiceStatusText", () => {
  it("announces the voice-only stages", () => {
    assert.match(voiceStatusText(run(toAnswer.slice(0, 1))), /Recording/);
    assert.match(voiceStatusText(run(toAnswer.slice(0, 2))), /Transcribing/);
    assert.equal(voiceStatusText(run(toAnswer.slice(0, 3))), "", "asking uses the existing 'thinking' status");
    assert.equal(voiceStatusText(run([...toAnswer, { type: "speech", turn: 1, status: "playing" }])), "Vicki is speaking.");
    assert.match(voiceStatusText(run([...toAnswer, { type: "speech", turn: 1, status: "blocked" }])), /Tap to hear Vicki/);
  });
});
