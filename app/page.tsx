import CounselorComposer from "./counselor-composer";

const STEPS = [
  {
    title: "Tell Game Counselor which game you’re playing.",
    detail: "Just mention it in your question. Any genre works, from sprawling RPGs to tight puzzle games.",
  },
  {
    title: "Describe what you’re stuck on.",
    detail: "A quest, a boss, a build, or a mechanic that just isn’t clicking, in your own words.",
  },
  {
    title: "Get clear guidance that helps you move forward.",
    detail: "Quick answers by default, or switch to a step-by-step walkthrough or tips to level up your play.",
  },
];

export default function Home() {
  return (
    <>
      <header className="border-b border-line">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
          <a href="#top" className="flex items-center gap-3 rounded-lg">
            <span
              aria-hidden="true"
              className="grid size-9 place-items-center rounded-lg bg-grape/15 ring-1 ring-grape/40"
            >
              <span className="pixel-dpad" />
            </span>
            <span className="text-lg font-bold tracking-tight">Game Counselor</span>
          </a>
          <nav aria-label="Main">
            <ul className="flex items-center gap-1 text-sm font-medium sm:text-base">
              <li>
                <a
                  href="#how-it-works"
                  className="rounded-lg px-3 py-2 text-muted transition-colors hover:bg-panel hover:text-foreground"
                >
                  How it works
                </a>
              </li>
              <li>
                <a
                  href="#about"
                  className="rounded-lg px-3 py-2 text-muted transition-colors hover:bg-panel hover:text-foreground"
                >
                  About
                </a>
              </li>
            </ul>
          </nav>
        </div>
      </header>

      <main id="top" className="mx-auto w-full max-w-6xl flex-1 scroll-mt-4 px-4 sm:px-6">
        <section aria-labelledby="hero-heading" className="pt-10 pb-6 sm:pt-14 sm:pb-8">
          <p className="font-mono text-sm uppercase tracking-widest text-lime">
            Your friendly gaming companion
          </p>
          <div aria-hidden="true" className="pixel-rule mt-3 w-20" />
          <h1
            id="hero-heading"
            className="mt-6 max-w-3xl text-4xl font-bold tracking-tight text-balance sm:text-5xl lg:text-6xl"
          >
            Every game has a way forward.
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
            Stuck on a quest, a tough boss, a confusing mechanic, or a build that isn’t working?
            Game Counselor helps you through the difficult moments so you can get back to playing.
          </p>
          <p className="mt-4 max-w-2xl text-lg font-medium">
            Ready when you are. Just ask below.
          </p>
        </section>

        <section aria-label="Ask a question" className="pb-16">
          <CounselorComposer />
        </section>

        <section
          id="how-it-works"
          aria-labelledby="how-heading"
          className="scroll-mt-4 border-t border-line py-14"
        >
          <h2 id="how-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">
            How it works
          </h2>
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="rounded-2xl border border-line bg-panel p-6">
                <span
                  aria-hidden="true"
                  className="inline-grid size-10 place-items-center rounded-md bg-lime font-mono font-bold text-background"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <p className="mt-4 text-lg font-semibold">{step.title}</p>
                <p className="mt-2 text-muted">{step.detail}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer id="about" className="scroll-mt-4 border-t border-line bg-panel">
        <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
          <h2 className="flex items-center gap-3 text-lg font-bold">
            <span aria-hidden="true" className="pixel-dpad" />
            About Game Counselor
          </h2>
          <p className="mt-3 max-w-2xl text-muted">
            Game Counselor is an early prototype of a gaming companion that helps players get
            unstuck, understand mechanics, and improve their skills. Responses on this page are
            sample text generated in your browser. AI-powered answers aren’t available yet.
          </p>
        </div>
      </footer>
    </>
  );
}
