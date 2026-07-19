import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODEL_ID = "nationaldesignstudio/rampart";
const MODEL_REVISION = "b1993e4e68b082835b80ffc65acc03325ea2e501";
const MODEL_FILES = [
  "config.json",
  "special_tokens_map.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "vocab.txt",
  "onnx/model_q4.onnx",
];

function modelUrl(file) {
  return `https://huggingface.co/${MODEL_ID}/resolve/${MODEL_REVISION}/${file}`;
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function downloadFile(file, destination) {
  const response = await fetch(modelUrl(file), {
    headers: {
      "User-Agent": "rampart-extension-build/0.1",
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to download ${file}: ${response.status} ${response.statusText}`);
  }

  await mkdir(path.dirname(destination), { recursive: true });
  const data = Buffer.from(await response.arrayBuffer());
  await writeFile(destination, data);
  return data.length;
}

export async function ensureRampartModel({ root }) {
  const modelRoot = path.join(root, "extension", "model", ...MODEL_ID.split("/"));
  const manifestPath = path.join(modelRoot, "rampart-model.json");
  const copied = [];
  const downloaded = [];

  for (const file of MODEL_FILES) {
    const destination = path.join(modelRoot, ...file.split("/"));

    if (await exists(destination)) {
      continue;
    }

    const packageFile = path.join(root, "node_modules", "@nationaldesignstudio", "rampart", "model", ...file.split("/"));
    if (await exists(packageFile)) {
      await mkdir(path.dirname(destination), { recursive: true });
      await copyFile(packageFile, destination);
      copied.push(file);
      continue;
    }

    const bytes = await downloadFile(file, destination);
    downloaded.push(`${file} (${bytes.toLocaleString()} bytes)`);
  }

  await writeFile(
    manifestPath,
    `${JSON.stringify(
      {
        model: MODEL_ID,
        revision: MODEL_REVISION,
        files: MODEL_FILES,
        source: `https://huggingface.co/${MODEL_ID}`,
      },
      null,
      2,
    )}\n`,
  );

  if (copied.length || downloaded.length) {
    console.log(`Vendored Rampart model at ${path.relative(root, modelRoot)}`);
    for (const file of copied) console.log(`  copied ${file}`);
    for (const file of downloaded) console.log(`  downloaded ${file}`);
  }

  return modelRoot;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const thisPath = path.resolve(fileURLToPath(import.meta.url));

if (invokedPath === thisPath) {
  const root = path.resolve(path.dirname(thisPath), "..");
  await ensureRampartModel({ root });
}
