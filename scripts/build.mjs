// Builds the game with esbuild. `node scripts/build.mjs --web` also makes a single-file web version in web/.
import { build } from "esbuild";
import fs from "fs";
import path from "path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const r = (p) => path.join(root, p);

await build({ entryPoints: [r("src/game/ui.ts")], bundle: true, outfile: r("build/renderer.js"), format: "iife", target: "es2020", logLevel: "warning" });
await build({ entryPoints: [r("src/main/main.ts"), r("src/main/preload.ts")], bundle: true, outdir: r("build"), platform: "node", format: "cjs", external: ["electron"], logLevel: "warning" });
await build({ entryPoints: [r("src/game/simtest.ts")], bundle: true, outfile: r("build/simtest.js"), platform: "node", format: "cjs", logLevel: "warning" });

if (process.argv.includes("--web")) {
  const files = ["island", "factors", "policies", "scenarios", "events", "headlines", "rules", "cabinet"];
  const data = Object.fromEntries(files.map((f) => [f, JSON.parse(fs.readFileSync(r(`data/${f}.json`), "utf8"))]));
  let html = fs.readFileSync(r("app/index.html"), "utf8");
  const css = fs.readFileSync(r("app/style.css"), "utf8");
  const js = fs.readFileSync(r("build/renderer.js"), "utf8");
  html = html.replace(/<link rel="stylesheet" href="style.css" ?\/?>/, () => `<style>\n${css}\n</style>`);
  html = html.replace(/<script src="..\/build\/renderer.js"><\/script>/, () =>
    `<script>window.ISLAND_DATA = ${JSON.stringify(data)};</script>\n<script>\n${js.replace(/<\/script/g, "<\\/script")}\n</script>`);
  fs.mkdirSync(r("web"), { recursive: true });
  fs.writeFileSync(r("web/index.html"), html);
  console.log("Web build written to web/index.html");
}
console.log("Build OK");
