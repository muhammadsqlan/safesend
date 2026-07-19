import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const distDir = path.join(root, "extension", "dist");
const outDir = path.join(root, "extension", "packages");
const manifest = JSON.parse(await readFile(path.join(distDir, "manifest.json"), "utf8"));
const slug = manifest.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const version = manifest.version ?? packageJson.version;
const zipPath = path.join(outDir, `${slug}-${version}.zip`);

await mkdir(outDir, { recursive: true });
await rm(zipPath, { force: true });
const entries = await readdir(distDir);

await new Promise((resolve, reject) => {
  const child = spawn("tar.exe", ["-a", "-c", "-f", zipPath, ...entries], {
    cwd: distDir,
    stdio: "inherit",
  });

  child.on("error", reject);
  child.on("exit", (code) => {
    if (code === 0) {
      resolve();
      return;
    }
    reject(new Error(`tar.exe exited with code ${code}`));
  });
});

console.log(`Packaged Chrome Web Store ZIP at ${path.relative(root, zipPath)}`);
