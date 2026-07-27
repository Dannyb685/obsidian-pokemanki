/*
 * Generates src/data/evolutions.ts and src/data/sprites.ts.
 *
 * Source of truth is the original Pokemanki data:
 *   - scripts/pokemon_evolutions/*.csv  (species, rarity tier, evolution levels)
 *   - assets/pokemon_images/*.png|jpg   (sprites)
 *
 * Re-run with `npm run gen-data` after editing either.
 */
import { readFileSync, readdirSync, writeFileSync } from "fs";
import { dirname, join, extname, basename } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const csvDir = join(here, "pokemon_evolutions");
const spriteDir = join(repo, "assets", "pokemon_images");
const outDir = join(repo, "src", "data");

/** Minimal CSV parser: handles quoted fields and CRLF. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else if (c !== "\r") {
      field += c;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ""));
}

/** "NA" / "" / non-numeric become null, matching the original Python `isnumeric` checks. */
function optLevel(raw) {
  const s = (raw ?? "").trim();
  return /^\d+$/.test(s) ? Number(s) : null;
}
function optName(raw) {
  const s = (raw ?? "").trim();
  return s === "" || s === "NA" ? null : s;
}

const generations = {};
const csvFiles = readdirSync(csvDir)
  .filter((f) => f.endsWith(".csv"))
  .sort();

for (const file of csvFiles) {
  const rows = parseCsv(readFileSync(join(csvDir, file), "utf8"));
  const header = rows[0].map((h) => h.trim());
  const idx = (name) => header.indexOf(name);
  const cols = {
    pokemon: idx("pokemon"),
    tier: idx("tier"),
    ev1Level: idx("first_evolution_level"),
    ev1: idx("first_evolution"),
    ev2Level: idx("second_evolution_level"),
    ev2: idx("second_evolution"),
  };
  for (const [k, v] of Object.entries(cols)) {
    if (v === -1) throw new Error(`${file}: missing column for ${k}`);
  }

  const entries = rows.slice(1).map((r) => ({
    pokemon: r[cols.pokemon].trim(),
    tier: r[cols.tier].trim(),
    ev1Level: optLevel(r[cols.ev1Level]),
    ev1: optName(r[cols.ev1]),
    ev2Level: optLevel(r[cols.ev2Level]),
    ev2: optName(r[cols.ev2]),
  }));

  // pokemon_gen1_plus2_plus4.csv -> gen1_plus2_plus4
  const key = basename(file, ".csv").replace(/^pokemon_/, "");
  generations[key] = entries;
}

// ---------------------------------------------------------------- sprites

const spriteFiles = readdirSync(spriteDir).filter((f) =>
  [".png", ".jpg", ".jpeg", ".gif"].includes(extname(f).toLowerCase()),
);
// basename (no extension) -> filename, e.g. "Pikachu_Ash5" -> "Pikachu_Ash5.jpg"
const spriteMap = {};
for (const f of spriteFiles) spriteMap[basename(f, extname(f))] = f;

// ---------------------------------------------------------------- validate

const allSpecies = new Set();
for (const entries of Object.values(generations)) {
  for (const e of entries) {
    allSpecies.add(e.pokemon);
    if (e.ev1) allSpecies.add(e.ev1);
    if (e.ev2) allSpecies.add(e.ev2);
  }
}
allSpecies.add("Egg");

// Resolution order mirrors src/sprites.ts: exact, then "<name>1" (Eevee/Tyrogue
// style numbered variants), then the de-numbered base name.
function resolvable(name) {
  if (spriteMap[name]) return true;
  if (spriteMap[`${name}1`]) return true;
  const stripped = name.replace(/\d+$/, "");
  return Boolean(spriteMap[stripped]);
}
const missing = [...allSpecies].filter((n) => !resolvable(n)).sort();

const tiers = new Set();
for (const entries of Object.values(generations)) {
  for (const e of entries) tiers.add(e.tier);
}

// ---------------------------------------------------------------- emit

const header = `// GENERATED FILE - do not edit by hand.
// Run \`npm run gen-data\` to regenerate from scripts/pokemon_evolutions/*.csv
// and assets/pokemon_images/.
`;

writeFileSync(
  join(outDir, "evolutions.ts"),
  `${header}
import type { SpeciesRow } from "../types";

export type GenerationKey =
${Object.keys(generations)
  .map((k) => `  | "${k}"`)
  .join("\n")};

export const GENERATIONS: Record<GenerationKey, SpeciesRow[]> = ${JSON.stringify(
    generations,
    null,
    2,
  )};
`,
);

writeFileSync(
  join(outDir, "sprites.ts"),
  `${header}
/** Sprite base name -> file name inside assets/pokemon_images/. */
export const SPRITE_FILES: Record<string, string> = ${JSON.stringify(spriteMap, null, 2)};
`,
);

console.log(`generations : ${Object.keys(generations).length} files`);
console.log(
  `species     : ${allSpecies.size} distinct names (incl. evolutions + Egg)`,
);
console.log(`tiers seen  : ${[...tiers].sort().join(", ")}`);
console.log(`sprites     : ${spriteFiles.length} files`);
if (missing.length) {
  console.error(`\nMISSING SPRITES (${missing.length}):`);
  for (const m of missing) console.error(`  - ${m}`);
  process.exitCode = 1;
} else {
  console.log(`\nAll species resolve to a sprite.`);
}
