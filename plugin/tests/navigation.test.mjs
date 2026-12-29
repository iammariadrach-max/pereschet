import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const code = readFileSync(new URL("../dist/code.js", import.meta.url), "utf8");

function text(id, characters, visible = true) {
  return { type: "TEXT", id, name: "Поле " + id, characters, visible, removed: false };
}

function container(type, id, children, visible = true) {
  const node = {
    type, id, name: "Экран " + id, children, visible, removed: false,
    findAllWithCriteria(query) {
      // Return hidden descendants too. The scanner must check visibility itself.
      return children.flatMap(child => [
        ...(query.types.includes(child.type) ? [child] : []),
        ...(child.findAllWithCriteria?.(query) ?? []),
      ]);
    },
  };
  for (const child of children) child.parent = node;
  return node;
}

function launch(roots, selection) {
  const currentPage = container("PAGE", "0:1", roots);
  currentPage.selection = selection;
  for (const layer of currentPage.findAllWithCriteria({ types: ["TEXT"] })) {
    Object.freeze(layer);
  }
  const events = {};
  const messages = [];
  const zooms = [];
  const figma = {
    currentPage, showUI() {},
    on(event, handler) { events[event] = handler; },
    ui: { postMessage(message) { messages.push(structuredClone(message)); } },
    viewport: { scrollAndZoomIntoView(nodes) { zooms.push(ids(nodes)); } },
  };
  function ids(nodes) { return Array.from(nodes, node => node.id); }
  runInNewContext(code, { figma, __html__: "" }, { timeout: 1000 });
  return {
    zooms,
    selected: () => ids(currentPage.selection),
    frames: () => messages.findLast(msg => msg.type === "selection").frames,
    send: (type, layerId) => figma.ui.onmessage({ type, layerId }),
    // Selection events arrive after the write, even for plugin-initiated writes.
    changed: () => events.selectionchange(),
    choose(nodes) { currentPage.selection = nodes; events.selectionchange(); },
  };
}

test("scan ignores hidden text and hidden ancestors, retaining distinct equal values and ranges", () => {
  const first = text("1:2", "10 000 ₽");
  const second = text("1:3", "10 000 ₽, 100 ₽");
  const frame = container("FRAME", "1:1", [
    first, container("GROUP", "1:4", [second]),
    text("1:5", "99 ₽", false),
    container("GROUP", "1:6", [text("1:7", "999 ₽")], false),
  ]);
  const view = launch([frame], [frame]);
  const frames = view.frames();
  assert.equal(frames.length, 1);
  assert.equal(frames[0].id, frame.id);
  assert.equal(frames[0].name, frame.name);
  assert.equal(frames[0].textCount, 2);
  assert.deepEqual(frames[0].amounts.map(a => {
    assert.equal(typeof a.label, "string");
    return [a.layerId, a.raw, a.kopecks, a.start, a.end];
  }), [
    [first.id, "10 000 ₽", 1000000, 0, 8],
    [second.id, "10 000 ₽", 1000000, 0, 8],
    [second.id, "100 ₽", 10000, 10, 15],
  ]);
});

test("a section scans its direct frames, hover restores the section, overview zooms to frames", () => {
  const amount = text("1:2", "100 ₽");
  const first = container("FRAME", "1:1", [amount]);
  const second = container("FRAME", "2:1", [text("2:2", "200 ₽")]);
  const section = container("SECTION", "3:1", [first, text("3:2", "300 ₽"), second]);
  const view = launch([section], [section]);
  const frameIds = [first.id, second.id];
  assert.deepEqual(view.frames().map(f => f.id), frameIds);
  view.send("highlight", amount.id);
  assert.deepEqual(view.selected(), [amount.id]);
  view.changed();
  assert.deepEqual(view.frames().map(f => f.id), frameIds);
  view.send("clearHighlight");
  assert.deepEqual(view.selected(), [section.id]);
  view.changed();
  view.send("locate", amount.id);
  assert.deepEqual(view.zooms.at(-1), [amount.id]);
  view.send("overview");
  assert.deepEqual(view.zooms.at(-1), frameIds);
});

test("a layer outside the scanned frame cannot be highlighted or located", () => {
  const frame = container("FRAME", "1:1", [text("1:2", "100 ₽")]);
  const foreign = text("2:2", "100 ₽");
  const other = container("FRAME", "2:1", [foreign]);
  const view = launch([frame, other], [frame]);
  view.send("highlight", foreign.id);
  view.send("locate", foreign.id);
  assert.deepEqual(view.selected(), [frame.id]);
  assert.deepEqual(view.zooms, []);
});

test("manual selection during hover wins over delayed clear and stale hover events", () => {
  const amount = text("1:2", "100 ₽");
  const first = container("FRAME", "1:1", [amount]);
  const second = container("FRAME", "2:1", [text("2:2", "100 ₽")]);
  const view = launch([first, second], [first]);
  view.send("highlight", amount.id);
  assert.deepEqual(view.selected(), [amount.id]);
  view.changed();
  view.choose([second]);
  view.send("clearHighlight");
  view.send("highlight", amount.id);
  assert.deepEqual(view.selected(), [second.id]);
  assert.deepEqual(view.frames().map(f => f.id), [second.id]);
});

test("uses field labels without a recipient name or a layer naming suffix", () => {
  const recipient = text("1:2", "Имя Ф.");
  const amount = text("1:3", "50 000 ₽");
  const balance = text("1:4", "50 000 ₽");
  recipient.absoluteBoundingBox = {x: 10,y: 10,width: 90,height: 20};
  amount.absoluteBoundingBox = {x: 10,y: 35,width: 90,height: 20};
  amount.name = "Сумма";
  balance.name = "Баланс · значение";
  const frame = container("FRAME", "1:1", [recipient, amount, balance]);
  const view = launch([frame], [frame]);
  assert.deepEqual(view.frames()[0].amounts.map(a => a.label), ["Сумма", "Баланс"]);
});

test("separates inline labels for values in the same layer", () => {
  const frame = container("FRAME", "1:1", [text("1:2", "Перевод 10 000 ₽, комиссия 100 ₽")]);
  const view = launch([frame], [frame]);
  assert.deepEqual(view.frames()[0].amounts.map(a => a.label), ["Перевод", "Комиссия"]);
});

test("prefer a nearby debit caption over the generic name of the amount layer", () => {
  const title = text("1:2", "К списанию");
  const amount = text("1:3", "10 100 ₽");
  title.absoluteBoundingBox = {x: 10,y: 10,width: 90,height: 20};
  amount.absoluteBoundingBox = {x: 10,y: 35,width: 90,height: 20};
  amount.name = "Сумма";
  const frame = container("FRAME", "1:1", [title, amount]);
  assert.equal(launch([frame], [frame]).frames()[0].amounts[0].label, "К списанию");
});
