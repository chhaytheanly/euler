import assert from "node:assert/strict";
import test from "node:test";

import { ToolDefinition } from "../../src/interfaces/type";
import {
  BridgeMessage,
  buildPrompt,
  buildToolInstructions,
  chatChunk,
  extractToolCalls,
  SSE_DONE,
  toolCallChunk
} from "../../bridge/protocol";

test("extractToolCalls parses a complete tool block", () => {
  const raw =
    'Let me check that.\n```euler-tool\n{"name":"read_file","arguments":{"path":"src/index.tsx"}}\n```\nDone.';
  const result = extractToolCalls(raw);

  assert.equal(result.cleanText, "Let me check that.\n\nDone.");
  assert.equal(result.pending, "");
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].name, "read_file");
  assert.equal(
    result.toolCalls[0].arguments,
    '{"path":"src/index.tsx"}'
  );
  assert.match(result.toolCalls[0].id, /^call_[a-f0-9]{12}$/);
});

test("extractToolCalls holds a partial fence as pending", () => {
  const result = extractToolCalls("Working…\n```euler-to");

  assert.equal(result.cleanText, "Working…\n");
  assert.equal(result.pending, "```euler-to");
  assert.equal(result.toolCalls.length, 0);
});

test("re-parsing a streamed answer keeps tool call ids stable", () => {
  const first =
    'Working…\n```euler-tool\n{"name":"read_file","arguments":{"path":"a.ts"}}\n```';
  const second = `${first}\n\nNow checking the next file.`;

  const a = extractToolCalls(first);
  const b = extractToolCalls(second);

  assert.equal(a.toolCalls.length, 1);
  assert.equal(b.toolCalls.length, 1);
  assert.equal(a.toolCalls[0].id, b.toolCalls[0].id);
  assert.equal(a.toolCalls[0].name, b.toolCalls[0].name);
});

test("identical tool calls in one answer stay distinct", () => {
  const block =
    '```euler-tool\n{"name":"list_files","arguments":{"path":"src"}}\n```';
  const result = extractToolCalls(`${block}\n${block}`);

  assert.equal(result.toolCalls.length, 2);
  assert.notEqual(result.toolCalls[0].id, result.toolCalls[1].id);
});

test("tool blocks accept common argument aliases", () => {
  const result = extractToolCalls(
    '```euler-tool\n{"tool":"read_file","parameters":{"path":"a.ts"}}\n```'
  );

  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].name, "read_file");
  assert.equal(result.toolCalls[0].arguments, '{"path":"a.ts"}');
});

test("normal Markdown code fences are preserved", () => {
  const raw = "```ts\nconst x = 1;\n```";
  const result = extractToolCalls(raw);

  assert.equal(result.cleanText, raw);
  assert.equal(result.pending, "");
});

test("tool instructions list every available tool", () => {
  const tools: ToolDefinition[] = [
    {
      name: "read_file",
      description: "Read a text file",
      inputSchema: {
        type: "object",
        properties: { path: { type: "string" } }
      },
      approval: "always"
    }
  ];

  const instructions = buildToolInstructions(tools);

  assert.match(instructions, /```euler-tool/);
  assert.match(instructions, /### read_file/);
  assert.match(instructions, /- path \(string, optional\)/);
  assert.match(instructions, /Example: \{"name":"read_file","arguments":\{\}\}/);
  assert.equal(buildToolInstructions([]), "");
});

test("tool instructions render the full parameter schema", () => {
  const tools: ToolDefinition[] = [
    {
      name: "run_command",
      description: "Run a shell command\nin the workspace.",
      inputSchema: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "Shell command to run."
          },
          mode: {
            enum: ["safe", "full"],
            default: "safe",
            description: "Sandbox mode."
          },
          retries: {
            type: "integer",
            minimum: 1,
            maximum: 10,
            description: "Number of attempts."
          },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "Optional labels."
          }
        },
        required: ["command"]
      },
      approval: "ask"
    }
  ];

  const instructions = buildToolInstructions(tools);

  assert.match(instructions, /Run a shell command in the workspace\./);
  assert.match(
    instructions,
    /- command \(string, required\): Shell command to run\./
  );
  assert.match(
    instructions,
    /- mode \("safe" \| "full", optional\): Sandbox mode\. \[default "safe"\]/
  );
  assert.match(
    instructions,
    /- retries \(integer, optional\): Number of attempts\. \[min 1, max 10\]/
  );
  assert.match(instructions, /- tags \(string\[\], optional\): Optional labels\./);
  assert.match(
    instructions,
    /Example: \{"name":"run_command","arguments":\{"command":"value"\}\}/
  );
});

test("buildPrompt includes conversation roles and tool results", () => {
  const prompt = buildPrompt(
    [
      { role: "system", content: "You are euler." },
      { role: "user", content: "Read the file" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            function: {
              name: "read_file",
              arguments: '{"path":"a.ts"}'
            }
          }
        ]
      },
      { role: "tool", name: "read_file", content: "file body" }
    ],
    "TOOL CALLING:"
  );

  assert.match(prompt, /TOOL CALLING:/);
  assert.match(prompt, /User: Read the file/);
  assert.match(prompt, /read_file\(\{"path":"a\.ts"\}\)/);
  assert.match(prompt, /Tool result \(read_file\): file body/);
});

test("buildPrompt compacts oversized tool results instead of stalling Qwen", () => {
  const huge = "x".repeat(50_000);
  const prompt = buildPrompt(
    [
      { role: "system", content: "You are euler." },
      { role: "user", content: "Read the file" },
      { role: "tool", name: "read_file", content: huge },
      { role: "user", content: "Now summarize it" }
    ],
    "TOOL CALLING:",
    { maxChars: 12_000, maxMessageChars: 8_000 }
  );

  assert.ok(prompt.length <= 12_000, `prompt was ${prompt.length} chars`);
  assert.match(prompt, /characters omitted by the bridge/);
  assert.match(prompt, /User: Now summarize it/);
});

test("buildPrompt drops the oldest results before the latest turn", () => {
  const tool = (name: string): BridgeMessage => ({
    role: "tool",
    name,
    content: "y".repeat(4_000)
  });
  const prompt = buildPrompt(
    [
      { role: "system", content: "You are euler." },
      { role: "user", content: "first request" },
      tool("old_one"),
      tool("old_two"),
      tool("old_three"),
      tool("old_four"),
      { role: "user", content: "latest request" }
    ],
    "",
    { maxChars: 10_000, maxMessageChars: 4_200 }
  );

  assert.ok(prompt.length <= 10_000, `prompt was ${prompt.length} chars`);
  assert.match(prompt, /User: latest request/);
  assert.doesNotMatch(prompt, /Tool result \(old_one\)/);
  assert.match(prompt, /Earlier conversation was compacted/);
});

test("SSE chunks use the OpenAI-compatible shape", () => {
  const chunk = chatChunk("id-1", "qwen-web", { content: "hi" });

  assert.match(chunk, /^data: /);
  const payload = JSON.parse(chunk.slice(6).trim()) as {
    object: string;
    choices: Array<{ delta: { content?: string }; finish_reason: unknown }>;
  };

  assert.equal(payload.object, "chat.completion.chunk");
  assert.equal(payload.choices[0].delta.content, "hi");
  assert.equal(payload.choices[0].finish_reason, null);

  const toolChunk = toolCallChunk("id-1", "qwen-web", 0, {
    id: "call_1",
    name: "read_file",
    arguments: "{}"
  });
  assert.match(toolChunk, /tool_calls/);
  assert.equal(SSE_DONE, "data: [DONE]\n\n");
});
