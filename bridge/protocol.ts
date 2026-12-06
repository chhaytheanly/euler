import { createHash } from "node:crypto";
import { JsonSchema, ToolDefinition } from "../src/interfaces/type";

export interface BridgeMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  name?: string;
  tool_calls?: Array<{
    function?: { name?: string; arguments?: string };
  }>;
}

export interface BridgeToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ToolExtraction {
  cleanText: string;
  toolCalls: BridgeToolCall[];
  pending: string;
}

const FENCE_START = "```euler-tool";
const FENCE_END = "```";

/**
 * Tool fences are re-parsed from the whole answer on every streamed delta.
 * The id must therefore be stable for the same block, or the host receives
 * one duplicate tool call per delta (and runs the tool repeatedly).
 */
function stableCallId(
  name: string,
  args: string,
  ordinal: number
): string {
  const digest = createHash("sha256")
    .update(`${name}\u0000${args}\u0000${ordinal}`)
    .digest("hex")
    .slice(0, 12);

  return `call_${digest}`;
}

function parseToolCall(
  json: string,
  ordinal: number
): BridgeToolCall | undefined {
  try {
    const parsed = JSON.parse(json) as {
      name?: unknown;
      tool?: unknown;
      tool_name?: unknown;
      arguments?: unknown;
      args?: unknown;
      parameters?: unknown;
      function?: {
        name?: unknown;
        arguments?: unknown;
      };
    };

    const rawName =
      parsed.name ??
      parsed.tool ??
      parsed.tool_name ??
      parsed.function?.name;

    if (typeof rawName !== "string" || !rawName.trim()) {
      return undefined;
    }

    const name = rawName.trim();
    const rawArgs =
      parsed.arguments ??
      parsed.args ??
      parsed.parameters ??
      parsed.function?.arguments;
    const args =
      typeof rawArgs === "string"
        ? rawArgs
        : JSON.stringify(rawArgs ?? {});

    return {
      id: stableCallId(name, args || "{}", ordinal),
      name,
      arguments: args || "{}"
    };
  } catch {
    return undefined;
  }
}

function partialFence(text: string): string {
  for (let length = Math.min(text.length, FENCE_START.length); length >= 4; length -= 1) {
    if (FENCE_START.startsWith(text.slice(text.length - length))) {
      return text.slice(text.length - length);
    }
  }

  return "";
}

/** Extract tool requests from a fenced block in the model's output. */
export function extractToolCalls(raw: string): ToolExtraction {
  const toolCalls: BridgeToolCall[] = [];
  let clean = "";
  let cursor = 0;

  while (cursor < raw.length) {
    const start = raw.indexOf(FENCE_START, cursor);

    if (start < 0) {
      const tail = raw.slice(cursor);
      const held = partialFence(tail);
      clean += held ? tail.slice(0, tail.length - held.length) : tail;
      return { cleanText: clean, toolCalls, pending: held };
    }

    clean += raw.slice(cursor, start);

    const bodyStart = start + FENCE_START.length;
    const end = raw.indexOf(FENCE_END, bodyStart);

    if (end < 0) {
      const tail = raw.slice(start);
      return { cleanText: clean, toolCalls, pending: tail };
    }

    const call = parseToolCall(raw.slice(bodyStart, end).trim(), toolCalls.length);

    if (call) {
      toolCalls.push(call);
    }

    cursor = end + FENCE_END.length;
  }

  return { cleanText: clean, toolCalls, pending: "" };
}

/** Human-readable type label for a JSON schema value. */
function schemaType(schema: JsonSchema): string {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  }

  const raw: unknown = schema.type;
  const types = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === "string")
    : typeof raw === "string"
      ? [raw]
      : [];

  if (types.length === 0) {
    return schema.properties || schema.items ? "object" : "any";
  }

  const items = schema.items;

  return types
    .map((type) =>
      type === "array" && items ? `${schemaType(items)}[]` : type
    )
    .join(" | ");
}

const CONSTRAINT_LABELS: Array<[string, string]> = [
  ["minimum", "min"],
  ["maximum", "max"],
  ["exclusiveMinimum", ">"],
  ["exclusiveMaximum", "<"],
  ["minLength", "min length"],
  ["maxLength", "max length"],
  ["minItems", "min items"],
  ["maxItems", "max items"]
];

/** Render numeric bounds and defaults that constrain a parameter. */
function schemaConstraints(schema: JsonSchema): string {
  const parts: string[] = [];

  for (const [key, label] of CONSTRAINT_LABELS) {
    const value: unknown = schema[key];

    if (typeof value === "number" || typeof value === "string") {
      parts.push(`${label} ${value}`);
    }
  }

  if (schema.default !== undefined) {
    parts.push(`default ${JSON.stringify(schema.default)}`);
  }

  return parts.join(", ");
}

/** One parameter bullet, including type, requirement and constraints. */
function formatParameter(
  name: string,
  schema: JsonSchema,
  required: boolean
): string {
  const label = `- ${name} (${schemaType(schema)}, ${
    required ? "required" : "optional"
  })`;
  const description =
    typeof schema.description === "string"
      ? schema.description.replace(/\s+/g, " ").trim()
      : "";
  const constraints = schemaConstraints(schema);
  const details = [description, constraints ? `[${constraints}]` : ""]
    .filter(Boolean)
    .join(" ");

  return details ? `${label}: ${details}` : label;
}

/** Build a minimal, schema-shaped example for one tool call. */
function exampleValue(schema: JsonSchema): unknown {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum[0];
  }

  const raw: unknown = schema.type;
  const type = Array.isArray(raw) ? raw[0] : raw;

  switch (type) {
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return false;
    case "array":
      return [];
    case "object": {
      const properties = schema.properties ?? {};
      const required = new Set(schema.required ?? []);
      const value: Record<string, unknown> = {};

      for (const [name, child] of Object.entries(properties)) {
        if (required.has(name)) {
          value[name] = exampleValue(child);
        }
      }

      return value;
    }
    default:
      return "value";
  }
}

/** Instructions that teach a web chatbot to emit euler-tool blocks. */
export function buildToolInstructions(tools: ToolDefinition[]): string {
  if (tools.length === 0) {
    return "";
  }

  const sections = tools.map((tool) => {
    const schema = tool.inputSchema;
    const properties = schema.properties ?? {};
    const required = new Set(schema.required ?? []);
    const parameters = Object.entries(properties).map(([name, property]) =>
      formatParameter(name, property, required.has(name))
    );
    const example = JSON.stringify({
      name: tool.name,
      arguments: exampleValue(schema)
    });

    return [
      `### ${tool.name}`,
      tool.description.replace(/\s+/g, " ").trim(),
      "",
      "Parameters (JSON object):",
      ...(parameters.length > 0 ? parameters : ["- none"]),
      "",
      `Example: ${example}`
    ].join("\n");
  });

  return [
    "TOOL CALLING:",
    "You can ask the host to run tools. When you need one, output ONLY a fenced block like this:",
    "```euler-tool",
    '{"name":"tool_name","arguments":{"key":"value"}}',
    "```",
    "Rules:",
    "- Copy tool names and argument keys exactly as listed below.",
    '- "arguments" must be a JSON object containing every required parameter; omit optional ones you do not need.',
    "- Emit one block per tool call. You may include several blocks in one response.",
    "- The fence language must be exactly `euler-tool`, not `json` or any other language.",
    "- Put the block in your final answer, outside any thinking/reasoning section.",
    "- Never write tool results yourself; the host runs the tool and sends the result in the next turn.",
    "- If no tool is needed, answer normally without a tool block.",
    "",
    `Available tools (${tools.length}):`,
    "",
    sections.join("\n\n")
  ].join("\n");
}

export interface PromptOptions {
  /**
   * Upper bound for the whole prompt. Web chats reject or stall on oversized
   * inputs, so the bridge compacts the transcript before sending it.
   */
  maxChars?: number;
  /** Per-message budget applied before the transcript is compacted. */
  maxMessageChars?: number;
}

const DEFAULT_MAX_PROMPT_CHARS = 60_000;
const DEFAULT_MAX_MESSAGE_CHARS = 12_000;

function clipText(text: string, maxChars: number): string {
  if (maxChars <= 0 || text.length <= maxChars) {
    return text;
  }

  const head = Math.max(1, Math.floor(maxChars * 0.6));
  const tail = Math.max(0, maxChars - head);
  const omitted = Math.max(0, text.length - head - tail);

  return [
    text.slice(0, head),
    `\n\n… [${omitted} characters omitted by the bridge to fit the Qwen input limit; ` +
      "use read_file with offset/limit or narrow the request to see more] …\n\n",
    tail > 0 ? text.slice(text.length - tail) : ""
  ].join("");
}

function formatMessage(
  message: BridgeMessage,
  maxChars: number
): string {
  if (message.role === "system") {
    return `Instructions: ${clipText(message.content ?? "", maxChars)}`;
  }

  if (message.role === "tool") {
    return `Tool result (${message.name ?? "tool"}): ${clipText(
      message.content ?? "",
      maxChars
    )}`;
  }

  const calls = (message.tool_calls ?? []).map((call) => {
    const name = call.function?.name ?? "tool";
    const args = call.function?.arguments ?? "{}";
    return `${name}(${args})`;
  });

  const text = clipText(message.content ?? "", maxChars);
  const body = [text, ...calls].filter(Boolean).join("\n");

  return `${message.role === "user" ? "User" : "Assistant"}: ${
    body || "(empty)"
  }`;
}

/** Flatten an OpenAI-style conversation into one prompt for a web chatbot. */
export function buildPrompt(
  messages: BridgeMessage[],
  toolInstructions: string,
  options: PromptOptions = {}
): string {
  const maxChars = Math.max(2_000, options.maxChars ?? DEFAULT_MAX_PROMPT_CHARS);
  const maxMessageChars = Math.max(
    500,
    options.maxMessageChars ?? DEFAULT_MAX_MESSAGE_CHARS
  );
  const header = toolInstructions
    ? [toolInstructions, "CONVERSATION:"]
    : ["CONVERSATION:"];
  let note = "";
  let blocks = messages.map((message) =>
    formatMessage(message, maxMessageChars)
  );

  const compose = (): string =>
    [...header, ...(note ? [note] : []), ...blocks].join("\n\n");

  let prompt = compose();

  if (prompt.length <= maxChars) {
    return prompt;
  }

  // Keep the system instructions and the most recent turns; drop the oldest
  // tool results first, since they can be re-read with read_file if needed.
  while (prompt.length > maxChars && blocks.length > 4) {
    const index = blocks.findIndex(
      (block) => !block.startsWith("Instructions: ")
    );

    if (index < 0 || index >= blocks.length - 4) {
      break;
    }

    blocks.splice(index, 1);
    note =
      "[Earlier conversation was compacted to fit the Qwen input limit. " +
      "Re-read files or rerun searches if an omitted result is needed.]";
    prompt = compose();
  }

  // Still too large: shrink every remaining block in steps.
  let cap = maxMessageChars;

  while (prompt.length > maxChars && cap > 500) {
    cap = Math.floor(cap / 2);
    blocks = blocks.map((block) => clipText(block, cap));
    prompt = compose();
  }

  return prompt;
}

export function sse(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export const SSE_DONE = "data: [DONE]\n\n";

export function chatChunk(
  id: string,
  model: string,
  delta: Record<string, unknown>,
  finishReason: string | null = null
): string {
  return sse({
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason
      }
    ]
  });
}

export function toolCallChunk(
  id: string,
  model: string,
  index: number,
  call: BridgeToolCall
): string {
  return chatChunk(id, model, {
    tool_calls: [
      {
        index,
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments }
      }
    ]
  });
}
