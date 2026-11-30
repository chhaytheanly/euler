import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The workspace root is captured at import time, so point the process at a
// temporary sandbox before loading the workspace tools.
const sandbox = await mkdtemp(join(tmpdir(), "euler-workspace-"));
const previousCwd = process.cwd();
process.chdir(sandbox);

const { resolveWorkspacePath } = await import("../tools/workspace");

after(async () => {
  process.chdir(previousCwd);
  await rm(sandbox, { recursive: true, force: true });
});

const blocked = [
  "server.pem",
  "server.key",
  "cert.p12",
  "cert.pfx",
  "vault.kdbx",
  "secret.gpg",
  "secret.age",
  "id_rsa.ppk",
  "id_ecdsa_sk",
  "id_ed25519_sk",
  ".kube/config",
  ".docker/config.json",
  ".git-credentials",
  // Pre-existing blocks, kept as a sanity check.
  "id_rsa",
  ".env",
  "credentials.json"
];

for (const path of blocked) {
  test(`resolveWorkspacePath blocks ${path} for read and write`, async () => {
    await assert.rejects(resolveWorkspacePath(path), /blocked/);
    await assert.rejects(
      resolveWorkspacePath(path, { forWrite: true }),
      /blocked/
    );
  });
}

test("resolveWorkspacePath allows .env.example and normal files", async () => {
  await writeFile(join(sandbox, ".env.example"), "KEY=value\n");
  await writeFile(join(sandbox, "notes.txt"), "hello\n");

  const example = await resolveWorkspacePath(".env.example");
  assert.equal(example.relative, ".env.example");

  const notes = await resolveWorkspacePath("notes.txt");
  assert.equal(notes.relative, "notes.txt");
});

test("resolveWorkspacePath allows public certificates", async () => {
  await writeFile(join(sandbox, "cert.crt"), "not a private key\n");
  const cert = await resolveWorkspacePath("cert.crt");
  assert.equal(cert.relative, "cert.crt");
});
