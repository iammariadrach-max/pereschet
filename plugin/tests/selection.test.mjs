import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const code = read(manifest.main);
const html = read(manifest.ui);

function start(selection = []) {
  const events = {};
  const messages = [];
  const windows = [];
  const figma = {
    currentPage: { selection },
    showUI: (content) => windows.push(content),
    on: (event, handler) => { events[event] = handler; },
    ui: { postMessage: (msg) => messages.push(structuredClone(msg)) },
  };
  runInNewContext(code, { figma, __html__: html }, { timeout: 1000 });
  assert.deepEqual(windows, [html]);
  return { figma, messages, events };
}

function frame(id, name, count) {
  const parent = Object.freeze({
    id, name, type: "FRAME",
    findAllWithCriteria(query) {
      assert.deepEqual(structuredClone(query), { types: ["TEXT"] });
      return Array.from({ length: count }, () => ({ type: "TEXT", parent, characters: "Подпись" }));
    },
  });
  return parent;
}

test("manifest points to a self-contained UI with no external script tags", () => {
  assert.equal(manifest.main, "dist/code.js");
  assert.equal(manifest.ui, "dist/ui.html");
  assert.deepEqual(manifest.networkAccess.allowedDomains, ["none"]);
  assert.deepEqual(manifest.networkAccess.devAllowedDomains, ["http://localhost:8000"]);
  assert.match(html, /<script\b[^>]*>\s*\S/i);
  assert.doesNotMatch(html, /<script\b[^>]*\ssrc\s*=/i);
});

test("opens UI and reports the empty selection at startup", () => {
  const { messages } = start();
  assert.deepEqual(messages, [{ type: "selection", frames: [] }]);
});

test("only selected frames and their text counts are sent, including zero", () => {
  const { figma, messages, events } = start();
  figma.currentPage.selection = Object.freeze([
    frame("1:2", "Перевод", 3),
    Object.freeze({ type: "TEXT", characters: "10 000 ₽" }),
    frame("1:4", "Чек", 0),
  ]);
  events.selectionchange();
  assert.deepEqual(messages[1], {
    type: "selection",
    frames: [
      { id: "1:2", name: "Перевод", textCount: 3, amounts: [] },
      { id: "1:4", name: "Чек", textCount: 0, amounts: [] },
    ],
  });
  figma.currentPage.selection = [];
  events.selectionchange();
  assert.deepEqual(messages[2], { type: "selection", frames: [] });
});

test("refresh reads the current selection and unrelated messages are ignored", () => {
  const { figma, messages } = start([frame("1:2", "Перевод", 2)]);
  assert.deepEqual(messages[0], {
    type: "selection", frames: [{ id: "1:2", name: "Перевод", textCount: 2, amounts: [] }],
  });
  figma.currentPage.selection = [{ type: "GROUP" }];
  for (const msg of [null, undefined, "refresh", {}, { type: "apply" }]) {
    figma.ui.onmessage(msg);
  }
  assert.equal(messages.length, 1);
  figma.ui.onmessage({ type: "refresh" });
  assert.deepEqual(messages[1], { type: "selection", frames: [] });
});

test("host echoes the UI session after refresh, including on later selection changes", () => {
  const {figma, events, messages} = start();
  figma.ui.onmessage({type: "refresh", session: "relay-test"});
  assert.equal(messages.at(-1).session, "relay-test");
  figma.currentPage.selection = [frame("1:3", "Без сумм", 1)];
  events.selectionchange();
  assert.equal(messages.at(-1).session, "relay-test");
  assert.deepEqual(messages.at(-1).frames[0].amounts, []);
});
