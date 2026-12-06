import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The tools capture the workspace and config directories at import time.
const sandbox = await mkdtemp(join(tmpdir(), "euler-bridge-tools-"));
const configDir = await mkdtemp(join(tmpdir(), "euler-bridge-config-"));
const previousCwd = process.cwd();
process.env.EULER_CONFIG_DIR = configDir;
process.chdir(sandbox);

const { executeToolCall, TOOL_SPECS } = await import("../tools/index");
const {
  buildPrompt,
  buildToolInstructions,
  extractToolCalls
} = await import("../../bridge/protocol");

after(async () => {
  process.chdir(previousCwd);
  await rm(sandbox, { recursive: true, force: true });
  await rm(configDir, { recursive: true, force: true });
});

/**
 * The bridge and the tool layer only meet through this contract:
 * tool schemas -> prompt -> fenced block -> OpenAI tool call -> execution.
 * This test exercises the whole path with the real tools.
 */
test("a Qwen tool block is executed by the real tool layer", async () => {
  const instructions = buildToolInstructions(TOOL_SPECS);

  assert.match(instructions, /### create_file/);
  assert.match(instructions, /### read_file/);

  const modelAnswer = [
    "I will create the file.",
    "```euler-tool",
    JSON.stringify({
      name: "create_file",
      arguments: {
        path: "src/generated/hello.txt",
        content: "hello from qwen\n"
      }
    }),
    "```"
  ].join("\n");

  const extracted = extractToolCalls(modelAnswer);

  assert.equal(extracted.toolCalls.length, 1);

  const [call] = extracted.toolCalls;
  assert.ok(call);

  const result = await executeToolCall(call, {
    root: sandbox,
    signal: new AbortController().signal
  });

  assert.equal(result.ok, true);
  assert.match(result.content, /Created src\/generated\/hello\.txt/);
  assert.equal(
    await readFile(join(sandbox, "src/generated/hello.txt"), "utf8"),
    "hello from qwen\n"
  );

  // The next request must carry the tool result back to Qwen.
  const nextPrompt = buildPrompt(
    [
      { role: "system", content: "You are euler." },
      { role: "user", content: "Create a greeting file" },
      {
        role: "assistant",
        content: extracted.cleanText,
        tool_calls: [
          {
            function: {
              name: call.name,
              arguments: call.arguments
            }
          }
        ]
      },
      {
        role: "tool",
        name: call.name,
        content: result.content
      }
    ],
    instructions
  );

  assert.match(nextPrompt, /I will create the file\./);
  assert.match(nextPrompt, /create_file\(\{"path":"src\/generated\/hello\.txt"/);
  assert.match(nextPrompt, /Tool result \(create_file\): Created/);
});
