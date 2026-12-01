import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { StageTiming } from "../../../shared/src/index.ts";
import { config, log } from "../config.ts";

export interface LlmRequest {
  stage: string;
  model: string;
  system: Anthropic.TextBlockParam[];
  messages: Anthropic.MessageParam[];
  jsonSchema?: Record<string, unknown>;
  tools?: Anthropic.Tool[];
  effort: "low" | "medium" | "high";
  timeoutMs: number;
  maxTokens?: number;
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}
export interface LlmResponse { text: string; toolCalls: { name: string; input: unknown }[]; timing: StageTiming }
export type Transport = (request: LlmRequest) => Promise<LlmResponse>;

export class LlmError extends Error {}

let sdk: Anthropic | null = null;
let fallbackRejected = false;

const anthropicTransport: Transport = async (request) => {
  if (!config.hasKey()) throw new LlmError("No API credential is set on the server. Add it to .env, or use demo data.");
  sdk ??= new Anthropic(); // reads ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / ANTHROPIC_BASE_URL
  const started = Date.now();
  // Current models reject forced tool_choice and custom temperature, so JSON comes from structured outputs.
  const params: Anthropic.MessageStreamParams = {
    model: request.model,
    max_tokens: request.maxTokens ?? 16000,
    system: request.system,
    messages: request.messages,
    ...(request.tools ? { tools: request.tools, tool_choice: { type: "auto" as const } } : {}),
    output_config: {
      ...(/haiku-4/.test(request.model) ? {} : { effort: request.effort }),
      ...(request.jsonSchema ? { format: { type: "json_schema" as const, schema: request.jsonSchema } } : {}),
    },
  };
  try {
    const options = { timeout: request.timeoutMs, maxRetries: 1, signal: AbortSignal.any([AbortSignal.timeout(request.timeoutMs), ...(request.signal ? [request.signal] : [])]) };
    const run = async (withFallbacks: boolean) => {
      const stream = (withFallbacks
        ? sdk!.beta.messages.stream({ ...(params as any), betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } as any, options)
        : sdk!.messages.stream(params, options)) as ReturnType<Anthropic["messages"]["stream"]>;
      if (request.onText) stream.on("text", (delta: string) => request.onText!(delta));
      return stream.finalMessage();
    };
    let message: Anthropic.Message;
    try {
      message = await run(config.useFallbacks && !fallbackRejected);
    } catch (error) {
      // Some endpoints do not know the beta fallback option: remember that and send the plain request.
      if (!(error instanceof Anthropic.BadRequestError) || !config.useFallbacks || fallbackRejected || !/fallback|beta/i.test(error.message)) throw error;
      fallbackRejected = true;
      message = await run(false);
    }
    const u = message.usage;
    const timing: StageTiming = {
      stage: request.stage, model: request.model, ms: Date.now() - started,
      inputTokens: u.input_tokens, outputTokens: u.output_tokens, cacheReadTokens: u.cache_read_input_tokens ?? 0,
    };
    log.info(timing, "llm call");
    if (message.stop_reason === "refusal") throw new LlmError("The model declined this request.");
    if (message.stop_reason === "max_tokens") throw new LlmError("The model response was cut off at the token limit.");
    return {
      text: message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""),
      toolCalls: message.content.flatMap((b) => (b.type === "tool_use" ? [{ name: b.name, input: b.input }] : [])),
      timing,
    };
  } catch (error) {
    if (error instanceof LlmError) throw error;
    log.warn({ stage: request.stage, model: request.model, ms: Date.now() - started, error: (error as Error).name }, "llm call failed");
    if (error instanceof Anthropic.AuthenticationError) throw new LlmError("The API rejected the server credential.");
    if (error instanceof Anthropic.NotFoundError) throw new LlmError(`Model ${request.model} is not available on this endpoint. Check the MODEL_ values in .env.`);
    if (error instanceof Anthropic.RateLimitError) throw new LlmError("The API rate limit was reached. Wait a moment and retry.");
    if ((error as Error).name === "AbortError" || error instanceof Anthropic.APIUserAbortError || error instanceof Anthropic.APIConnectionTimeoutError)
      throw new LlmError(`The ${request.stage} step ran past ${Math.round(request.timeoutMs / 1000)} s.`);
    if (error instanceof Anthropic.APIConnectionError) throw new LlmError("The API could not be reached. Check the network.");
    if (error instanceof Anthropic.APIError) throw new LlmError(`API error ${error.status}: ${error.message.slice(0, 200)}`);
    throw new LlmError("The model call failed.");
  }
};

let transport: Transport = anthropicTransport;
/** Tests replace the network with a fake model. */
export const setTransport = (fake: Transport | null) => { transport = fake ?? anthropicTransport; };
export const send: Transport = (request) => transport(request);

/** Structured call: schema-constrained JSON, checked with zod, retried once with the error. */
export async function callStructured<T>(request: Omit<LlmRequest, "jsonSchema" | "tools">, schema: z.ZodType<T>): Promise<{ value: T; timings: StageTiming[] }> {
  const jsonSchema = (zodOutputFormat(schema as any) as unknown as { schema: Record<string, unknown> }).schema;
  const timings: StageTiming[] = [];
  let messages = request.messages;
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await send({ ...request, messages, jsonSchema });
    timings.push(response.timing);
    try {
      return { value: schema.parse(JSON.parse(response.text)), timings };
    } catch (error) {
      problem = (error as Error).message.slice(0, 800);
      messages = [...request.messages,
        { role: "assistant", content: response.text || "{}" },
        { role: "user", content: `That output did not match the schema: ${problem}\nReturn the corrected JSON only.` }];
    }
  }
  throw new LlmError(`The model did not return valid structured output (${problem.slice(0, 200)}).`);
}
