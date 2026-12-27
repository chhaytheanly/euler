import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { render } from "ink";
import { createElement } from "react";
import { ApprovalPanel } from "../cli/components/ApprovalPanel";

/** Mount the panel on fake TTY streams, press the keys, return the decisions. */
async function press(...keys: string[]): Promise<boolean[]> {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode() {},
    ref() {},
    unref() {}
  });
  const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 24 });
  stdout.resume();

  const decisions: boolean[] = [];
  const app = render(
    createElement(ApprovalPanel, {
      approval: {
        callId: "call_1",
        name: "run_command",
        summary: "echo hi",
        arguments: "{}",
        preview: ""
      },
      onResolve: (approved: boolean) => decisions.push(approved)
    }),
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      patchConsole: false,
      exitOnCtrlC: false
    }
  );

  try {
    await delay(50);

    for (const key of keys) {
      stdin.write(key);
      // Longer than Ink's wait for the rest of an escape sequence.
      await delay(100);
    }
  } finally {
    app.unmount();
  }

  return decisions;
}

test("Enter does not resolve an approval", async () => {
  // The trailing "n" proves the panel was receiving input all along.
  assert.deepEqual(await press("\r", "n"), [false]);
});

test("y approves; n and esc deny", async () => {
  assert.deepEqual(await press("y"), [true]);
  assert.deepEqual(await press("n"), [false]);
  assert.deepEqual(await press("\u001B"), [false]);
});
