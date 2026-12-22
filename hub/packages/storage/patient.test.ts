import { expect, test } from "vitest";
import { patient } from "./s3";

const slow = () =>
  Object.assign(new Error("Resource requested is unreadable, please reduce your request rate"), {
    name: "SlowDownRead",
    $metadata: { httpStatusCode: 503 },
  });

test("waits out a storage outage, then succeeds", async () => {
  let n = 0;
  const r = await patient(
    async () => {
      if (++n < 4) throw slow();
      return "ok";
    },
    { forMs: 1000, everyMs: 1 },
  );
  expect([r, n]).toEqual(["ok", 4]);
});

test("a dropped connection is retried", async () => {
  let n = 0;
  await patient(
    async () => {
      if (++n === 1) throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    },
    { forMs: 1000, everyMs: 1 },
  );
  expect(n).toBe(2);
});

test("gives up after forMs, saying storage was the problem", async () => {
  await expect(patient(() => Promise.reject(slow()), { forMs: 20, everyMs: 5 })).rejects.toThrow(
    /^the hub's file storage kept failing for .*: SlowDownRead/,
  );
});

test("a missing object, a local disk error or a lost lease is not retried", async () => {
  const missing = Object.assign(new Error("no such key"), {
    name: "NoSuchKey",
    $metadata: { httpStatusCode: 404 },
  });
  const full = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  for (const e of [missing, full]) {
    let n = 0;
    await expect(
      patient(
        () => {
          n++;
          return Promise.reject(e);
        },
        { forMs: 1000, everyMs: 1 },
      ),
    ).rejects.toBe(e);
    expect(n).toBe(1);
  }
  const e = slow();
  await expect(patient(() => Promise.reject(e), { stop: () => true })).rejects.toBe(e);
});
