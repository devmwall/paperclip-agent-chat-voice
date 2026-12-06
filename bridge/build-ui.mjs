import { build } from "esbuild";
// On hot upgrade Paperclip reloads the manifest entry, not its ESM dependencies.
// Bundle the settings schema into that entry so the form updates with the worker.
await build({ entryPoints: ["src/manifest.ts"], outfile: "dist/manifest.js", bundle: true,
  format: "esm", target: "node24", platform: "node" });
await build({ entryPoints: ["ui/index.tsx"], outfile: "dist/ui/index.js", bundle: true,
  jsx: "automatic", format: "esm", target: "es2022", platform: "browser",
  external: ["react", "react/jsx-runtime", "@paperclipai/plugin-sdk/ui"] });
