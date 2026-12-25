// The published CLI, run for real against a stub in place of the Next runtime.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { tempDir, writeFile } from "./helpers.ts";

const root = tempDir("cli");
const repo = fileURLToPath(new URL("..", import.meta.url));

// An install directory: the real bin and package.json, and a server that only listens.
cpSync(join(repo, "bin"), join(root, "bin"), { recursive: true });
cpSync(join(repo, "package.json"), join(root, "package.json"));
writeFile(join(root, "node_modules/next/package.json"), JSON.stringify({ name: "next", version: "0.0.0" }));
writeFile(
  join(root, "node_modules/next/dist/bin/next"),
  `const port = Number(process.argv[process.argv.indexOf("-p") + 1]);
   require("node:http")
     .createServer((_req, res) => res.end(JSON.stringify({ pid: process.pid })))
     .listen(port, "127.0.0.1", () => console.log("Ready in 1ms"));`,
);
const emptyPath = join(root, "empty");
mkdirSync(emptyPath);

async function freePort(): Promise<number> {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address() as AddressInfo;
  s.close();
  await once(s, "close");
  return port;
}

async function serverPid(port: number): Promise<number | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    return ((await res.json()) as { pid: number }).pid;
  } catch {
    return null;
  }
}

test("a machine with no browser opener still gets a running server", async (t) => {
  const port = await freePort();
  const cli: ChildProcess = spawn(process.execPath, [join(root, "bin/contextclues.js"), "--port", String(port)], {
    env: { ...process.env, PATH: emptyPath },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  cli.stderr!.on("data", (b) => (stderr += String(b)));
  let server: number | null = null;
  t.after(() => {
    cli.kill("SIGKILL");
    try {
      if (server) process.kill(server, "SIGKILL");
    } catch {
      // already gone, as it should be
    }
  });

  await once(cli.stdout!, "data"); // "Ready in 1ms", which triggers the opener
  server = await serverPid(port);
  assert.ok(server, "the server is up");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(cli.exitCode, null, `the CLI must survive the failed opener: ${stderr}`);

  // Stopping the CLI takes the server with it.
  cli.kill("SIGTERM");
  await once(cli, "exit");
  for (let i = 0; i < 50 && (await serverPid(port)) != null; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(await serverPid(port), null, "nothing is left on the port");
});
