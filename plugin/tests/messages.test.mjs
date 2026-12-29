import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transform } from "esbuild";

const source = readFileSync(new URL("../src/messages.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm", target: "es2017" });
const { readScan } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));

test("a relay frame distinct from the direct parent can deliver a matching reply", () => {
  const msg = {type: "selection", session: "a", frames: []};
  const event = { source: {}, data: { pluginMessage: msg } };
  assert.deepEqual(readScan(event, "a"), { frames: [] });
  assert.equal(readScan(event, "b"), undefined);
  assert.equal(readScan({ data: {} }, "a"), undefined);
  msg.frames.push({id:"0:1", name:"Ввод", textCount:1, amounts:[{kopecks:1.55}]});
  assert.ok(readScan(event, "a").error);
});
