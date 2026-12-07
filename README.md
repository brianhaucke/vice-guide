# Vice Guide

**Your Leonida companion.** Vice Guide (VG) is an unofficial AI companion for *Grand Theft Auto VI* Story Mode. Ask Vicki about missions, secrets, vehicles and everything in between, by typing or by voice.

> **Unofficial fan project.** Vice Guide isn't affiliated with, endorsed by or sponsored by Rockstar Games or Take-Two Interactive. *Grand Theft Auto*, *GTA*, *Leonida* and related names and marks belong to their respective owners. This repository contains no game assets. Answers are AI-generated and may be wrong.

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshot-home.png" alt="Vice Guide home screen with the question box, mic button and Ask Vicki button" width="100%">
      <br><sub><b>Ask Vicki anything</b><br>Type a Story Mode question or tap the mic.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshot-answer.png" alt="Vicki's answer to a question about making money early in Story Mode, with numbered citations and a list of sources" width="100%">
      <br><sub><b>Answers with sources</b><br>A direct answer, with numbered citations to the pages it used.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshot-voice.png" alt="Voice recording in progress, with a running timer, a stop button and a Listening message" width="100%">
      <br><sub><b>Tap to talk</b><br>Ask out loud; Vicki can read the answer back.</sub>
    </td>
  </tr>
</table>

<sub>Screenshots taken on a 390 px-wide mobile viewport. The answer is a real response from Vice Guide; answers vary and may be wrong.</sub>

**Case study:** <https://brianhaucke.github.io/vice-guide/> · **Live demo:** coming soon. <!-- Replace with the demo URL. -->

## What it does

- **Ask Vicki anything about Story Mode.** You get one direct answer for each question, with mission-specific spoilers allowed. Vicki gives a brief warning before bigger spoilers. GTA Online isn't covered.
- **Answers with sources.** Vicki uses OpenAI's built-in web search and shows the pages she drew on.
- **Follow-up questions.** Recent questions and answers are sent along with each new question, so follow-ups keep their context.
- **Optional tap-to-talk voice:**
  1. Tap the mic and ask your question out loud.
  2. Your recording is converted to WAV in the browser and transcribed by OpenAI.
  3. The question is answered exactly like a typed one.
  4. Vicki reads the answer aloud, using ElevenLabs text-to-speech.
- **Built-in safeguards:**
  - limits on question length and how often you can ask;
  - hourly limits on voice requests and on audio length and characters spoken, to cap provider costs;
  - a signed, short-lived token, so the speech endpoint reads aloud only Vicki's own answers.

### Voice and browser support

Voice is optional. Typing works everywhere.

- **Recording** needs a browser that can record WebM/Opus audio with `MediaRecorder`. If your browser can't record, the mic button isn't shown; if it can't record WebM, Vicki tells you and suggests typing instead.
- **Desktop Chrome** has had the most voice testing, using local automated browser runs (not included in this repository) with the APIs mocked.
- **iOS Safari** passed device checks on an earlier version of the voice pipeline. The browser-side WAV conversion was later checked on iPhone Safari with a standalone test page, but the complete WAV voice flow hasn't yet been run end to end on a real iPhone, so full iOS Safari support isn't claimed.
- **Android Chrome and Firefox** haven't been tested on real devices.

## Tech stack

- [Next.js](https://nextjs.org) 16 (App Router), React 19 and TypeScript
- Tailwind CSS 4
- [OpenAI](https://platform.openai.com) API:
  - the Responses API with web search, for answers;
  - speech-to-text, for voice questions.
- [ElevenLabs](https://elevenlabs.io) text-to-speech, for spoken answers
- Node's built-in test runner

## Setup

### Prerequisites

- **Node.js 20.9 or newer**, the minimum Next.js 16 supports. Development used Node 22.
- **An OpenAI API key.**
- **An ElevenLabs API key and voice ID**, only if you want voice.

### Install and run

```bash
git clone https://github.com/brianhaucke/vice-guide.git
cd vice-guide
npm install
cp .env.example .env.local   # then fill in your keys
npm run dev
```

Open <http://localhost:3000>.

## Environment variables

Set these in `.env.local`, which is gitignored. Never commit real keys.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `OPENAI_API_KEY` | Yes | — | Answers (`/api/ask`) and voice transcription |
| `VOICE_ENABLED` | No | Off in production | Voice is always on in development. In production it's on only when this is `1`. |
| `VOICE_SPEECH_SECRET` | For voice | — | Signs the speech token. Use at least 32 characters, for example from `openssl rand -base64 32`. Server-only: never prefix it with `NEXT_PUBLIC_`. |
| `ELEVENLABS_API_KEY` | For voice | — | ElevenLabs text-to-speech |
| `ELEVENLABS_VOICE_ID` | For voice | — | The ElevenLabs voice Vicki speaks with. Choose any voice your account can use. |
| `ELEVENLABS_MODEL_ID` | No | `eleven_flash_v2_5` | ElevenLabs model |
| `OPENAI_TRANSCRIBE_MODEL` | No | `gpt-transcribe` | OpenAI transcription model |

> **Costs:** answering questions and handling voice use paid API services from OpenAI and ElevenLabs. Set spending limits in your OpenAI and ElevenLabs dashboards. The app's own rate limits are a safeguard, not a hard cap.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm test` | Run the automated tests |

To run `npx tsc --noEmit` on its own, run `npm run build` or `npm run dev` once first. Next.js generates some of the types it needs.

## Testing and quality

The project has **157 automated tests**, run with `npm test` on Node's built-in test runner. They run offline in a few seconds and never contact OpenAI or ElevenLabs: outgoing requests are intercepted, and the tests use dummy keys.

What the tests cover:

- **Audio uploads are checked before they cost money.** The server accepts only the exact audio format the app produces. Tests try dozens of malformed or disguised files, such as wrong sample rates, stereo, compressed audio labelled as WAV, and headers that lie about their length. Each one is refused before any paid API is called.
- **Spending limits hold under load.** Voice time is capped each hour, per user and for the whole app. Tests send simultaneous uploads and confirm that these in-memory budgets are never exceeded, down to the exact second.
- **Refused voice requests never reach a paid provider.** Tests confirm that a voice request refused for bad input, a limit or missing configuration makes no call to OpenAI or ElevenLabs.
- **Vicki reads aloud only her own answers.** Tests confirm that edited answers, forged or expired tokens and extra fields sent by the browser are all refused, and that each answer plays at most three times.
- **The spoken answer matches the screen.** A test checks that spoken text uses only words from the displayed answer, in order, apart from a few approved pronunciation fixes.
- **Private content stays out of the voice logs.** Tests confirm that transcripts and spoken answers don't appear in the voice routes' logs, and that provider error details never reach the browser.

How each kind of testing fits:

| Kind | What it covers |
|---|---|
| Automated tests (in this repo) | Server routes, validation, limits and voice logic, with the AI providers and browser APIs replaced by stand-ins |
| Local automated browser runs (not in this repo) | The voice flow in desktop Chrome, with the APIs mocked |
| Manual device checks | Real desktop and mobile browsers; see [Voice and browser support](#voice-and-browser-support) |

The automated tests don't cover real devices or real provider responses. There is no CI yet.

## Quality strategy and engineering judgment

Vice Guide is where I applied a QA discipline to an AI product: one whose answers are unpredictable, whose mistakes can mislead users, and whose usage can create real provider costs. AI coding tools drafted much of the implementation and many of the tests. My part was the product direction and the quality strategy: deciding what could go wrong, what needed proof, and when the evidence was good enough.

- **Risk first.** Before deciding what to test, I identified the failures that would matter most: confident but wrong answers, runaway provider costs, the speech endpoint being misused to read arbitrary text, private speech ending up in logs, and audio that behaves differently across browsers. Each became a tested safeguard or a documented limitation.
- **Test at the cheapest layer that proves the point.** Validation, limits and token rules are tested offline with the providers stubbed. Mocked browser runs exercise the voice flow in desktop Chrome. Real devices are kept for what simulation can't show, such as iPhone audio playback. [Testing and quality](#testing-and-quality) lists what each layer covers.
- **Safeguards must fail closed.** Tests focus on what each safeguard should refuse, not only what it should allow, and check that the refusal happens before any paid call.
- **AI output is untrusted by default.** Vicki's instructions require her to separate confirmed facts from speculation, not carry details over from earlier GTA games, and say when the evidence is thin. Every answer shows its sources so players can check them. Answer accuracy isn't measured automatically yet.
- **AI-written code gets the same review as any other change.** Each feature started as a written plan, reviewed before any code changed. Voice was prototyped in a separate spike, then rebuilt in the main app. I directed and reviewed the implementation and approved significant changes before they were committed.
- **Constraints shaped the strategy.** When the API budget ran low, I shifted validation to offline tests with intercepted requests instead of slowing down. The suite runs in seconds and costs nothing.
- **Claims match the evidence.** Each statement about coverage and device support is tied to a specific run and version. The iPhone checks that passed predate the current WAV recording flow, so full iOS support isn't claimed (see [Voice and browser support](#voice-and-browser-support)).

**Next quality steps:** one end-to-end voice turn on a real iPhone with the current WAV flow, device checks on Android Chrome and Firefox, a small evaluation set for answer accuracy, and CI to run the tests on every push.

## Project structure

```
vice-guide/
├── app/
│   ├── api/
│   │   ├── ask/         Answers questions (OpenAI + web search)
│   │   └── voice/       Transcribe (speech-to-text) and speak (text-to-speech)
│   └── page.tsx         Main page; UI components and hooks sit alongside it
├── lib/
│   ├── counselor/       Prompts, answer formatting, citations, speech text and token
│   └── voice/           WAV handling, rate limits, browser recording and playback
└── tests/               Automated tests
```

## Known limitations

- **Rate limits live in server memory.** They reset on restart and aren't shared between server instances, so a public deployment would need a shared store.
- **Per-IP limits trust `x-forwarded-for`.** Only run it behind a proxy that sets this header.
- **Voice needs two paid services,** OpenAI and ElevenLabs.
- **Answers depend on what's published online** about GTA VI, and may be incomplete or wrong.
- **Before deploying,** upgrade Next.js to 16.4.5 or newer. The pinned 16.4.3 is covered by published Next.js advisories that are fixed in 16.4.5.

## License

The original source code in this repository is released under the [MIT License](LICENSE).

The license covers only the original code written for this project. It grants no rights to *Grand Theft Auto*, Rockstar Games' or Take-Two Interactive's names, trademarks, characters or other intellectual property, all of which remain theirs.
