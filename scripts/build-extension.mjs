import { copyFile, cp, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { ensureRampartModel } from "./vendor-rampart-model.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionRoot = path.join(root, "extension");
const srcDir = path.join(extensionRoot, "src");
const distDir = path.join(extensionRoot, "dist");
const transformersDist = path.join(root, "node_modules", "@huggingface", "transformers", "dist");
const modelDir = path.join(extensionRoot, "model");
const iconsDir = path.join(extensionRoot, "icons");
const transformersWebPattern = /@huggingface[\\/]transformers[\\/]dist[\\/]transformers\.web\.js$/;

const localTransformersWasmPlugin = {
  name: "local-transformers-wasm",
  setup(build) {
    build.onLoad({ filter: transformersWebPattern }, async (args) => {
      const contents = await readFile(args.path, "utf8");
      return {
        contents: contents.replace(
          "ONNX_ENV.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${_env_js__WEBPACK_IMPORTED_MODULE_0__.env.version}/dist/`;",
          "ONNX_ENV.wasm.wasmPaths = ONNX_ENV.wasm.wasmPaths;",
        ),
        loader: "js",
      };
    });
  },
};

await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });
await ensureRampartModel({ root });

await Promise.all([
  copyFile(path.join(extensionRoot, "manifest.json"), path.join(distDir, "manifest.json")),
  copyFile(path.join(srcDir, "popup.html"), path.join(distDir, "popup.html")),
  copyFile(path.join(srcDir, "popup.css"), path.join(distDir, "popup.css")),
  copyFile(path.join(srcDir, "offscreen.html"), path.join(distDir, "offscreen.html")),
  cp(iconsDir, path.join(distDir, "icons"), { recursive: true }),
]);

await esbuild.build({
  entryPoints: {
    background: path.join(srcDir, "background.js"),
    offscreen: path.join(srcDir, "offscreen.js"),
    popup: path.join(srcDir, "popup.js"),
  },
  bundle: true,
  format: "esm",
  target: ["chrome116"],
  outdir: distDir,
  entryNames: "[name]",
  legalComments: "none",
  logLevel: "info",
  plugins: [localTransformersWasmPlugin],
});

await esbuild.build({
  entryPoints: [path.join(srcDir, "content.js")],
  bundle: true,
  format: "iife",
  target: ["chrome116"],
  outfile: path.join(distDir, "content.js"),
  legalComments: "none",
  logLevel: "info",
});

await mkdir(path.join(distDir, "vendor", "transformers"), { recursive: true });
await Promise.all([
  copyFile(
    path.join(transformersDist, "ort-wasm-simd-threaded.jsep.mjs"),
    path.join(distDir, "vendor", "transformers", "ort-wasm-simd-threaded.jsep.mjs"),
  ),
  copyFile(
    path.join(transformersDist, "ort-wasm-simd-threaded.jsep.wasm"),
    path.join(distDir, "vendor", "transformers", "ort-wasm-simd-threaded.jsep.wasm"),
  ),
]);

await cp(path.join(extensionRoot, "README.md"), path.join(distDir, "README.md"));
await cp(modelDir, path.join(distDir, "models"), { recursive: true });

console.log(`Built Chrome extension at ${path.relative(root, distDir)}`);
