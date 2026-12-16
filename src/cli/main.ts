/**
 * The renewctl entry point: the thin shell over the testable handlers.
 *
 * Wires the real `JsonFileLedgerStore`, the system clock, stdout/stderr and
 * `process.argv` into `parseArgs` + `runCli`, then exits with the handler's
 * code. `CliError`s become a stderr message and exit code 1 (usage) or 2
 * (runtime).
 */

import { parseArgs, CliError } from "./args.js";
import { runCli } from "./commands.js";
import { JsonFileLedgerStore } from "../store/index.js";
import { systemClock } from "../core/index.js";

/** The default ledger file when `--ledger` is not passed. */
export const DEFAULT_LEDGER_PATH = "renewledger.json";

/**
 * Run the CLI over an argv (without the node + script entries).
 * Returns the exit code; writes to the provided io sinks.
 */
export async function main(
  argv: readonly string[],
  io: { out(text: string): void; err(text: string): void } = {
    out: (t) => process.stdout.write(`${t}\n`),
    err: (t) => process.stderr.write(`${t}\n`),
  },
): Promise<number> {
  try {
    const req = parseArgs(argv);
    const ledgerPath = req.flags["ledger"] ?? DEFAULT_LEDGER_PATH;
    const clock =
      req.flags["now"] !== undefined
        ? { now: () => Number(req.flags["now"]) }
        : systemClock;
    const store = new JsonFileLedgerStore({ path: ledgerPath });
    return await runCli({ store, clock, io, ledgerPath }, req);
  } catch (err) {
    if (err instanceof CliError) {
      io.err(err.message);
      return err.exitCode;
    }
    io.err((err as Error).message);
    return 2;
  }
}

// Run when executed directly (node dist/cli/main.js ...).
const entry = process.argv[1];
const invokedDirectly =
  entry !== undefined &&
  (entry.endsWith("renewctl.mjs") || entry.endsWith("renewctl.js"));
if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}