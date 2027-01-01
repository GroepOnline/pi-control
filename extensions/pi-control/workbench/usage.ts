import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";

export const counters = () => ({
  requests: 0,
  input: 0,
  read: 0,
  write: 0,
  output: 0,
  total: 0,
  reasoning: null as number | null,
  reportedCost: null as number | null,
  estimatedCost: null as number | null,
});
type Counters = ReturnType<typeof counters>;
const valid = (value: number) => Number.isSafeInteger(value) && value >= 0;

function add(row: Counters, usage: Usage) {
  row.requests++;
  row.input += usage.input;
  row.read += usage.cacheRead;
  row.write += usage.cacheWrite;
  row.output += usage.output;
  const sum = usage.input + usage.cacheRead + usage.cacheWrite + usage.output;
  row.total +=
    valid(usage.totalTokens) && usage.totalTokens > 0 ? usage.totalTokens : sum;
  // Reasoning is a subset of output. Missing information is not a zero.
  if (
    usage.reasoning !== undefined &&
    valid(usage.reasoning) &&
    usage.reasoning <= usage.output
  )
    row.reasoning = (row.reasoning ?? 0) + usage.reasoning;
  const cost = usage.cost;
  if (cost && Number.isFinite(cost.total) && cost.total >= 0) {
    const key =
      cost.totalFromProvider === true ? "reportedCost" : "estimatedCost";
    row[key] = (row[key] ?? 0) + cost.total;
  }
}

const providerRow = () => ({
  ...counters(),
  errors: 0,
  aborted: 0,
  timedRequests: 0,
  elapsed: 0,
  timedOutput: 0,
});
const safeName = (name: string) =>
  typeof name === "string" && /^[a-zA-Z0-9._:/-]{1,128}$/.test(name)
    ? name
    : "other";

export function usageMeter() {
  const providers = new Map<string, ReturnType<typeof providerRow>>();
  const session = counters();
  let run = counters();
  let segment: Counters | undefined;

  function record(message: AssistantMessage) {
    const { stopReason, usage, durationMs } = message;
    if (stopReason === "pending" || stopReason === "deferred") return;
    const key = JSON.stringify([
      safeName(message.provider),
      safeName(message.responseModel ?? message.model),
    ]);
    const bucket =
      providers.size >= 63 && !providers.has(key) ? '["other","other"]' : key;
    const row = providers.get(bucket) ?? providerRow();
    providers.set(bucket, row);
    const failed = stopReason === "error" || stopReason === "aborted";
    if (stopReason === "error") row.errors++;
    if (stopReason === "aborted") row.aborted++;
    if (
      !usage ||
      ![usage.input, usage.cacheRead, usage.cacheWrite, usage.output].every(
        valid
      )
    )
      return;
    const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
    if (!valid(prompt + usage.output) || prompt + usage.output === 0) return;
    // Include reported partial spend even when a response was interrupted.
    add(session, usage);
    add(run, usage);
    if (segment) add(segment, usage);
    if (failed || !prompt) return;
    add(row, usage);
    if (
      durationMs !== undefined &&
      Number.isFinite(durationMs) &&
      durationMs > 0
    ) {
      row.timedRequests++;
      row.elapsed += durationMs;
      row.timedOutput += usage.output;
    }
    return prompt;
  }

  function rows() {
    return Array.from(providers, ([key, { elapsed, timedOutput, ...row }]) => {
      const [provider, model] = JSON.parse(key);
      return {
        provider,
        model,
        ...row,
        meanDurationMs: row.timedRequests
          ? Math.round(elapsed / row.timedRequests)
          : null,
        outputTokensPerSecond: elapsed
          ? Math.round((10000 * timedOutput) / elapsed) / 10
          : null,
      };
    });
  }
  return {
    record,
    rows,
    startRun() {
      run = counters();
    },
    mark() {
      segment = counters();
    },
    snapshot: () => ({ session, run, segment }),
  };
}

export function usageLine(label: string, row: Counters) {
  if (!row.requests) return label + " · no reported usage";
  return [
    `${label} · ${row.total} tokens · ${row.requests} samples`,
    `Fresh ${row.input} · cache read ${row.read} · write ${row.write}`,
    `Output ${row.output}` +
      (row.reasoning === null
        ? ""
        : ` (includes ${row.reasoning} reported reasoning)`),
    ...(row.reportedCost === null
      ? []
      : [`Provider-reported USD ${row.reportedCost.toFixed(5)}`]),
    ...(row.estimatedCost === null
      ? []
      : [`Catalog estimate USD ${row.estimatedCost.toFixed(5)}`]),
  ].join("\n");
}
