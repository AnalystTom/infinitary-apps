import { execFile } from "node:child_process";

export type AxiCall = {
  command: string;
  positional?: string[];
  flags?: Record<string, string | string[] | true>;
  timeoutMs?: number;
};

export class AxiFailure extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const REFUSAL_CODES = new Set(["REFUSED", "VALIDATION_ERROR", "NOT_FOUND"]);

function argvOf(call: AxiCall): string[] {
  const flagArgs = Object.entries({ ...call.flags, "--json": true as const }).flatMap(
    ([name, value]) => {
      if (value === true) return [name];
      return (Array.isArray(value) ? value : [value]).flatMap((one) => [name, one]);
    },
  );
  return [call.command, ...flagArgs, "--", ...(call.positional ?? [])];
}

function failureOf(stdout: string, stderr: string): AxiFailure {
  const text = `${stdout}\n${stderr}`;
  const message = /^error:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? (text.trim() || "Infinitary did not answer");
  const code = /^code:\s*(\S+)$/m.exec(text)?.[1] ?? "UNAVAILABLE";
  return new AxiFailure(message, code, REFUSAL_CODES.has(code) ? 422 : 502);
}

export function createAxi(bin: string) {
  return function axi<T>(call: AxiCall): Promise<T> {
    return new Promise((resolve, reject) => {
      execFile(
        bin,
        argvOf(call),
        { timeout: call.timeoutMs ?? 90_000, maxBuffer: 16 * 1024 * 1024, env: process.env },
        (error, stdout, stderr) => {
          if (error?.killed) {
            return reject(new AxiFailure("Infinitary on bigmachine1 took too long to answer. Try again.", "TIMEOUT", 504));
          }
          if (error) return reject(failureOf(stdout, stderr));
          try {
            resolve(JSON.parse(stdout) as T);
          } catch {
            reject(failureOf(stdout, stderr));
          }
        },
      );
    });
  };
}

export type Axi = ReturnType<typeof createAxi>;
