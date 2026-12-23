import { getConfig } from "../src/config.mjs";
import { DaBusStore } from "../src/store.mjs";
import { ingestFromMagento } from "../src/ingest.mjs";

const config = getConfig();
const store = new DaBusStore(config.dataFile, config);
const mode = process.argv.includes("--delta") ? "delta" : "full";
const maxPagesArg = process.argv.find((arg) => arg.startsWith("--max-pages="));
const maxPages = maxPagesArg ? Math.max(0, Number(maxPagesArg.split("=")[1]) || 0) : 0;

const result = await ingestFromMagento({ config, store, mode, maxPages });
console.log(JSON.stringify(result, null, 2));
