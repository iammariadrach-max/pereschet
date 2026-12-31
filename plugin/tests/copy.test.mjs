import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../src/copy.ts", import.meta.url))],
  bundle: true, write: false, format: "iife", globalName: "copy", target: "es2017",
});

const regular = { family: "Inter", style: "Regular" };
const bold = { family: "Inter", style: "Bold" };
const mixed = Symbol("mixed");
const transform = (x, y) => [[1, 0, x], [0, 1, y]];

function snapshot(node) {
  const { id, name, characters, styles, removed, visible, x, y, children } = node;
  return { id, name, characters, styles: styles?.slice(), removed, visible, x, y, children: children?.map(snapshot) };
}

function fixture() {
  let seq = 0;
  const hooks = {};
  const copies = [], loaded = new Set(), writes = [];
  class Node {
    id = "1:" + ++seq;
    visible = true;
    removed = false;
    constructor(type, name) { this.type = type; this.name = name; }
    remove() {
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.removed = true;
    }
  }

  class Container extends Node {
    children = [];
    width = 320;
    height = 640;
    x = 0;
    y = 0;
    constructor(type, name, ...children) {
      super(type, name);
      children.forEach(child => this.appendChild(child));
    }
    appendChild(child) {
      if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
      this.children.push(child);
      child.parent = this;
    }
    get relativeTransform() { return transform(this.x, this.y); }
    set relativeTransform(value) { this.x = value[0][2]; this.y = value[1][2]; }
    get absoluteTransform() {
      const parent = this.parent?.absoluteTransform ?? transform(0, 0);
      return transform(parent[0][2] + this.x, parent[1][2] + this.y);
    }
    get absoluteBoundingBox() {
      const m = this.absoluteTransform;
      return { x: m[0][2], y: m[1][2], width: this.width, height: this.height };
    }
    duplicate() {
      const copy = new Container(this.type, this.name, ...this.children.map(n => n.duplicate()));
      copy.relativeTransform = this.relativeTransform;
      return copy;
    }
    clone() {
      hooks.beforeClone?.(this);
      const copy = this.duplicate();
      page.appendChild(copy);
      copies.push(copy);
      return copy;
    }
  }

  // Model range styling in UTF-16 code units, including a surrogate pair before the first edit.
  class Text extends Node {
    hasMissingFont = false;
    constructor(value, styles = Array(value.length).fill(regular)) {
      super("TEXT", "Сумма");
      this.characters = value;
      this.styles = styles;
    }
    duplicate() { return new Text(this.characters, this.styles.slice()); }
    get fontName() { return new Set(this.styles).size === 1 ? this.styles[0] : mixed; }
    getRangeAllFontNames(start, end) {
      assert.ok(start >= 0 && start < end && end <= this.characters.length);
      return [...new Set(this.styles.slice(start, end))];
    }
    replace(start, end, value, style) {
      for (const font of this.styles) assert.ok(loaded.has(font.style), "font must be loaded first");
      writes.push(this.id);
      if (hooks.skipWrite?.(this)) return;
      this.characters = this.characters.slice(0, start) + value + this.characters.slice(end);
      this.styles.splice(start, end - start, ...Array(value.length).fill(style));
      hooks.afterWrite?.(this);
    }
    insertCharacters(start, value, useStyle) {
      const i = useStyle === "AFTER" ? start : start - 1;
      this.replace(start, start, value, this.styles[Math.min(this.styles.length - 1, Math.max(i, 0))]);
    }
    deleteCharacters(start, end) { this.replace(start, end, ""); }
  }

  const amount = new Text("💳 Перевод 100 ₽ · лимит 100 ₽ · комиссия 1 ₽");
  const same = new Text("100 ₽");
  const paid = new Text("Списано −101 ₽");
  const input = new Container("FRAME", "Ввод",
    new Container("GROUP", "Строка", same), new Container("GROUP", "Строка", amount));
  const section = new Container("SECTION", "Секция", input);
  section.x = 150; section.y = -60; input.x = 20; input.y = 75;
  const receipt = new Container("FRAME", "Чек", new Container("GROUP", "Строка", paid));
  receipt.x = 575; receipt.y = 43;
  const unrelated = new Container("FRAME", "Вне выбора", new Text("100 ₽"));
  unrelated.x = 1500;
  const page = new Container("PAGE", "Страница", section, receipt, unrelated);
  const frames = [input, receipt];
  page.selection = [section, receipt];
  const selection = page.selection.slice();
  const figma = {
    currentPage: page, mixed,
    async loadFontAsync(font) {
      await Promise.resolve();
      hooks.loading?.(font);
      loaded.add(font.style);
    },
  };
  const { createCopies } = runInNewContext(outputFiles[0].text + "\ncopy", { figma, setTimeout, clearTimeout });
  function edit(frame, layer, raw, replacement) {
    const start = layer.characters.indexOf(raw);
    assert.ok(start >= 0);
    return { frameId: frame.id, layerId: layer.id, start, end: start + raw.length, raw, replacement };
  }
  const edits = [
    edit(input, amount, "100 ₽", "25 000 ₽"),
    edit(input, amount, "1 ₽", "250 ₽"),
    edit(receipt, paid, "−101 ₽", "−25 250 ₽"),
  ];
  const first = edits[0];
  amount.styles.fill(bold, first.start, first.end);
  const before = snapshot(page);
  function run() {
    return createCopies(frames, edits, () => {
      if (page.selection.some((n, i) => n !== selection[i]) || selection.length !== page.selection.length) {
        throw new Error("Выделение изменилось.");
      }
    });
  }
  return { run, input, receipt, unrelated, page, before, hooks, copies, writes, amount, paid, edits, loaded };
}

test("copies retain offsets, layer identities, styles, repeated independent amounts and signed debits", async () => {
  const f = fixture();
  const [a, b] = await f.run();
  assert.equal(f.copies.length, 2);
  assert.equal(a.parent, f.page);
  assert.equal(b.parent, f.page);
  assert.notEqual(a.name, f.input.name);
  assert.notEqual(b.name, f.receipt.name);
  assert.ok(a.x > f.unrelated.x + f.unrelated.width);
  assert.equal(b.x - a.x, f.receipt.x - f.input.absoluteBoundingBox.x);
  assert.equal(b.y - a.y, f.receipt.y - f.input.absoluteBoundingBox.y);
  assert.equal(a.children[0].children[0].characters, "100 ₽");
  const result = a.children[1].children[0];
  assert.equal(result.characters, "💳 Перевод 25 000 ₽ · лимит 100 ₽ · комиссия 250 ₽");
  assert.equal(b.children[0].children[0].characters, "Списано −25 250 ₽");
  const start = result.characters.indexOf("25");
  const end = result.characters.indexOf("₽") + 1;
  assert.deepEqual(result.styles, Array(result.characters.length).fill(regular).fill(bold, start, end));
  assert.deepEqual(f.loaded, new Set(["Regular", "Bold"]));
  assert.ok(!f.writes.includes(f.amount.id) && !f.writes.includes(f.paid.id));
  assert.deepEqual(snapshot(f.page).children.slice(0, 3), f.before.children);
});

for (const [reason, prepare] of [
  ["missing font", f => { f.paid.hasMissingFont = true; }],
  ["font load failure", f => { f.hooks.loading = () => { throw new Error("Unavailable"); }; }],
  ["overlapping edits", f => { f.edits.push({ ...f.edits[0] }); }],
  ["unrelated layer", f => { f.edits[0].layerId = f.unrelated.children[0].id; }],
  ["wrong source frame", f => { f.edits[0].frameId = f.receipt.id; }],
  ["invalid replacement", f => { f.edits[0].replacement = "Не сумма"; }],
  ["wrong original value", f => { f.edits[0].raw = "900 ₽"; }],
]) {
  test(reason + " blocks cloning before the first write", async () => {
    const f = fixture();
    prepare(f);
    await assert.rejects(f.run());
    assert.equal(f.copies.length, 0);
    assert.deepEqual(snapshot(f.page), f.before);
  });
}

for (const [reason, mutate] of [
  ["manual selection change", f => { f.page.selection = [f.unrelated]; }],
  ["hidden parent", f => { f.paid.parent.visible = false; }],
  ["removed layer", f => { f.paid.remove(); }],
  ["changed amount", f => { f.paid.characters = "Списано −201 ₽"; }],
  ["changed surrounding text", f => { f.paid.characters += " (оспорено)"; }],
]) {
  test(reason + " while loading fonts prevents cloning", async () => {
    const f = fixture();
    let afterUserEdit;
    f.hooks.loading = () => {
      if (!afterUserEdit) {
        mutate(f);
        afterUserEdit = snapshot(f.page);
      }
    };
    await assert.rejects(f.run());
    assert.ok(afterUserEdit, "the race was exercised");
    assert.equal(f.copies.length, 0);
    assert.deepEqual(snapshot(f.page), afterUserEdit);
  });
}

for (const failure of ["second clone throws", "text edit throws", "silent write failure"]) {
  test(failure + " removes only the incomplete copies", async () => {
    const f = fixture();
    let reached = false;
    if (failure === "second clone throws") {
      f.hooks.beforeClone = node => {
        if (node === f.receipt) {
          reached = true;
          throw new Error("clone failed");
        }
      };
    } else {
      f.hooks.skipWrite = node => {
        if (node.parent.parent !== f.copies[1]) return false;
        reached = true;
        if (failure === "text edit throws") throw new Error("edit failed");
        return true;
      };
    }
    await assert.rejects(f.run());
    assert.ok(reached, "failure injected after at least one successful clone");
    assert.ok(f.copies.length > 0 && f.copies.every(c => c.removed));
    assert.deepEqual(snapshot(f.page), f.before);
  });
}


test("verification also catches corruption of an independent field in a previous copy", async () => {
  const f = fixture();
  f.hooks.afterWrite = node => {
    if (node.parent.parent === f.copies[1]) {
      f.copies[0].children[0].children[0].characters = "500 ₽";
    }
  };
  await assert.rejects(f.run());
  assert.equal(f.copies.length, 2);
  assert.deepEqual(snapshot(f.page), f.before);
});

test("growing a one-digit fee keeps the digits bold and the currency regular", async () => {
  const f = fixture();
  const fee = f.edits[1];
  f.amount.styles[fee.start] = bold;
  fee.replacement = "100 ₽";
  const [copy] = await f.run();
  const layer = copy.children[1].children[0];
  assert.ok(layer.characters.endsWith(fee.replacement));
  assert.deepEqual(layer.styles.slice(-5), [bold, bold, bold, regular, regular]);
});

test('only a new copy gets the cleaned frame name', async () => {
  const f=fixture();
  f.input.name='01 · Ввод';
  const [copy]=await f.run();
  assert.equal(f.input.name,'01 · Ввод');
  assert.equal(copy.name,'01 Ввод — Пересчёт');
});
