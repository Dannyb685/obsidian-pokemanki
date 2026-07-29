/*
 * Generates src/data/spriteData.ts: every sprite, as a WebP data URI.
 *
 * Obsidian Sync only carries main.js, manifest.json, styles.css and data.json
 * out of a plugin folder - anything else, including assets/pokemon_images/,
 * never reaches your other devices. Baking the sprites into the bundle makes
 * the plugin a single self-contained file, so wherever main.js lands the art
 * lands with it.
 *
 * Requires cwebp (`brew install webp`). Re-run with `npm run gen-sprites`
 * after changing the source art, then `npm run build`.
 */
import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { basename, dirname, extname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const spriteDir = join(repo, "assets", "pokemon_images");
const outFile = join(repo, "src", "data", "spriteData.ts");

/*
 * The source art is 240px. Sprites render at 56px in the companion, around
 * 96px on a collection card and 260px in a cinematic, so 160px stays sharp
 * everywhere but the cinematic, where the image is moving and half the frames
 * are silhouetted anyway. Raising this raises the bundle roughly linearly.
 */
const WIDTH = Number(process.env.SPRITE_WIDTH ?? 160);
const QUALITY = Number(process.env.SPRITE_QUALITY ?? 80);

function requireCwebp() {
	try {
		execFileSync("cwebp", ["-version"], { stdio: "ignore" });
	} catch {
		console.error("gen-sprites: cwebp not found. Install it with `brew install webp`.");
		process.exit(1);
	}
}

function encode(file, work) {
	const out = join(work, "out.webp");
	execFileSync(
		"cwebp",
		["-quiet", "-resize", String(WIDTH), "0", "-q", String(QUALITY), "-alpha_q", "80", "-m", "6", file, "-o", out],
		{ stdio: ["ignore", "ignore", "ignore"] },
	);
	return readFileSync(out).toString("base64");
}

requireCwebp();

const files = readdirSync(spriteDir)
	.filter((f) => [".png", ".jpg", ".jpeg"].includes(extname(f).toLowerCase()))
	.sort();

if (!files.length) {
	console.error(`gen-sprites: no source art in ${spriteDir}`);
	process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), "pokemanki-sprites-"));
const entries = [];
let bytes = 0;

try {
	for (const file of files) {
		const base = basename(file, extname(file));
		const data = encode(join(spriteDir, file), work);
		bytes += data.length;
		entries.push([base, data]);
	}
} finally {
	rmSync(work, { recursive: true, force: true });
}

const body = entries.map(([base, data]) => `\t${JSON.stringify(base)}: "${data}",`).join("\n");

writeFileSync(
	outFile,
	`// GENERATED FILE - do not edit by hand.
// Run \`npm run gen-sprites\` to regenerate from assets/pokemon_images/.
//
// Sprites live in the bundle rather than on disk so that the plugin is a single
// self-contained main.js: Obsidian Sync does not carry a plugin's extra files
// between devices, and an un-synced assets folder leaves every Pokémon blank.
//
// ${entries.length} sprites, ${WIDTH}px WebP at quality ${QUALITY}.

/** Sprite base name -> base64 WebP payload, without the data URI prefix. */
export const SPRITE_DATA: Record<string, string> = {
${body}
};
`,
	"utf8",
);

console.log(
	`gen-sprites: ${entries.length} sprites at ${WIDTH}px -> ${(bytes / 1024 / 1024).toFixed(1)} MB base64`,
);
