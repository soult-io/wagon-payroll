/** PAY-306: captured log lines without chance digits, and nothing else removed. */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestContext } from "./helpers.js";
import { withoutClock } from "./log-lines.js";

const SSN = "900000017";
const head = '{"level":30,"time":1798373674620,"pid":4711,"hostname":"ci-900000017"';

describe("withoutClock", () => {
  it("a response time, time, pid or host name with the digits: gone", () => {
    const line = `${head},"reqId":"req-1","res":{"statusCode":200},"responseTime":299.44035900000017,"msg":"request completed"}\n`;
    expect(line).toContain(SSN);
    expect(withoutClock(line)).toBe(
      '{"level":30,"time":0,"pid":0,"hostname":"","reqId":"req-1","res":{"statusCode":200},"responseTime":0,"msg":"request completed"}\n',
    );
  });

  it("a response time in exponent form", () => {
    const line = `${head},"responseTime":9.00000017e-7,"msg":"request completed"}\n`;
    expect(withoutClock(line)).toContain('"responseTime":0,"msg"');
  });

  it.each([
    ["in the message", `${head},"msg":"employee ${SSN}"}\n`],
    ["in the message after a response time", `${head},"responseTime":1.5,"msg":"ssn ${SSN}"}\n`],
    ["as a field", `${head},"ssn":"${SSN}","msg":"x"}\n`],
    ["as a nested time", `${head},"body":{"time":${SSN},"pid":1},"msg":"x"}\n`],
    ["as a nested response time", `${head},"body":{"responseTime":${SSN}},"msg":"x"}\n`],
    ["as a response time in a text", `${head},"msg":"{\\"responseTime\\":${SSN},\\"msg\\":1}"}\n`],
    ["in a line that isn't from the logger", `"time":${SSN}, "responseTime":${SSN}`],
  ])("a leak %s stays", (_where, line) => {
    expect(withoutClock(line)).toContain(SSN);
  });
});

describe("createTestApp gives such lines to logStream", () => {
  const lines: string[] = [];
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestApp(
      { logLevel: "trace" },
      { logStream: { write: (m) => void lines.push(m) } },
    );
    await t.app.inject({ method: "GET", url: `/health?leak=${SSN}` });
  });
  afterAll(async () => t.close());

  it("the clock fields are fixed in the logger's real format", () => {
    const done = lines.filter((l) => l.includes('"msg":"request completed"'));
    expect(done).toHaveLength(1);
    expect(JSON.parse(done[0]!)).toMatchObject({
      time: 0,
      pid: 0,
      hostname: "",
      responseTime: 0,
      res: { statusCode: 200 },
    });
    expect(lines.filter((l) => !l.startsWith('{"level":') || !l.includes(',"time":0,'))).toEqual(
      [],
    );
  });

  it("what a request puts into the log is still there", () => {
    expect(lines.filter((l) => l.includes(SSN))).toHaveLength(1);
  });
});
