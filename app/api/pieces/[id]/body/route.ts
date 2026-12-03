import { NextRequest, NextResponse } from "next/server";
import { parsePieceEdit, PieceEditError, savePieceEdit, type SavedPieceContent } from "@/lib/piece-edit";
import {
  ensureNotionClient,
  fetchPieceBlockTree,
  invalidatePiecesCache,
  SIGNAL_ISSUES_DB,
  SIGNAL_PIECES_DB,
} from "@/lib/notion-pieces";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

function responseContent(content: SavedPieceContent) {
  return {
    ...content,
    hasBody: Boolean(content.bodyHtml.trim()) || content.optionBodies.some((option) => Boolean(option.bodyHtml.trim())),
    options: content.optionBodies.map((option) => option.label),
  };
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id: pageId } = await context.params;
  if (!pageId?.trim()) {
    return NextResponse.json({ error: "Missing piece id" }, { status: 400 });
  }

  const notion = await ensureNotionClient();
  if (!notion) {
    return NextResponse.json(
      {
        error:
          "Notion is not connected. Open /connect, authorize, then try saving again.",
        code: "notion_disconnected",
      },
      { status: 503 },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const result = await savePieceEdit(notion, pageId, parsePieceEdit(payload), {
      piecesDatabaseId: SIGNAL_PIECES_DB,
      issuesDatabaseId: SIGNAL_ISSUES_DB,
      fetchBlockTree: (rootId) => fetchPieceBlockTree(notion, rootId),
    });

    invalidatePiecesCache();

    return NextResponse.json({ ok: true, id: pageId, ...responseContent(result) });
  } catch (error) {
    invalidatePiecesCache();
    if (error instanceof PieceEditError) {
      return NextResponse.json({ error: error.message,
        ...(error.savedContent && { savedContent: responseContent(error.savedContent) }) }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Failed to save body to Notion";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
