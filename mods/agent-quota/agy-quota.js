const maxAge = 15 * 60;
const periods = [["five_hour", "5h"], ["weekly", "weekly"]];
const pools = ["gemini", "3p"];
const quotaIds = new Set(pools.flatMap(pool => periods.map(([, suffix]) => `${pool}-${suffix}`)));
const resetTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isCurrent(window, now) {
  return Number.isFinite(window?.remaining_percent) &&
    window.remaining_percent >= 0 && window.remaining_percent <= 100 &&
    Number.isFinite(window.resets_at) && window.resets_at > now &&
    Number.isFinite(window.fetched_at_unix) && window.fetched_at_unix <= now &&
    now - window.fetched_at_unix <= maxAge;
}

export function mergeAgyUsage(previous, report, now) {
  const groups = report?.command?.data?.groups;
  if (report?.status !== "SUCCESS" || report.command?.name !== "usage" ||
      !Array.isArray(groups) || !Number.isFinite(now)) return null;

  const windows = {};
  for (const id of quotaIds) {
    const window = previous?.windows?.[id];
    if (isCurrent(window, now)) {
      const { remaining_percent, resets_at, fetched_at_unix } = window;
      windows[id] = { remaining_percent, resets_at, fetched_at_unix };
    }
  }

  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue;
    for (const bucket of group.buckets) {
      if (!quotaIds.has(bucket?.id)) continue;
      if (bucket.disabled === true) {
        delete windows[bucket.id];
        continue;
      }

      const { remaining_fraction, reset_time } = bucket;
      if (!Number.isFinite(remaining_fraction) || remaining_fraction < 0 || remaining_fraction > 1 ||
          typeof reset_time !== "string" || !resetTimestamp.test(reset_time)) continue;
      const resets_at = Date.parse(reset_time) / 1000;
      if (Number.isFinite(resets_at) && resets_at > now) {
        windows[bucket.id] = { remaining_percent: remaining_fraction * 100, resets_at, fetched_at_unix: now };
      }
    }
  }
  return { windows };
}

function modelPool(model) {
  if (typeof model !== "string") return null;
  const name = model.trim().toLowerCase();
  if (/gemini|flash|learnlm/.test(name)) return "gemini";
  if (/claude|sonnet|haiku|opus|gpt|^o[134]\b/.test(name)) return "3p";
  return null;
}

export function agyQuotaWindows(snapshot, now, model) {
  const pool = modelPool(model);
  const candidatePools = pool ? [pool] : pools;
  const windows = [];
  let fetched_at_unix = null;

  for (const [kind, suffix] of periods) {
    let lowest;
    // For an unknown model, show the lowest usable reading for this period.
    for (const candidatePool of candidatePools) {
      const window = snapshot?.windows?.[`${candidatePool}-${suffix}`];
      if (isCurrent(window, now) && (!lowest || window.remaining_percent < lowest.remaining_percent)) {
        lowest = window;
      }
    }
    if (!lowest) continue;
    const { remaining_percent, resets_at } = lowest;
    windows.push({ kind, remaining_percent, resets_at });
    fetched_at_unix = Math.max(fetched_at_unix ?? lowest.fetched_at_unix, lowest.fetched_at_unix);
  }

  return { windows, fetched_at_unix };
}
