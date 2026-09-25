#!/usr/bin/env node
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomicSync } from "./lib/write-file-atomic.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureDir = mkdtempSync(join(tmpdir(), "cu2022-cache-reload-"));
const dataPath = join(fixtureDir, "standards.json");
const code = "4수01-01";
let client;

function fixture(text, repairedAt) {
  return {
    meta: { version: "cache-reload-fixture", repairedAt },
    standards: [
      {
        code,
        text,
        schoolLevel: "elementary",
        subject: "수학",
        sourceFile: "cache-reload-fixture.md",
      },
      {
        code: "ZZ-TECH-01",
        text: "기술가정에서 사용하는 도구를 조사한다.",
        schoolLevel: "high",
        subject: "기술가정",
        sourceFile: "cache-reload-fixture.md",
      },
      {
        code: "ZZ-INFO-01",
        text: "정보를 처리하는 원리와 기술을 탐구한다.",
        schoolLevel: "high",
        subject: "과학",
        sourceFile: "cache-reload-fixture.md",
      },
    ],
  };
}

async function call(name, args = {}) {
  const response = await client.callTool({ name, arguments: args });
  assert.notEqual(response.isError, true, `${name} returned an MCP error`);
  return JSON.parse(response.content.map((item) => item.text || "").join("\n"));
}

try {
  const initialJson = JSON.stringify(fixture("before", "before"));
  const replacementJson = JSON.stringify(fixture("after!", "after!"));
  assert.equal(Buffer.byteLength(initialJson), Buffer.byteLength(replacementJson));
  writeFileSync(dataPath, initialJson);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(root, "dist/index.js")],
    cwd: root,
    env: { ...process.env, CU2022_DATA_PATH: dataPath },
  });
  client = new Client({ name: "cache-reload-regression", version: "1.0.0" });
  await client.connect(transport);

  const before = await call("curriculum_get", { code });
  assert.equal(before.standard?.text, "before");
  const technologySearch = await call("curriculum_search", {
    query: "기술가정교과",
    schoolLevel: "high",
    limit: 5,
  });
  assert.equal(
    technologySearch.results?.some((standard) => standard.code === "ZZ-TECH-01"),
    true,
    "high-school technology/home economics was filtered as elementary practical arts",
  );
  const informationSearch = await call("curriculum_search", {
    query: "정보교과",
    schoolLevel: "high",
    limit: 5,
  });
  assert.equal(
    informationSearch.results?.some((standard) => standard.code === "ZZ-INFO-01"),
    true,
    "high-school information query was filtered as elementary practical arts",
  );

  writeFileAtomicSync(dataPath, replacementJson);

  const after = await call("curriculum_get", { code });
  assert.equal(after.standard?.text, "after!", "MCP kept serving the cached pre-update dataset");
  const stats = await call("curriculum_stats");
  assert.equal(stats.repairedAt, "after!", "MCP stats kept the cached pre-update metadata");

  writeFileAtomicSync(dataPath, "{");
  const invalid = await client.callTool({ name: "curriculum_get", arguments: { code } });
  assert.equal(invalid.isError, true, "invalid replacement must not silently serve the stale cached standard");

  writeFileAtomicSync(dataPath, replacementJson);
  const recovered = await call("curriculum_get", { code });
  assert.equal(recovered.standard?.text, "after!", "MCP did not recover after the JSON file was repaired");
  console.log("PASS mcp_reloads_dataset_after_atomic_json_replacement");
} finally {
  try {
    await client?.close();
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
}
