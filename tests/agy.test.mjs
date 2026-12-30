import assert from "node:assert/strict";
import test from "node:test";
import { agyQuotaWindows, mergeAgyUsage } from "../mods/agent-quota/agy-quota.js";

const now = Date.parse("2026-12-30T12:00:00Z") / 1000;

function bucket(id, remaining, seconds = 3600) {
  return {
    id,
    window: id.endsWith("weekly") ? "weekly" : "5h",
    remaining_fraction: remaining,
    reset_time: new Date((now + seconds) * 1000).toISOString(),
  };
}

function usage(...groups) {
  return { status: "SUCCESS", command: { name: "usage", data: { groups } } };
}

function group(name, ...buckets) {
  return { name, buckets };
}

test("normalizes only allowlisted quota IDs and strips other report data", () => {
  const report = usage(
    group("Gemini Models", { ...bucket("gemini-5h", 0.01), description: "extra text" }, bucket("gemini-weekly", 0.75)),
    group("Claude and GPT models", bucket("3p-5h", 0.5)),
    group("Other quotas", bucket("gemini-argon-wtu-weekly", 0.1), bucket("credits", 0.9)),
  );
  report.conversation_id = "fixture-conversation";
  report.response = "fixture-response";
  report.command.data.plan = "fixture-plan";
  const reading = mergeAgyUsage(null, report, now);
  assert.deepEqual(reading, { windows: {
    "gemini-5h": { remaining_percent: 1, resets_at: now + 3600, fetched_at_unix: now },
    "gemini-weekly": { remaining_percent: 75, resets_at: now + 3600, fetched_at_unix: now },
    "3p-5h": { remaining_percent: 50, resets_at: now + 3600, fetched_at_unix: now },
  } });
});

test("selects the current model pool or the lowest usable percentages by period", () => {
  const reading = mergeAgyUsage(null, usage(
    group("Gemini Models", bucket("gemini-5h", 0.75, 1000), bucket("gemini-weekly", 0.1, 7300)),
    group("Claude and GPT models", bucket("3p-5h", 0.2, 5000), bucket("3p-weekly", 0.95, 8100)),
  ), now);
  const gemini = [
    { kind: "five_hour", remaining_percent: 75, resets_at: now + 1000 },
    { kind: "weekly", remaining_percent: 10, resets_at: now + 7300 },
  ];
  const thirdParty = [
    { kind: "five_hour", remaining_percent: 20, resets_at: now + 5000 },
    { kind: "weekly", remaining_percent: 95, resets_at: now + 8100 },
  ];

  for (const model of ["Gemini Flash", "Flash", "LearnLM"]) {
    assert.deepEqual(agyQuotaWindows(reading, now, model), { windows: gemini, fetched_at_unix: now });
  }
  for (const model of ["Claude Sonnet", "GPT-OSS 120B", "o3-mini", "Opus"]) {
    assert.deepEqual(agyQuotaWindows(reading, now, model), { windows: thirdParty, fetched_at_unix: now });
  }
  for (const model of [undefined, "Future Model"]) {
    assert.deepEqual(agyQuotaWindows(reading, now, model), {
      windows: [thirdParty[0], gemini[1]],
      fetched_at_unix: now,
    });
  }
});

test("keeps each omitted window with its own timestamp until TTL or reset", () => {
  const first = mergeAgyUsage(null, usage(
    group("Gemini Models", bucket("gemini-5h", 0.8, 600), bucket("gemini-weekly", 0.75)),
    group("Claude and GPT models", bucket("3p-weekly", 0.25)),
  ), now);
  const second = mergeAgyUsage(first, usage(
    group("Gemini Models", bucket("gemini-weekly", 0.6)),
  ), now + 500);

  assert.equal(second.windows["gemini-5h"].fetched_at_unix, now);
  assert.equal(second.windows["gemini-weekly"].fetched_at_unix, now + 500);
  assert.equal(second.windows["3p-weekly"].fetched_at_unix, now);
  assert.equal(first.windows["gemini-weekly"].remaining_percent, 75);

  assert.deepEqual(agyQuotaWindows(second, now + 600, "Gemini").windows, [
    { kind: "weekly", remaining_percent: 60, resets_at: now + 3600 },
  ]);
  assert.equal(agyQuotaWindows(second, now + 900).windows[0].remaining_percent, 25);
  assert.deepEqual(agyQuotaWindows(second, now + 901), {
    windows: [{ kind: "weekly", remaining_percent: 60, resets_at: now + 3600 }],
    fetched_at_unix: now + 500,
  });
  assert.deepEqual(agyQuotaWindows(second, now + 901, "Claude").windows, []);
  assert.deepEqual(agyQuotaWindows(second, now + 1401).windows, []);
  assert.deepEqual(mergeAgyUsage(second, usage(), now + 1401), { windows: {} });
});

test("omits explicitly disabled quota and preserves other eligible readings through incomplete reports", () => {
  const initial = mergeAgyUsage(null, usage(
    group("Gemini Models", bucket("gemini-5h", 0.8), bucket("gemini-weekly", 0.75)),
    group("Claude and GPT models", bucket("3p-5h", 0.25), bucket("3p-weekly", 0.65)),
  ), now);
  const partial = mergeAgyUsage(initial, usage(
    group("Gemini Models", { id: "gemini-5h", disabled: true }, bucket("gemini-weekly", 0)),
    group("Claude and GPT models", { id: "3p-5h", remaining_fraction: 1 },
      { ...bucket("3p-weekly", 1), reset_time: "1970-01-01T00:00:00Z" }),
  ), now + 30);

  assert.equal(partial.windows["gemini-5h"], undefined);
  assert.equal(partial.windows["gemini-weekly"].remaining_percent, 0);
  assert.deepEqual(partial.windows["3p-5h"], initial.windows["3p-5h"]);
  assert.deepEqual(partial.windows["3p-weekly"], initial.windows["3p-weekly"]);
});

test("ignores malformed bucket data, count-only quotas, and invalid observation times", () => {
  const reading = mergeAgyUsage(null, usage(
    null,
    group("Gemini Models", bucket("gemini-5h", true), bucket("gemini-weekly", 1.1)),
    group("Claude and GPT models", bucket("3p-5h", -1), { ...bucket("3p-weekly", 0.5), reset_time: "10000" }),
    group("Counts", { id: "gemini-5h", remaining_amount: 2, reset_time: "2026-12-30T15:00:00Z" }),
  ), now);

  assert.deepEqual(reading, { windows: {} });
  const future = mergeAgyUsage(null, usage(group("Gemini Models", bucket("gemini-5h", 0.5))), now + 1);
  assert.deepEqual(agyQuotaWindows(future, now).windows, []);
  assert.deepEqual(agyQuotaWindows(future, Number.NaN).windows, []);
  assert.deepEqual(agyQuotaWindows(null, now), { windows: [], fetched_at_unix: null });
});

test("signals failure for unsuccessful and unrelated command envelopes", () => {
  assert.equal(mergeAgyUsage(null, null, now), null);
  assert.equal(mergeAgyUsage(null, {}, now), null);
  assert.equal(mergeAgyUsage(null, { ...usage(), status: "ERROR" }, now), null);
  assert.equal(mergeAgyUsage(null, { status: "SUCCESS", command: { name: "other", data: { groups: [] } } }, now), null);
});
