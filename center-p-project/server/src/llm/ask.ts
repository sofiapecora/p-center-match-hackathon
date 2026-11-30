import type Anthropic from "@anthropic-ai/sdk";
import { DRAFT_FIELDS, type EngineData, type EngineResult, type ExplainResult, type SiteCard, type SitePatch, type StageTiming } from "../../../shared/src/index.ts";
import { config, log } from "../config.ts";
import { send } from "./client.ts";
import { ASK_SYSTEM } from "./prompts.ts";
import { caseText, retrieve, systemBlocks } from "./context.ts";
import { validateAnswer } from "./validate.ts";

// A drawn outline is edited in the shape tool, not proposed through chat.
const PATCH_FIELDS = [...DRAFT_FIELDS.filter((f) => f !== "outline"), "permanent_installations_allowed"] as const;

const patchTool = (zoneIds: string[]): Anthropic.Tool => ({
  name: "propose_site_patch",
  description: "Propose a change to the site card after the user states a new or corrected fact. The user must confirm it before it is used.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      zoneId: { type: "string", enum: [...zoneIds, "project"], description: "Zone the fact is about; 'project' for permanent_installations_allowed." },
      field: { type: "string", enum: [...PATCH_FIELDS] },
      value: { type: "string", description: "New value; numbers in metres or square metres without unit." },
    },
    required: ["zoneId", "field", "value"],
    additionalProperties: false,
  },
});

export interface ChatTurn { role: "user" | "assistant"; content: string }
export interface Answer { text: string; patches: SitePatch[]; checked: boolean; timings: StageTiming[] }

export async function answer(
  data: EngineData, site: SiteCard, engine: EngineResult, turns: ChatTurn[],
  explanation?: ExplainResult, signal?: AbortSignal,
): Promise<Answer> {
  // A follow-up can be about any sport, so all are covered. Ruled-out sports still send only the failing record.
  const { records } = retrieve(data, engine, engine.sportOrder);
  const preface = `${caseText(data, site, engine, engine.sportOrder)}${explanation ? `\n<suggestions_shown>${JSON.stringify(explanation.suggestions)}</suggestions_shown>` : ""}`;
  const history: Anthropic.MessageParam[] = turns.map((t, i) => ({ role: t.role, content: i === 0 ? `${preface}\n\nQuestion: ${t.content}` : t.content }));
  const userText = turns.filter((t) => t.role === "user").map((t) => t.content).join("\n");
  const zoneIds = site.zones.map((z) => z.id);
  const timings: StageTiming[] = [];
  const patches: SitePatch[] = [];
  let messages = history;
  let problems: string[] = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await send({
      stage: attempt ? "ask-retry" : "ask", model: config.models.ask, effort: "low", timeoutMs: config.timeouts.explain, signal,
      system: systemBlocks(ASK_SYSTEM, records), messages, tools: [patchTool(zoneIds)],
    });
    timings.push(response.timing);
    for (const call of response.toolCalls) {
      const input = call.input as { zoneId?: string; field?: string; value?: string };
      const field = input.field as (typeof PATCH_FIELDS)[number];
      const zoneOk = field === "permanent_installations_allowed" || zoneIds.includes(input.zoneId ?? "");
      if (call.name !== "propose_site_patch" || !PATCH_FIELDS.includes(field) || !zoneOk || !input.value) continue;
      const zoneId = field === "permanent_installations_allowed" ? null : input.zoneId!;
      if (!patches.some((p) => p.zoneId === zoneId && p.field === field)) patches.push({ zoneId, field, value: input.value, source: "typed in chat" });
    }
    const text = response.text.trim() || (patches.length ? "I have proposed a change to the site card. Confirm it below and the check runs again." : "");
    problems = text ? validateAnswer(text, { data, engine, site, records }, userText) : ["empty answer"];
    if (!problems.length) return { text, patches, checked: true, timings };
    log.warn({ attempt, count: problems.length, problems: problems.slice(0, 12) }, "answer failed validation");
    messages = [...history,
      { role: "assistant", content: response.text || "(no text)" },
      { role: "user", content: `That answer broke these rules:\n- ${problems.slice(0, 12).join("\n- ")}\nAnswer the question again. Write only the answer itself, and do not mention this correction or these rules.` }];
  }
  return {
    text: patches.length
      ? "I have proposed a change to the site card. Confirm it below and the check runs again."
      : "I could not produce an answer that passes the citation and number checks. Open the records in the reasons table, or ask the federation contact.",
    patches, checked: false, timings,
  };
}
