/**
 * Eval 1: does the assistant call the right tools with the right inputs?
 *
 * Sends each case in evals/tool-routing/cases.json to /api/assistant on a dev server started in eval mode, then
 * grades the tool calls with code (no judge model). Writes results.jsonl, traces/ and errors.jsonl under
 * .claude/hillclimb/tool-routing/<variant>/ and prints a summary.
 *
 *   ASSISTANT_EVAL=1 pnpm dev                # in another terminal
 *   pnpm eval:tools --only v01,f01,a01       # a pilot
 *   pnpm eval:tools                          # every case, 1 rep
 *   pnpm eval:tools --self-test              # checks the grader offline; no API calls
 *
 * Flags: --base-url (http://localhost:3000), --variant (baseline), --reps (1), --model (claude-haiku-5-5),
 * --only id,id, --concurrency (4), --timeout-s (120).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { EvalReport, StreamEvent } from "../src/lib/assistant/protocol";

// ---------- cases ----------

type DateSpec =
  | null // must be absent
  | "any"
  | { abs: string }
  | { next: string } // next MM-DD on or after today
  | { inDays: number }
  | { weekday: number; minDays: number } // 0 = Sunday
  | { month: string } // any day in the next such month
  | { daysAfterFrom: number }
  | { sameAsFromOrAbsent: true }
  | { oneOf: DateSpec[] };

type HeadcountSpec = null | "any" | number | { max: number } | { oneOf: HeadcountSpec[] };

type Case = {
  id: string;
  tags: string[];
  message: string;
  note?: string;
  expect: {
    tools: {
      call: string[];
      forbid?: string[];
      order?: string[];
      /** Calling no tool at all also passes (the assistant asked a question). */
      orNone?: boolean;
      /** Calling the other required tools, then asking instead of searching, also passes. */
      askOk?: boolean;
      searches?: string[][];
    };
    near?: string[];
    headcount: HeadcountSpec;
    date_from: DateSpec;
    date_to: DateSpec;
  };
};

type ToolCall = EvalReport["toolCalls"][number];
type Input = Record<string, unknown>;

const SV = "search_venues";
const FF = "find_fixtures";
const TOOLS = [SV, FF];

// ---------- dates (all in Brisbane, like the route's "Today is ...") ----------

const todayInBrisbane = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Brisbane" });

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function nextMonthDay(today: string, monthDay: string): string {
  const year = Number(today.slice(0, 4));
  const candidate = `${year}-${monthDay}`;
  return candidate >= today ? candidate : `${year + 1}-${monthDay}`;
}

function matchDate(spec: DateSpec, value: unknown, from: unknown, today: string): boolean {
  const v = typeof value === "string" ? value : undefined;
  if (spec === "any") return true;
  if (spec === null) return v === undefined;
  if ("oneOf" in spec) return spec.oneOf.some((s) => matchDate(s, value, from, today));
  if ("sameAsFromOrAbsent" in spec) return v === undefined || v === from;
  if (v === undefined) return false;
  if ("abs" in spec) return v === spec.abs;
  if ("next" in spec) return v === nextMonthDay(today, spec.next);
  if ("inDays" in spec) return v === addDays(today, spec.inDays);
  if ("weekday" in spec) {
    for (let d = spec.minDays; d < spec.minDays + 7; d++) {
      const day = addDays(today, d);
      if (new Date(`${day}T00:00:00Z`).getUTCDay() === spec.weekday) return v === day;
    }
    return false;
  }
  if ("month" in spec) return v.startsWith(nextMonthDay(today, `${spec.month}-01`).slice(0, 8));
  if ("daysAfterFrom" in spec) return typeof from === "string" && v === addDays(from, spec.daysAfterFrom);
  return false;
}

function matchHeadcount(spec: HeadcountSpec, value: unknown): boolean {
  if (spec === "any") return true;
  if (spec === null) return value === undefined || value === null;
  if (typeof spec === "number") return value === spec;
  if ("oneOf" in spec) return spec.oneOf.some((s) => matchHeadcount(s, value));
  return typeof value === "number" && value <= spec.max;
}

// ---------- grading ----------

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const nearMatches = (accepted: string[], value: unknown) =>
  typeof value === "string" && accepted.some((a) => normalise(value).includes(normalise(a)));

type Grade = Partial<Record<"pass" | "tools" | "near" | "headcount" | "date_from" | "date_to" | "query", number>>;
type Confusion = Record<string, { expected: boolean | null; called: boolean }>;

function grade(c: Case, calls: ToolCall[], today: string): { grade: Grade; confusion: Confusion } {
  const { tools, near, headcount, date_from, date_to } = c.expect;
  const names = calls.map((t) => t.name);
  const called = (name: string) => names.includes(name);

  const confusion: Confusion = {};
  for (const t of TOOLS) {
    const either = (tools.orNone || tools.askOk) && t === SV;
    const expected = either ? null : tools.call.includes(t) ? true : tools.forbid?.includes(t) ? false : null;
    confusion[t] = { expected, called: called(t) };
  }

  if (tools.orNone && calls.length === 0) return { grade: { pass: 1, tools: 1 }, confusion };
  if (tools.askOk && !called(SV) && tools.call.filter((t) => t !== SV).every(called) && !(tools.forbid ?? []).some(called)) {
    return { grade: { pass: 1, tools: 1 }, confusion };
  }

  let toolsOk = tools.call.every(called) && !(tools.forbid ?? []).some(called);
  if (tools.order) {
    const [first, second] = tools.order.map((t) => names.indexOf(t));
    if (first === -1 || second === -1 || first > second) toolsOk = false;
  }

  const g: Grade = { tools: toolsOk ? 1 : 0 };

  if (tools.call.includes(SV)) {
    const searches = calls.filter((t) => t.name === SV);
    const succeeded = searches.filter((t) => t.ok);
    let graded: ToolCall[] = [];
    if (tools.searches) {
      // One successful search must match each expected place.
      const matched = tools.searches.map((places) => succeeded.find((t) => nearMatches(places, (t.input as Input)?.near)));
      g.near = matched.every(Boolean) ? 1 : 0;
      graded = matched.filter((t): t is ToolCall => !!t);
    } else {
      const last = succeeded.at(-1) ?? searches.at(-1);
      if (last) graded = [last];
      if (last && near) g.near = nearMatches(near, (last.input as Input)?.near) ? 1 : 0;
    }
    if (graded.length > 0) {
      const every = (check: (input: Input) => boolean) => (graded.every((t) => check((t.input ?? {}) as Input)) ? 1 : 0);
      g.headcount = every((i) => matchHeadcount(headcount, i.headcount));
      g.date_from = every((i) => matchDate(date_from, i.date_from, undefined, today));
      g.date_to = every((i) => matchDate(date_to, i.date_to, i.date_from, today));
      g.query = every((i) => typeof i.query === "string" && i.query.trim() !== "" && i.query.trim().split(/\s+/).length <= 6);
    }
  }

  const checks = Object.values(g);
  g.pass = checks.length > 0 && checks.every((v) => v === 1) ? 1 : 0;
  return { grade: { pass: g.pass, ...g }, confusion };
}

// ---------- running one case ----------

type Run = { report: EvalReport; text: string; events: StreamEvent[]; latencyS: number };
class HarnessError extends Error {
  constructor(
    readonly failureClass: string,
    message: string,
    readonly retryable: boolean,
    readonly report?: EvalReport,
  ) {
    super(message);
  }
}

async function runCase(baseUrl: string, c: Case, timeoutS: number): Promise<Run> {
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/assistant`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/x-ndjson" },
      body: JSON.stringify({ messages: [{ role: "user", content: c.message }], eval: { stopAfterSearch: true } }),
      signal: AbortSignal.timeout(timeoutS * 1000),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new HarnessError(timedOut ? "timeout" : "network", String(err), !timedOut);
  }
  if (!res.ok || !res.body) {
    throw new HarnessError("http", `HTTP ${res.status}: ${await res.text().catch(() => "")}`, res.status >= 500 || res.status === 429);
  }

  const events: StreamEvent[] = [];
  let buffer = "";
  try {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { value: chunk, done } = await reader.read();
      if (done) break;
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line) events.push(JSON.parse(line) as StreamEvent);
    }
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new HarnessError(timedOut ? "timeout" : "stream", String(err), !timedOut);
  }

  const report = events.find((e) => e.type === "eval")?.report;
  if (!report) throw new HarnessError("no_eval_report", "No eval event: is the dev server running with ASSISTANT_EVAL=1?", false);
  const error = events.find((e) => e.type === "error");
  // Refusals and cut-off replies are the model's outcome, graded below; any other error is the harness or the API.
  if (error && error.type === "error" && !/can't help|cut off/.test(error.message)) {
    throw new HarnessError("api_error", error.message, error.retryable !== false, report);
  }
  const text = events.map((e) => (e.type === "text" ? e.delta : "")).join("");
  return { report, text, events, latencyS: (Date.now() - started) / 1000 };
}

// ---------- main ----------

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (process.argv[i + 1] ?? fallback);
}

const FLOW_DIR = path.join(".claude", "hillclimb", "tool-routing");
const STATE = {
  metrics: [
    { id: "pass", label: "Pass", kind: "binary" },
    { id: "tools", label: "Tools", kind: "binary" },
    { id: "near", label: "Place", kind: "binary" },
    { id: "headcount", label: "Headcount", kind: "binary" },
    { id: "date_from", label: "Start date", kind: "binary" },
    { id: "date_to", label: "End date", kind: "binary" },
    { id: "query", label: "Query", kind: "binary" },
  ],
  perf_fields: [
    { id: "cost_usd", label: "Cost", unit: "$" },
    { id: "tool_calls", label: "Tool calls" },
    { id: "latency_s", label: "Latency", unit: "s" },
  ],
};

// First-party prices per million tokens; cache writes 1.25x input, cache reads 0.1x input.
const PRICES: Record<string, { in: number; out: number }> = { "claude-haiku-5-5": { in: 0.1, out: 0.5 } };
function costUsd(model: string | null, u: EvalReport["usage"]): number | null {
  const p = model ? PRICES[model] : undefined;
  if (!p) return null;
  const input = u.input_tokens + u.cache_creation_input_tokens * 1.25 + u.cache_read_input_tokens * 0.1;
  return (input * p.in + u.output_tokens * p.out) / 1e6;
}

function wilson(passes: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const z = 1.96;
  const p = passes / n;
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

function summarise(rows: { grade: Grade; meta: { confusion: Confusion }; cost_usd: number | null; latency_s: number; status: string }[], errors: number) {
  const ok = rows.filter((r) => r.status === "ok");
  const passes = ok.filter((r) => r.grade.pass === 1).length;
  const [lo, hi] = wilson(passes, ok.length);
  console.log(`\nPass: ${passes}/${ok.length} = ${pct(passes / Math.max(ok.length, 1))} (95% CI ${pct(lo)}–${pct(hi)})`);
  const other = rows.length - ok.length;
  if (other || errors) console.log(`Not scored: ${other} refused or cut off, ${errors} harness errors (see errors.jsonl)`);

  for (const t of TOOLS) {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (const r of ok) {
      const { expected, called } = r.meta.confusion[t];
      if (expected === null) continue;
      if (expected && called) tp++;
      else if (!expected && called) fp++;
      else if (expected && !called) fn++;
      else tn++;
    }
    const ratio = (a: number, b: number) => (b ? `${pct(a / b)} (${a}/${b})` : "–");
    console.log(`${t}: precision ${ratio(tp, tp + fp)}, recall ${ratio(tp, tp + fn)}, specificity ${ratio(tn, tn + fp)}`);
  }
  for (const field of ["near", "headcount", "date_from", "date_to", "query"] as const) {
    const graded = ok.filter((r) => r.grade[field] !== undefined);
    const good = graded.filter((r) => r.grade[field] === 1).length;
    if (graded.length) console.log(`${field}: ${good}/${graded.length}`);
  }
  const cost = rows.reduce((sum, r) => sum + (r.cost_usd ?? 0), 0);
  const latency = ok.map((r) => r.latency_s).sort((a, b) => a - b);
  console.log(`Cost: $${cost.toFixed(4)} total, $${(cost / Math.max(rows.length, 1)).toFixed(5)}/case. Median latency ${latency[Math.floor(latency.length / 2)]?.toFixed(1) ?? "–"} s`);
}

/** Pushes an always-right and an always-empty answer through the grader. No API calls. */
function selfTest(cases: Case[], today: string) {
  const resolve = (spec: DateSpec, from?: string): string | undefined => {
    if (spec === null || spec === "any") return undefined;
    if ("oneOf" in spec) return resolve(spec.oneOf.find((s) => s !== null) ?? null, from);
    if ("sameAsFromOrAbsent" in spec) return undefined;
    if ("abs" in spec) return spec.abs;
    if ("next" in spec) return nextMonthDay(today, spec.next);
    if ("inDays" in spec) return addDays(today, spec.inDays);
    if ("weekday" in spec) {
      for (let d = spec.minDays; ; d++) if (new Date(`${addDays(today, d)}T00:00:00Z`).getUTCDay() === spec.weekday) return addDays(today, d);
    }
    if ("month" in spec) return `${nextMonthDay(today, `${spec.month}-01`).slice(0, 8)}15`;
    if ("daysAfterFrom" in spec) return from ? addDays(from, spec.daysAfterFrom) : undefined;
    return undefined;
  };
  const headcountFor = (spec: HeadcountSpec): number | undefined =>
    typeof spec === "number" ? spec : spec && typeof spec === "object" && "oneOf" in spec ? undefined : undefined;

  let oracle = 0, nothing = 0;
  for (const c of cases) {
    const { tools, near } = c.expect;
    const from = resolve(c.expect.date_from);
    const input = (place: string): Input => ({
      query: "venue",
      near: place,
      ...(headcountFor(c.expect.headcount) !== undefined && { headcount: headcountFor(c.expect.headcount) }),
      ...(from && { date_from: from }),
      ...(resolve(c.expect.date_to, from) && { date_to: resolve(c.expect.date_to, from) }),
    });
    const calls: ToolCall[] = [];
    if (tools.call.includes(FF)) calls.push({ name: FF, input: { team: "x" }, ok: true, code: null });
    if (tools.call.includes(SV)) {
      for (const places of tools.searches ?? [near ?? ["Brisbane"]]) calls.push({ name: SV, input: input(places[0]), ok: true, code: null });
    }
    const right = grade(c, calls, today).grade.pass;
    const empty = grade(c, [], today).grade.pass;
    oracle += right ?? 0;
    nothing += empty ?? 0;
    if (right !== 1) console.log(`oracle failed on ${c.id}`, JSON.stringify(calls));
  }
  const expectedEmptyPasses = cases.filter((c) => c.expect.tools.call.length === 0 || c.expect.tools.orNone).length;
  console.log(`Oracle (always right): ${oracle}/${cases.length} pass. Should be all.`);
  console.log(`Null (no tool calls): ${nothing}/${cases.length} pass. Should be ${expectedEmptyPasses}: only the cases where calling nothing is correct.`);
  if (oracle !== cases.length || nothing !== expectedEmptyPasses) process.exitCode = 1;
}

async function main() {
  const all = JSON.parse(readFileSync("evals/tool-routing/cases.json", "utf8")) as Case[];
  const only = arg("only", "");
  const cases = only ? all.filter((c) => only.split(",").includes(c.id)) : all;
  const today = todayInBrisbane();

  if (process.argv.includes("--self-test")) return selfTest(cases, today);

  const baseUrl = arg("base-url", "http://localhost:3000");
  const variant = arg("variant", "baseline");
  if (!/^(baseline|v\d+)$/.test(variant)) throw new Error("--variant must be baseline or v1, v2, ...");
  const reps = Number(arg("reps", "1"));
  const model = arg("model", "claude-haiku-5-5");
  const concurrency = Number(arg("concurrency", "4"));
  const timeoutS = Number(arg("timeout-s", "120"));

  const dir = path.join(FLOW_DIR, variant);
  mkdirSync(path.join(dir, "traces"), { recursive: true });
  const statePath = path.join(FLOW_DIR, "_state.json");
  if (!existsSync(statePath)) writeFileSync(statePath, JSON.stringify(STATE, null, 2) + "\n");
  const resultsPath = path.join(dir, "results.jsonl");
  const errorsPath = path.join(dir, "errors.jsonl");

  // Resume: skip (case, rep) pairs that already have a row.
  const done = new Set<string>();
  const rows: Parameters<typeof summarise>[0] = [];
  if (existsSync(resultsPath)) {
    for (const line of readFileSync(resultsPath, "utf8").split("\n").filter(Boolean)) {
      const row = JSON.parse(line);
      done.add(`${row.prompt_id}#${row.rep}`);
      if (cases.some((c) => c.id === row.prompt_id)) rows.push(row);
    }
  }
  const queue = cases.flatMap((c) => Array.from({ length: reps }, (_, rep) => ({ c, rep }))).filter(({ c, rep }) => !done.has(`${c.id}#${rep}`));
  console.log(`${queue.length} runs to do (${done.size} already in ${resultsPath}). Today in Brisbane: ${today}.`);

  let errors = 0;
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { c, rep } = job;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          const run = await runCase(baseUrl, c, timeoutS);
          if (run.report.model !== model) {
            throw new HarnessError("served_model_mismatch", `Asked for ${model}, served ${run.report.model}`, false, run.report);
          }
          const refused = run.events.some((e) => e.type === "error" && /can't help/.test(e.message));
          const truncated = run.events.some((e) => e.type === "error" && /cut off/.test(e.message));
          const { grade: g, confusion } = grade(c, run.report.toolCalls, today);
          const row = {
            prompt_id: c.id,
            rep,
            prompt: c.message,
            tags: c.tags,
            model: run.report.model,
            usage: run.report.usage,
            stop_reason: run.report.stopReason,
            status: refused ? "refused" : truncated ? "truncated" : "ok",
            grade: g,
            cost_usd: costUsd(run.report.model, run.report.usage),
            latency_s: run.latencyS,
            tool_calls: run.report.toolCalls.length,
            attempts: attempt,
            meta: { today, iterations: run.report.iterations, toolCalls: run.report.toolCalls, confusion, note: c.note ?? null },
          };
          const trace = [
            { role: "system", content: "Production system prompt and tools (src/app/api/assistant/route.ts), eval mode." },
            { role: "user", content: c.message },
            ...run.report.toolCalls.flatMap((t) => [
              { role: "tool_call", name: t.name, content: JSON.stringify(t.input, null, 2) },
              { role: "tool_result", content: t.ok ? "ok (saved eval data)" : `error: ${t.code}` },
            ]),
            ...(run.text ? [{ role: "assistant", content: run.text }] : []),
          ];
          writeFileSync(path.join(dir, "traces", `${c.id}_rep${rep}.json`), JSON.stringify(trace, null, 2) + "\n");
          appendFileSync(resultsPath, JSON.stringify(row) + "\n");
          rows.push(row);
          const failed = Object.entries(g).filter(([k, v]) => k !== "pass" && v === 0).map(([k]) => k);
          console.log(`${g.pass ? "PASS" : "FAIL"} ${c.id}${failed.length ? `  (${failed.join(", ")})` : ""}`);
          break;
        } catch (err) {
          const e = err instanceof HarnessError ? err : new HarnessError("runner", String(err), false);
          appendFileSync(
            errorsPath,
            JSON.stringify({ prompt_id: c.id, rep, attempt, class: e.failureClass, message: e.message, model: e.report?.model ?? null, usage: e.report?.usage ?? null }) + "\n",
          );
          if (!e.retryable || attempt === 4) {
            errors++;
            console.log(`ERROR ${c.id}: ${e.failureClass}: ${e.message}`);
            break;
          }
          // Jittered backoff: 2s, 4s, 8s, plus up to 1s.
          await new Promise((r) => setTimeout(r, 2 ** attempt * 1000 + Math.random() * 1000));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, worker));
  summarise(rows, errors);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
