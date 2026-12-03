import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({ resolve(specifier, context, nextResolve) {
  try { return nextResolve(specifier, context); }
  catch (error) {
    if (error.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) return nextResolve(`${specifier}.ts`, context);
    throw error;
  }
} });
const { parsePieceEdit, savePieceEdit } = await import("../lib/piece-edit.ts");

const pieceId = "44444444-4444-4444-8444-444444444444";
const issueId = "11111111-1111-4111-8111-111111111111";
const issuesDatabaseId = "22222222-2222-4222-8222-222222222222";
const piecesDatabaseId = "33333333-3333-4333-8333-333333333333";
const oldQuote = "The team started with a small trial.";
const newQuote = "The pilot exposed the expensive assumption.";
const revisedQuote = "The field test raised a new question.";
const rich = (content) => [{ type: "text", plain_text: content, text: { content } }];
const block = (id, type, content) => ({ object: "block", id, type, [type]: { rich_text: rich(content) } });

function fixture() {
  const properties = {
    Name: { type: "title", title: rich("Article") },
    Type: { type: "select", select: { name: "Field Notes" } },
    Status: { type: "select", select: { name: "Draft" } },
    "Related Issue": { type: "relation", relation: [{ id: issueId }] },
    "Pull quote": { type: "rich_text", rich_text: rich(oldQuote) },
  };
  const draft = { ...block("draft", "heading_2", "Draft body"), has_children: true,
    children: [block("first", "paragraph", oldQuote), block("second", "paragraph", newQuote)] };
  const sources = block("sources", "paragraph", "Private source notes.");
  const writes = [];
  let nextId = 0;
  const state = { failQuote: false, sections: [draft, sources] };
  const client = {
    pages: {
      retrieve: async () => ({ object: "page", id: pieceId, parent: { type: "database_id", database_id: piecesDatabaseId }, properties }),
      update: async ({ properties: changed }) => {
        if (state.failQuote) throw new Error("Notion temporarily unavailable");
        const property = changed["Pull quote"];
        writes.push({ kind: "quote", changed });
        properties["Pull quote"].rich_text = property.rich_text.flatMap(({ text }) => rich(text.content));
      },
    },
    databases: { query: async ({ database_id }) => {
      assert.equal(database_id, issuesDatabaseId);
      return { results: [{ id: issueId }] };
    } },
    blocks: {
      delete: async ({ block_id }) => {
        writes.push({ kind: "body", block_id });
        draft.children = draft.children.filter(({ id }) => id !== block_id);
      },
      children: { append: async ({ block_id, children }) => {
        assert.equal(block_id, draft.id);
        writes.push({ kind: "body", children });
        const added = children.map((item) => block(`new-${++nextId}`, item.type, item[item.type].rich_text.map(({ text }) => text.content).join("")));
        draft.children.push(...added);
        return { results: added };
      } },
    },
  };
  const config = { piecesDatabaseId, issuesDatabaseId, fetchBlockTree: async () => structuredClone(state.sections) };
  return { writes, state, draft, properties, save: (edit) => savePieceEdit(client, pieceId, parsePieceEdit(edit), config) };
}

test("changing and clearing the inline callout update only the Piece property", async () => {
  const f = fixture();
  const beforeBody = structuredClone(f.draft.children);
  const response = await f.save({ sectionLabel: "Draft body", pullQuote: { text: newQuote, previousText: oldQuote } });
  assert.equal(response.pullQuote, newQuote);
  assert.equal(response.replacedCount, 0);
  assert.match(response.bodyHtml, /small trial/);
  assert.equal(response.bodyHtml.includes("<blockquote"), false);
  const cleared = await f.save({ sectionLabel: "Draft body", pullQuote: { text: "", previousText: newQuote } });
  assert.equal(cleared.pullQuote, "");
  assert.deepEqual(f.writes.map(({ kind }) => kind), ["quote", "quote"]);
  assert.deepEqual(f.properties["Pull quote"].rich_text, []);
  assert.deepEqual(f.draft.children, beforeBody);
});

test("an invalid or stale callout is rejected before the editor changes a body", async () => {
  const f = fixture();
  const bodyHtml = `<p>${revisedQuote}</p>`;
  await assert.rejects(f.save({ bodyHtml, pullQuote: { text: "Unrelated wording.", previousText: oldQuote } }), { status: 422 });
  await assert.rejects(f.save({ bodyHtml, pullQuote: { text: revisedQuote, previousText: "An outdated version." } }), { status: 409 });
  assert.deepEqual(f.writes, []);
});

test("callouts stay with the main draft instead of an alternate option", async () => {
  const f = fixture();
  f.state.sections.push({ ...block("alternate", "heading_2", "Option 2"), has_children: true,
    children: [block("alt-copy", "paragraph", revisedQuote)] });
  await assert.rejects(f.save({ sectionLabel: "Option 2", pullQuote: { text: revisedQuote, previousText: oldQuote } }), { status: 409 });
  assert.deepEqual(f.writes, []);
});

test("a callout retry preserves the revised draft when Notion saved the body first", async () => {
  const f = fixture();
  f.state.failQuote = true;
  await assert.rejects(f.save({ sectionLabel: "Draft body", bodyHtml: `<p>${revisedQuote}</p>`,
    pullQuote: { text: revisedQuote, previousText: oldQuote } }), (error) => {
    assert.equal(error.status, 502);
    assert.equal(error.savedContent.bodyHtml, `<p>${revisedQuote}</p>`);
    assert.equal(error.savedContent.pullQuote, oldQuote);
    return true;
  });
  assert.equal(f.draft.children.length, 1);
  const writes = f.writes.length;
  f.state.failQuote = false;
  const saved = await f.save({ sectionLabel: "Draft body", pullQuote: { text: revisedQuote, previousText: oldQuote } });
  assert.equal(saved.pullQuote, revisedQuote);
  assert.deepEqual(f.writes.slice(writes).map(({ kind }) => kind), ["quote"]);
  assert.equal(f.state.sections[1].paragraph.rich_text[0].plain_text, "Private source notes.");
});
