import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";

// Only the named agent choices enter the config schema. The ACL is read by
// the worker at runtime; neither credentials nor policy enter the UI bundle.
const policy = process.env.VOICE_ACCESS_FILE ?? new URL("../deploy/access.example.json", import.meta.url);
const { agents } = JSON.parse(await readFile(policy, "utf8"));
const roster = Object.fromEntries(Object.entries(agents).map(([id, { name, voice }]) => [id, { name, voice }]));
await writeFile("dist/roster.json", JSON.stringify(roster));
// On hot upgrade Paperclip reloads the manifest entry, not its ESM dependencies.
// Bundle the settings schema into that entry so the form updates with the worker.
await build({ entryPoints: ["src/manifest.ts"], outfile: "dist/manifest.js", bundle: true,
  format: "esm", target: "node24", platform: "node" });
await build({ entryPoints: ["ui/index.tsx"], outfile: "dist/ui/index.js", bundle: true,
  jsx: "automatic", format: "esm", target: "es2022", platform: "browser",
  external: ["react", "react/jsx-runtime", "@paperclipai/plugin-sdk/ui"] });
