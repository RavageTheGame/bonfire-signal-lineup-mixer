"use client";

import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { issueRequest } from "../../lib/issue-request";
import { GENERATION_SECTIONS, type GenerationRequest, type GenerationSection } from "../../lib/generation-request";
import "./scoped-generation.css";

const SECTION_TYPES = { view: "Big Idea", team: "Team take", field: "Field Notes" } as const;
const PIECE_DRAG_TYPE = "application/x-bonfire-signal-piece";
type SectionKey = keyof typeof SECTION_TYPES;
type PieceToMove = { id: string; title: string; section: SectionKey };
type ScopedMove = { piece: PieceToMove; issueId: string };

type Props = {
  issueId: string;
  available: boolean;
  blocked: boolean;
  onQueueChange: (pending: boolean, queued?: boolean) => void;
};

export function useScopedGenerationControls({ issueId, available, blocked, onQueueChange }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const draggedPiece = useRef<ScopedMove | null>(null);
  const [move, setMove] = useState<ScopedMove | null>(null);
  const [dropTarget, setDropTarget] = useState<SectionKey | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canQueue = available && !blocked && Boolean(issueId);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (move && dialog && !dialog.open) dialog.showModal();
    else if (!move && dialog?.open) dialog.close();
  }, [move]);

  const close = () => {
    if (pending.current) return;
    setMove(null);
    setError("");
  };

  const openMove = (piece: PieceToMove) => {
    if (!canQueue || pending.current) return;
    setError("");
    setMove({ piece, issueId });
  };

  const queue = async (request: GenerationRequest, requestedIssueId: string) => {
    if (!canQueue || pending.current) return;
    if (requestedIssueId !== issueId) {
      setError("The active issue changed. Try again from the current issue.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    onQueueChange(true);
    let queued = false;
    try {
      const result = await issueRequest(`/api/issues/${encodeURIComponent(requestedIssueId)}/generate`,
        "Could not queue Bonnie. Refresh and try again.", request);
      if (result.status !== "Queued") throw new Error("Could not confirm the request. Refresh before trying again.");
      queued = true;
      setMove(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue Bonnie. Refresh and try again.");
    } finally {
      pending.current = false;
      setBusy(false);
      onQueueChange(false, queued);
    }
  };

  const submitMove = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!move) return;
    const section = new FormData(event.currentTarget).get("destination");
    if (typeof section !== "string" || !Object.hasOwn(GENERATION_SECTIONS, section)
      || section === SECTION_TYPES[move.piece.section]) return;
    void queue({ mode: "move", pieceId: move.piece.id, section: section as GenerationSection }, move.issueId);
  };

  const startDrag = (event: DragEvent, piece: PieceToMove) => {
    if (!canQueue || pending.current) {
      event.preventDefault();
      return;
    }
    draggedPiece.current = { piece, issueId };
    event.dataTransfer.setData(PIECE_DRAG_TYPE, piece.id);
    event.dataTransfer.effectAllowed = "move";
  };

  const endDrag = () => {
    draggedPiece.current = null;
    setDropTarget(null);
  };

  const markDropTarget = (event: DragEvent, section: SectionKey) => {
    const source = draggedPiece.current;
    if (!canQueue || source?.issueId !== issueId || source.piece.section === section
      || !event.dataTransfer.types.includes(PIECE_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTarget(section);
  };

  const dropHandlers = (section: SectionKey) => ({
    onDragEnter: (event: DragEvent) => markDropTarget(event, section),
    onDragOver: (event: DragEvent) => markDropTarget(event, section),
    onDragLeave: (event: DragEvent) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setDropTarget((target) => target === section ? null : target);
    },
    onDrop: (event: DragEvent) => {
      const source = draggedPiece.current;
      const id = event.dataTransfer.getData(PIECE_DRAG_TYPE);
      if (!canQueue || source?.issueId !== issueId || source.piece.section === section || id !== source.piece.id) return;
      event.preventDefault();
      endDrag();
      void queue({ mode: "move", pieceId: id, section: SECTION_TYPES[section] }, source.issueId);
    },
  });

  const dialog = (
    <dialog className="piece-generation-dialog" ref={dialogRef} aria-labelledby="piece-generation-title"
      onCancel={(event) => { event.preventDefault(); close(); }}>
      {move ? (
        <form onSubmit={submitMove}>
          <h2 id="piece-generation-title">Move and rewrite</h2>
          <p><strong>{move.piece.title}</strong></p>
          <label htmlFor="piece-generation-destination">Rewrite for</label>
          <select id="piece-generation-destination" name="destination" autoFocus required disabled={busy} defaultValue="">
            <option value="" disabled>Choose a section</option>
            {Object.entries(GENERATION_SECTIONS).filter(([section]) => section !== SECTION_TYPES[move.piece.section]).map(([section, label]) => (
              <option key={section} value={section}>{label}</option>
            ))}
          </select>
          <p>Bonnie archives the original once the rewrite is ready. Pieces with an editorial decision, review status, confidentiality clearance, or a place in the saved draft stay in place.</p>
          {error ? <p className="decision-error" role="alert">{error}</p> : null}
          <div className="piece-generation-actions">
            <button className="action" type="button" onClick={close} disabled={busy}>Cancel</button>
            <button className="action primary" type="submit" disabled={busy || !canQueue}>
              {busy ? "Queuing Bonnie…" : "Queue rewrite"}
            </button>
          </div>
        </form>
      ) : null}
    </dialog>
  );

  return {
    dialog,
    notice: move ? null : error ? <p className="decision-error" role="alert">{error}</p>
      : busy ? <p className="issue-generation-state" role="status">Queuing Bonnie…</p> : null,
    addOptions: (section: SectionKey) => void queue({ mode: "section", section: SECTION_TYPES[section] }, issueId),
    openMove,
    startDrag,
    endDrag,
    dropTarget,
    dropHandlers,
  };
}
