import { NextResponse } from "next/server";
import { listPastIssues } from "@/lib/issue-history";
import { ensureNotionClient, SIGNAL_ISSUES_DB } from "@/lib/notion-pieces";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const notion = await ensureNotionClient();
    if (!notion) return NextResponse.json({ error: "Connect Notion to load past issues." }, { status: 503, headers });
    return NextResponse.json({ issues: await listPastIssues(notion, SIGNAL_ISSUES_DB) }, { headers });
  } catch {
    return NextResponse.json({ error: "Could not load past issues from Notion." }, { status: 503, headers });
  }
}
