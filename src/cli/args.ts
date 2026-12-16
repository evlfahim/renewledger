/**
 * The renewctl argument parser: pure, deterministic, no I/O.
 *
 * Turns `process.argv`-style arrays into a `CliRequest` the command handlers
 * can execute. Every failure is a `CliError` carrying an exit code, so the
 * entry point stays a thin shell over testable functions.
 */

import type { Cycle } from "../core/index.js";
import { CYCLES } from "../core/index.js";

/** The commands renewctl understands. */
export const COMMANDS = [
  "add",
  "list",
  "due",
  "capture",
  "cancel-draft",
  "export",
  "import",
  "seed",
  "help",
] as const;
export type Command = (typeof COMMANDS)[number];

/** A parsed CLI invocation. */
export interface CliRequest {
  command: Command;
  /** Positional arguments after the command name. */
  positional: string[];
  /** Parsed `--flag value` / `--flag=value` options. */
  flags: Record<string, string>;
  /** `--help` was passed anywhere. */
  help: boolean;
}

/** A CLI failure with an exit code (1 for usage errors, 2 for runtime). */
export class CliError extends Error {
  readonly exitCode: number;
  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

/** Flags that take a value (everything else is a boolean flag). */
const VALUE_FLAGS = new Set([
  "ledger",
  "id",
  "name",
  "price",
  "currency",
  "cycle",
  "renewal",
  "trial-end",
  "cancel-method",
  "cancel-url",
  "cancel-path",
  "status",
  "notes",
  "threshold",
  "email",
  "days",
  "format",
  "out",
  "now",
]);

/**
 * Parse argv (without the node + script entries) into a `CliRequest`.
 * Global flags (`--ledger`, `--now`) may appear anywhere, including before
 * the command name.
 */
export function parseArgs(argv: readonly string[]): CliRequest {
  if (argv.length === 0) {
    return { command: "help", positional: [], flags: {}, help: false };
  }

  const flags: Record<string, string> = {};
  let help = false;

  // First pass: pull global flags out of argv wherever they appear.
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
        continue;
      }
      const name = arg.slice(2);
      if (VALUE_FLAGS.has(name)) {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith("--")) {
          throw new CliError(`--${name} requires a value`);
        }
        flags[name] = value;
        i += 1;
        continue;
      }
      flags[name] = "true";
      continue;
    }
    rest.push(arg);
  }

  const [command, ...positional] = rest;
  if (command === undefined) {
    return { command: "help", positional: [], flags, help };
  }
  if (!COMMANDS.includes(command as Command)) {
    throw new CliError(
      `unknown command "${command}"; expected one of ${COMMANDS.join(", ")}`,
    );
  }

  return { command: command as Command, positional, flags, help };
}

/** Read a required flag or throw a usage error. */
export function requireFlag(
  req: { flags: Record<string, string> },
  name: string,
  command: string,
): string {
  const v = req.flags[name];
  if (v === undefined) {
    throw new CliError(`renewctl ${command}: missing required --${name}`);
  }
  return v;
}

/** Read an optional flag with a default. */
export function flag(
  req: { flags: Record<string, string> },
  name: string,
  fallback: string,
): string {
  return req.flags[name] ?? fallback;
}

/** Parse a numeric flag; throws a usage error on bad input. */
export function requireNumber(
  req: { flags: Record<string, string> },
  name: string,
  command: string,
): number {
  const raw = requireFlag(req, name, command);
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new CliError(`renewctl ${command}: --${name} must be a number, got "${raw}"`);
  }
  return n;
}

/** Parse a cycle flag, validating against the schema's cycle list. */
export function requireCycle(
  req: { flags: Record<string, string> },
  name: string,
  command: string,
): Cycle {
  const raw = requireFlag(req, name, command).toLowerCase();
  if (!(CYCLES as readonly string[]).includes(raw)) {
    throw new CliError(
      `renewctl ${command}: --${name} must be one of ${CYCLES.join(", ")}, got "${raw}"`,
    );
  }
  return raw as Cycle;
}