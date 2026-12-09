import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const release = "0.21.1";
const root = fileURLToPath(new URL("../", import.meta.url));
const resourceDirectory = join(root, "src-tauri", "resources");
const sourceUrl = `https://api.github.com/repos/legendary-gl/legendary/zipball/${release}`;
const artifacts = {
  "win32-x64": {
    name: "legendary_windows_x64.exe",
    url: `https://github.com/legendary-gl/legendary/releases/download/${release}/legendary_windows_x64.exe`,
    sha256: "6be77857dc0a6dd33ea7442ce8b5291944ec6da53757f81ca95b57ce794baf5b",
  },
  "win32-arm64": {
    name: "legendary_windows_arm64.exe",
    url: `https://github.com/legendary-gl/legendary/releases/download/${release}/legendary_windows_arm64.exe`,
    sha256: "5ca178d75713cb92ee24daa5df1905c75f05b8b403383669ca7aa32a5809fba3",
  },
  "linux-x64": {
    name: "legendary_linux_x64",
    url: `https://github.com/legendary-gl/legendary/releases/download/${release}/legendary_linux_x64`,
    sha256: "dbed33bbe96031e65858233e4badf0a1d401bb6cb0cc995d1237cf3a0c826a45",
  },
  "linux-arm64": {
    name: "legendary_linux_arm64",
    url: `https://github.com/legendary-gl/legendary/releases/download/${release}/legendary_linux_arm64`,
    sha256: "e901cb52ada10d5cef6ffb2a0985099958124457bfb455a571023d1e042143d9",
  },
  "darwin-x64": {
    name: "legendary_macOS_x64",
    url: `https://github.com/legendary-gl/legendary/releases/download/${release}/legendary_macOS_x64`,
    sha256: "3dfab50277284b5bb0104f8710e4ff1d9ff00c992e44f5843fd0c977c5cc99c4",
  },
  "darwin-arm64": {
    name: "legendary_macOS_arm64",
    url: `https://github.com/legendary-gl/legendary/releases/download/${release}/legendary_macOS_arm64`,
    sha256: "d87978321dba9cb731fab40c72f0a30bed55baca8b5341ab21024c5733cd837e",
  },
};

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

async function ensureArtifact(url, destination, expectedHash) {
  if (existsSync(destination) && sha256(readFileSync(destination)) === expectedHash) return;

  const response = await fetch(url, {
    headers: { "User-Agent": "AOG-Legendary-Dependency-Setup" },
  });
  if (!response.ok) {
    throw new Error(`Legendary download failed (${response.status} ${response.statusText}): ${url}`);
  }
  if (!response.body) throw new Error(`Legendary download returned an empty response: ${url}`);

  const temporaryPath = `${destination}.download`;
  const digest = createHash("sha256");
  const hashStream = new Transform({
    transform(chunk, encoding, callback) {
      digest.update(chunk);
      callback(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(response.body),
      hashStream,
      createWriteStream(temporaryPath, { flags: "w" }),
    );
  } catch (error) {
    if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
    throw new Error(`Could not download Legendary from ${url}: ${error}`);
  }
  const actualHash = digest.digest("hex");
  if (actualHash !== expectedHash) {
    unlinkSync(temporaryPath);
    throw new Error(`Legendary download checksum mismatch for ${url}; expected ${expectedHash}, got ${actualHash}.`);
  }
  renameSync(temporaryPath, destination);
}

const platformKey = `${process.platform}-${process.arch}`;
const binary = artifacts[platformKey];
if (!binary) {
  throw new Error(`Legendary ${release} has no supported binary for ${platformKey}.`);
}

mkdirSync(resourceDirectory, { recursive: true });
await ensureArtifact(
  binary.url,
  join(resourceDirectory, "legendary.exe"),
  binary.sha256,
);
await ensureArtifact(
  sourceUrl,
  join(resourceDirectory, `legendary-source-${release}.zip`),
  "9639abfeb2d7567ca2f05b62bfe4ccf0076f1bd9285df12751c56b62a914e560",
);
console.log(`Prepared verified Legendary ${release} binary and GPL source for ${platformKey}.`);
