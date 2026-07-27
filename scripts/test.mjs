/*
 * Bundles tests/run.ts with the `obsidian` module aliased to a stub, then runs
 * it in Node. Keeps the game logic testable without an Obsidian instance.
 */
import esbuild from "esbuild";
import { spawnSync } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "pokemanki-test-"));
const outfile = join(outDir, "tests.mjs");

try {
	await esbuild.build({
		entryPoints: [join(repo, "tests", "run.ts")],
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node18",
		outfile,
		logLevel: "warning",
		alias: { obsidian: join(repo, "tests", "stub-obsidian.ts") },
	});

	const result = spawnSync(process.execPath, [outfile], { stdio: "inherit" });
	process.exitCode = result.status ?? 1;
} finally {
	rmSync(outDir, { recursive: true, force: true });
}
