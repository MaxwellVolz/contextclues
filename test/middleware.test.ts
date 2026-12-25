// The Host check that keeps other websites from reading the API through DNS rebinding.

import { test } from "node:test";
import assert from "node:assert/strict";

const { isAllowedHost, middleware } = await import("../middleware.ts");

test("loopback names and IP addresses are served, on any port", () => {
  for (const host of ["localhost", "localhost:4310", "LOCALHOST:4310", "127.0.0.1:4310", "[::1]:4310", "192.168.1.20:4310"]) {
    assert.equal(isAllowedHost(host), true, host);
  }
});

test("any other hostname is refused, however it is dressed up", () => {
  for (const host of [null, "", "evil.example", "evil.example:4310", "localhost.evil.example", "127.0.0.1.evil.example", "127.0.0.1@evil.example", "a b"]) {
    assert.equal(isAllowedHost(host), false, String(host));
  }
});

test("the host given with --host is served", () => {
  assert.equal(isAllowedHost("my-mac.local:4310", "My-Mac.local"), true);
  assert.equal(isAllowedHost("other.local:4310", "my-mac.local"), false);
});

test("the middleware answers 403 to a rebound hostname and passes the rest through", () => {
  const request = (host: string) => new Request("http://127.0.0.1:4310/api/cases", { headers: { host } });
  assert.equal(middleware(request("evil.example"))?.status, 403);
  assert.equal(middleware(request("127.0.0.1:4310")), undefined);
});
