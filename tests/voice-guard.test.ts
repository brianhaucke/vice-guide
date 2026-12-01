// The in-memory hourly budgets behind the transcription route's audio limits.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { hourlyBudget, perKeyHourlyBudget } from "@/lib/voice/guard";

const HOUR = 3_600_000;
const START = Date.UTC(2031, 5, 1);

beforeEach(() => mock.timers.enable({ apis: ["Date"], now: START }));
afterEach(() => mock.timers.reset());

describe("hourlyBudget", () => {
  it("charges until the limit, exactly", () => {
    const budget = hourlyBudget(100);
    assert.equal(budget.take(62), true);
    assert.equal(budget.take(38), true);
    assert.equal(budget.take(1), false);
  });

  it("release gives back a charge, never below zero", () => {
    const budget = hourlyBudget(100);
    budget.take(62);
    budget.release(62);
    assert.equal(budget.take(100), true);
    budget.release(500);
    assert.equal(budget.take(100), true);
    assert.equal(budget.take(1), false);
  });

  it("resets at the top of the hour", () => {
    const budget = hourlyBudget(100);
    budget.take(100);
    mock.timers.tick(HOUR - 1);
    assert.equal(budget.take(1), false);
    mock.timers.tick(1);
    assert.equal(budget.take(100), true);
  });
});

describe("perKeyHourlyBudget", () => {
  it("keeps a separate budget per client and says how long until it resets", () => {
    const budget = perKeyHourlyBudget(600);
    for (let i = 0; i < 9; i += 1) assert.equal(budget.take("a", 62), null);
    assert.equal(budget.take("a", 62), 3600);
    assert.equal(budget.take("a", 42), null, "558 + 42 = 600 fits");
    assert.equal(budget.take("b", 600), null, "b is separate");
    mock.timers.tick(HOUR - 90_000);
    assert.equal(budget.take("a", 1), 90);
  });

  it("a refusal charges nothing", () => {
    const budget = perKeyHourlyBudget(100);
    budget.take("a", 90);
    assert.notEqual(budget.take("a", 20), null);
    assert.equal(budget.take("a", 10), null, "the refused 20 wasn't charged");
  });

  it("release gives back a charge for the current hour only", () => {
    const budget = perKeyHourlyBudget(100);
    budget.take("a", 100);
    budget.release("a", 40);
    assert.equal(budget.take("a", 40), null);
    assert.notEqual(budget.take("a", 1), null);
    budget.release("unknown", 10); // no-op
    mock.timers.tick(HOUR);
    budget.release("a", 100); // last hour's entry: no effect on the new hour
    assert.equal(budget.take("a", 100), null);
    assert.notEqual(budget.take("a", 1), null);
  });

  it("resets each client at the top of the hour", () => {
    const budget = perKeyHourlyBudget(100);
    budget.take("a", 100);
    mock.timers.tick(HOUR);
    assert.equal(budget.take("a", 100), null);
  });

  it("forgets clients from earlier hours once it holds more than 10,000", () => {
    const budget = perKeyHourlyBudget(10);
    for (let i = 0; i <= 10_000; i += 1) budget.take(`old-${i}`, 10);
    mock.timers.tick(HOUR);
    assert.equal(budget.take("new", 10), null);
    // An old client starts fresh in the new hour either way.
    assert.equal(budget.take("old-1", 10), null);
  });

  it("can't be overspent by many concurrent takes", async () => {
    const budget = perKeyHourlyBudget(600);
    const results = await Promise.all(Array.from({ length: 50 }, async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return budget.take("a", 62);
    }));
    assert.equal(results.filter((wait) => wait === null).length, 9);
  });
});
