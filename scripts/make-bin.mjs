/**
 * Emit `dist/cli/renewctl.mjs`: the bundled CLI with a shebang and the
 * executable bit, so `node dist/cli/renewctl.mjs` (or `./dist/cli/renewctl.mjs`)
 * runs the CLI directly.
 */

import { chmod, readFile, writeFile } from "node:fs/promises";

const SRC = "dist/cli/main.js";
const OUT = "dist/cli/renewctl.mjs";

const body = await readFile(SRC, "utf8");
await writeFile(OUT, `#!/usr/bin/env node\n${body}`, "utf8");
await chmod(OUT, 0o755);
process.stdout.write(`wrote ${OUT}\n`);