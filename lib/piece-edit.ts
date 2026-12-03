import type { Client } from "@notionhq/client";
import { blocksToBodyHtml, type NotionBlock } from "./blocks-to-html";
import { locateBodyWriteTarget, updatePieceBodyInNotion, type UpdatePieceBodyResult } from "./body-writeback";
import { normalizeEditorHtml } from "./html-notion";
import { belongsToIssue } from "./issue-workflow";
import { PIECE_PROPS, readPieceTextProperty } from "./piece-schema";
import { containsPullQuote, optionSupportsPullQuote } from "./pull-quote";

type NotionEditor = Pick<Client, "pages" | "blocks" | "databases">;
type PiecePage = Extract<Awaited<ReturnType<Client["pages"]["retrieve"]>>, { properties: unknown }>;
type PieceEdit = {
  bodyHtml?: string;
  sectionLabel: string | null;
  pullQuote?: { text: string; previousText: string };
};

export type SavedPieceContent = UpdatePieceBodyResult & { pullQuote: string };

export class PieceEditError extends Error {
  readonly status: number;
  readonly savedContent?: SavedPieceContent;

  constructor(message: string, status = 400, savedContent?: SavedPieceContent) {
    super(message);
    this.name = "PieceEditError";
    this.status = status;
    this.savedContent = savedContent;
  }
}

export function parsePieceEdit(payload: unknown): PieceEdit {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new PieceEditError("Choose a valid draft edit");
  const values = payload as Record<string, unknown>;
  const { bodyHtml, sectionLabel, pullQuote } = values;
  if (bodyHtml !== undefined && typeof bodyHtml !== "string") throw new PieceEditError("Draft body must be text");
  if (sectionLabel != null && typeof sectionLabel !== "string") throw new PieceEditError("Choose a valid draft option");

  let quoteEdit: PieceEdit["pullQuote"];
  if (pullQuote !== undefined) {
    if (!pullQuote || typeof pullQuote !== "object" || !("text" in pullQuote) || !("previousText" in pullQuote)
      || typeof pullQuote.text !== "string" || typeof pullQuote.previousText !== "string") {
      throw new PieceEditError("Callout and previous callout must be text");
    }
    const text = pullQuote.text.trim();
    if (text.length > 2000) throw new PieceEditError("Keep the callout to 2,000 characters or fewer");
    quoteEdit = { text, previousText: pullQuote.previousText.trim() };
  }
  if (bodyHtml === undefined && !quoteEdit) throw new PieceEditError("Provide a draft or callout edit");

  return { bodyHtml: typeof bodyHtml === "string" ? normalizeEditorHtml(bodyHtml) : undefined,
    sectionLabel: sectionLabel || null, pullQuote: quoteEdit };
}

async function verifyCalloutPiece(notion: NotionEditor, page: PiecePage, piecesDatabaseId: string, issuesDatabaseId: string) {
  const { properties, parent } = page;
  if (page.archived || page.in_trash || parent.type !== "database_id" || !belongsToIssue([parent.database_id], piecesDatabaseId)) {
    throw new PieceEditError("Piece not found in Signal Pieces", 404);
  }
  const type = properties[PIECE_PROPS.type];
  const status = properties[PIECE_PROPS.status];
  const statusName = status?.type === "select" ? status.select?.name : status?.type === "status" ? status.status?.name : "";
  if (statusName === "Archived" || type?.type !== "select" || !["Big Idea", "Field Notes"].includes(type.select?.name ?? "")) {
    throw new PieceEditError("This Piece has no editable callout", 409);
  }
  if (properties[PIECE_PROPS.pullQuote]?.type !== "rich_text") {
    throw new PieceEditError("Signal Pieces needs its Pull quote text property", 409);
  }
  const active = await notion.databases.query({ database_id: issuesDatabaseId,
    filter: { property: "Active issue", checkbox: { equals: true } }, page_size: 2 });
  const issueIds = PIECE_PROPS.relatedIssue.flatMap((key) => {
    const property = properties[key];
    return property?.type === "relation" ? property.relation.map(({ id }) => id) : [];
  });
  if (active.results.length !== 1 || !belongsToIssue(issueIds, active.results[0].id)) {
    throw new PieceEditError("Reload the active issue before editing its callout", 409);
  }
}

export async function savePieceEdit(notion: NotionEditor, pageId: string, edit: PieceEdit, config: {
  piecesDatabaseId: string;
  issuesDatabaseId: string;
  fetchBlockTree: (rootId: string) => Promise<NotionBlock[]>;
}): Promise<SavedPieceContent> {
  const page = await notion.pages.retrieve({ page_id: pageId });
  if (!("properties" in page)) throw new PieceEditError("Piece not found", 404);
  if (edit.pullQuote) await verifyCalloutPiece(notion, page, config.piecesDatabaseId, config.issuesDatabaseId);

  const currentQuote = readPieceTextProperty(page.properties, PIECE_PROPS.pullQuote);
  const quoteEdit = edit.pullQuote;
  const changingQuote = quoteEdit && quoteEdit.text !== currentQuote;
  if (changingQuote && quoteEdit.previousText !== currentQuote) {
    throw new PieceEditError("The callout changed in Notion. Reopen this draft to load the latest version.", 409);
  }

  const name = page.properties[PIECE_PROPS.title];
  const title = name?.type === "title" ? name.title.map((part) => part.plain_text).join("").trim() : undefined;
  const blocks = await config.fetchBlockTree(pageId);
  const extracted = blocksToBodyHtml(blocks, { title });
  const target = locateBodyWriteTarget(blocks, pageId, edit.sectionLabel);
  const selectedHtml = extracted.optionBodies.find((opt) => opt.label === target?.sectionLabel)?.bodyHtml ?? extracted.bodyHtml;

  if (quoteEdit) {
    if (!optionSupportsPullQuote(target?.sectionLabel, extracted.optionBodies.length)) {
      throw new PieceEditError("Open the main draft to change its callout", 409);
    }
    if (quoteEdit.text && !containsPullQuote(edit.bodyHtml ?? selectedHtml, quoteEdit.text)) {
      throw new PieceEditError("Use an exact excerpt from the current draft for the callout", 422);
    }
  }

  const body = edit.bodyHtml === undefined
    ? { bodyHtml: selectedHtml, optionBodies: extracted.optionBodies, sectionLabel: target?.sectionLabel ?? null, createdSection: false, replacedCount: 0 }
    : await updatePieceBodyInNotion(notion, pageId, edit.bodyHtml, {
      preferredSection: edit.sectionLabel, blocks, fetchBlockTree: config.fetchBlockTree, blocksToBodyHtml, title,
    });
  const saved = { ...body, pullQuote: currentQuote };
  if (!changingQuote) return saved;

  const quote = quoteEdit.text;
  const partial = edit.bodyHtml === undefined ? undefined : saved;
  if (quote && !containsPullQuote(body.bodyHtml, quote)) {
    throw new PieceEditError("The body was saved. Update the callout to match the saved draft.", 422, partial);
  }
  try {
    await notion.pages.update({ page_id: pageId, properties: {
      [PIECE_PROPS.pullQuote]: { rich_text: quote ? [{ type: "text", text: { content: quote } }] : [] },
    } });
    return { ...saved, pullQuote: quote };
  } catch {
    const message = partial ? "The body was saved. Try saving the callout again." : "Could not save the callout. Try again.";
    throw new PieceEditError(message, 502, partial);
  }
}
