import { isVoiceEnabled } from "@/lib/voice/guard";

import CounselorComposer from "./counselor-composer";

export default function Home() {
  return (
    <>
      <header>
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <a href="#top" className="flex items-center gap-3 rounded-lg">
            <span
              aria-hidden="true"
              className="vice-gradient grid size-9 place-items-center rounded-lg font-display text-base tracking-wide text-background"
            >
              VG
            </span>
            <span className="font-display text-xl uppercase tracking-[0.12em]">Vice Guide</span>
          </a>
          <span className="rounded-full border border-line px-3 py-1 font-mono text-[0.7rem] uppercase tracking-[0.18em] text-muted">
            Unofficial
          </span>
        </div>
      </header>

      <main id="top" className="mx-auto w-full max-w-3xl flex-1 px-4 pb-16 sm:px-6">
        <section aria-labelledby="hero-heading" className="pt-8 pb-8 sm:pt-16 sm:pb-10">
          <h1 id="hero-heading">
            <span className="vice-gradient-text block font-display text-6xl uppercase leading-[0.95] tracking-wide sm:text-8xl">
              Vice Guide
            </span>
            <span className="mt-3 block font-mono text-sm uppercase tracking-[0.3em] text-cyan sm:text-base">
              Your Leonida Companion
            </span>
          </h1>

          <p className="mt-6 inline-flex flex-wrap items-center gap-x-3 gap-y-1 rounded-full border border-line bg-panel/70 px-3.5 py-1.5 text-xs text-muted backdrop-blur">
            <span className="flex items-center gap-2 font-mono font-semibold uppercase tracking-[0.18em] text-foreground">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-cyan shadow-[0_0_8px_var(--cyan)]" />
              Story Mode
            </span>
            <span aria-hidden="true" className="h-3 w-px bg-line" />
            <span>Mission-specific spoilers allowed</span>
          </p>
        </section>

        <section aria-label="Ask Vicki">
          <CounselorComposer voiceEnabled={isVoiceEnabled()} />
        </section>
      </main>

      <footer className="border-t border-line/70">
        <div className="mx-auto w-full max-w-3xl space-y-2 px-4 py-8 text-sm text-muted sm:px-6">
          <p>
            Vice Guide covers Grand Theft Auto VI Story Mode only. GTA Online isn’t supported.
          </p>
          <p>
            Vice Guide is an unofficial fan project. It isn’t affiliated with, endorsed by, or
            sponsored by Rockstar Games or Take-Two Interactive. Answers come from an AI model
            and aren’t verified.
          </p>
        </div>
      </footer>
    </>
  );
}
