# Bonfire Signal · Issue lineup mixer

Live lineup tool for Deb: pick 1 Bonfire View, 4 Team takes, and 1 Field Note from **Notion Signal Pieces**, with an email-accurate preview.

## Why Vercel (not GitHub Pages)

GitHub Pages is static — it cannot hold a Notion secret or query Pieces on each open. This app hosts:

- The mixer UI (email-matched preview + masthead)
- `GET /api/pieces` — reads Signal Pieces **live** from Notion (short in-memory cache, ~20s)
- Refresh on window focus / tab visibility + a light 45s client poll (not a cron job)
- `POST /api/notion-webhook` — optional Notion webhook to invalidate cache immediately

## Env

| Variable | Required | Purpose |
|---|---|---|
| `NOTION_TOKEN` | Yes for live sync | Notion internal integration secret with access to Signal Pieces |
| `NOTION_PIECES_DATABASE_ID` | No | Defaults to Signal Pieces `7b8dc4d7-c313-4bda-923d-0ecaa0b4b610` |
| `NOTION_ISSUES_DATABASE_ID` | No | Defaults to Signal Issues `eecbb144-5f06-4827-a647-031e9b9cdad8` |
| `NOTION_WEBHOOK_SECRET` | No | If set, webhook requests must include it |
| `PIECES_CACHE_TTL_MS` | No | Server cache TTL (default `20000`) |

Bonnie and Signal Command own issue creation, generation, and scheduling in Notion.
Bonnie writes individual drafts to the existing Signal Pieces database, with their
Type, People, Related Issue, and copy under a `Draft body` heading. Existing Option
toggles remain supported. The mixer continues to provide picking, previewing, and
body editing.

Field Notes name the company in the draft and in the `Field Notes company` text
property. The mixer displays that attribution in the picker, preview and saved
issue. Bonnie chooses a different story when the company is in stealth, has
asked for anonymity or has another known restriction on attribution.

The active Issue's hidden `Draft lineup` rich-text property records the exact
newsletter choices as JSON, with `bigIdeaId`, ordered `teamTakeIds`, and
`fieldNoteId`. The API resolves these IDs against that issue's available Pieces
and leaves unsafe or missing slots open. It never guesses choices from prose or
uses banked or ruled-out content to complete a draft.

Fresh browsers start from that issue draft. Browser choices are saved per issue;
manual swaps and intentional clears remain custom even when generation changes
the default. Existing nonempty browser choices migrate as custom. **Load issue
draft** explicitly restores the current Notion lineup. **Save draft to Notion**
writes a complete chosen lineup back to the managed newsletter section and its
JSON mapping, preserving individual Pieces and the Issue's editorial notes.
Saving requires a current revision and pauses other mutations while in flight.
Open body edits and alternate Option copy must be resolved before saving.

Each picker card supports **Keep**, **Bank**, and **Rule out** decisions, saved
to the Piece's `Editorial decision` select property. These are editorial choices
and do not change partner approval, confidentiality clearance, draft copy or
sources. Available options is the default picker view. Banked and ruled-out
Pieces remain accessible through the Show filter, where Restore clears the
decision without deleting a record. Keep can be toggled off independently.

Regenerated candidates are added to the available pool while existing lineup
IDs remain selected. Banking or ruling out a selected Piece clears only that
slot after Notion confirms the write. Hidden Pieces never enter a random lineup.
Save or cancel an open body edit before changing its decision or lineup; refresh
is paused while an editor or decision save is active to protect unfinished work.

Bonnie can set the optional plain-text `Pull quote` property on a Piece. The
Bonfire View and Field Notes previews place it after the second paragraph (or
after the only paragraph for a short draft), using the existing serif quote
treatment. Empty properties render nothing. Team takes keep their compact layout.
Pull quotes are separate from body editing and remain editable in Notion; saving
the article body in the mixer never copies the display quote into it. For older
multi-option Pieces, a Piece-level quote appears only with the canonical
`Draft body`, so it cannot leak into an unrelated alternate option.
The quote must be an exact excerpt of current body copy. If an edit removes or
rewrites it, the preview hides the stale excerpt without clearing the property.
Inline formatting, common HTML entities, and whitespace do not break a match.

Exactly one Signal Issues row must have the `Active issue` checkbox selected.
The mixer queries only Pieces related to that issue and uses its title in the
email preview. Historical Pieces remain in Notion. Missing Notion access or an
ambiguous active issue returns an error instead of showing the old bundled copy.

## Local

```bash
npm install
NOTION_TOKEN=secret_xxx npm run dev
```

Open http://localhost:3000

## Notion embed

The production URL and the Signal Command embed both give visitors access to **Past drafts** and Bonnie's drafting controls.

Use **Add options** on a picker section to append candidates to that section. Drag a Piece's **Move** control to another section to queue a rewrite, or open **Move** and choose the destination. Bonnie protects kept Pieces and the saved draft while processing these requests. Picks stay in browser storage and Pieces stay live via the API.
