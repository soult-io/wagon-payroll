/**
 * PAY-306: the fields pino and Fastify add to every log line, set to fixed
 * values. The digits of a response time (299.44035900000017) can contain a
 * synthetic SSN or amount by chance, and a test that searches the log for one
 * then fails without a leak.
 *
 * Only these fields, where the logger itself writes them: at the start of the
 * line, and `responseTime` directly before `msg`. The same names anywhere else
 * (a payload, an error, a message) stay as they are, so a leak there is found.
 */
const HEAD = /^(\{"level":\d+),"time":\d+,"pid":\d+,"hostname":"[^"]*"/;
const RESPONSE_TIME = /,"responseTime":\d[\d.e+-]*(,"msg":"(?:[^"\\]|\\.)*"\}\s*)$/;

export function withoutClock(line: string): string {
  return line
    .replace(HEAD, '$1,"time":0,"pid":0,"hostname":""')
    .replace(RESPONSE_TIME, ',"responseTime":0$1');
}
