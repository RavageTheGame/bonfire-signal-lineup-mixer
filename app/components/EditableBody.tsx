"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { normalizeEditorHtml } from "@/lib/html-notion";
import { containsPullQuote, optionSupportsPullQuote, withPullQuote } from "@/lib/pull-quote";
import { canonicalBodyOption } from "@/lib/body-option";

export type OptionBody = {
  label: string;
  bodyHtml: string;
};

export type SavedDraft = {
  bodyHtml: string;
  hasBody: boolean;
  optionBodies: OptionBody[];
  options: string[];
  pullQuote?: string;
};

type SaveResponse = SavedDraft & { sectionLabel?: string | null; createdSection?: boolean };

type EditableBodyProps = {
  pieceId: string;
  bodyHtml: string;
  pullQuote?: string;
  optionBodies?: OptionBody[];
  fieldMode?: boolean;
  canEdit: boolean;
  onEditingChange?: (pieceId: string, editing: boolean) => void;
  onCanonicalOptionChange?: (pieceId: string, isCanonical: boolean) => void;
  onSaved: (next: SavedDraft) => void;
  onFlash: (message: string) => void;
};

function shortLabel(label: string): string {
  if (/^draft body$/i.test(label)) return "Draft";
  const opt = label.match(/^option\s+(.+)$/i);
  if (opt) return `Option ${opt[1]}`;
  return label;
}

function defaultLabel(optionBodies: OptionBody[], fallbackHtml: string): string {
  if (!optionBodies.length) return "Draft";
  const canonical = canonicalBodyOption(optionBodies);
  if (canonical) return canonical.label;
  if (fallbackHtml.trim() && optionBodies[0]) return optionBodies[0].label;
  return optionBodies[0]?.label || "Draft";
}

/**
 * Email-preview body with optional Option 1 / Option 2 toggle and Notion save.
 */
export function EditableBody({
  pieceId,
  bodyHtml,
  optionBodies = [],
  fieldMode = false,
  pullQuote,
  canEdit,
  onEditingChange,
  onCanonicalOptionChange,
  onSaved,
  onFlash,
}: EditableBodyProps) {
  const resolvedOptions = useMemo(() => {
    if (optionBodies.length) return optionBodies;
    if (bodyHtml?.trim()) return [{ label: "Draft", bodyHtml }];
    return [] as OptionBody[];
  }, [optionBodies, bodyHtml]);

  const [selectedLabel, setSelectedLabel] = useState(() =>
    defaultLabel(resolvedOptions, bodyHtml),
  );
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [draftQuote, setDraftQuote] = useState("");
  const calloutId = useId();
  const editorRef = useRef<HTMLDivElement | null>(null);
  const originalBody = useRef("");
  const originalQuote = useRef("");

  useEffect(() => {
    onEditingChange?.(pieceId, editing);
    return () => onEditingChange?.(pieceId, false);
  }, [editing, onEditingChange, pieceId]);

  useEffect(() => {
    // Keep selection valid when pieces refresh
    if (!resolvedOptions.some((o) => o.label === selectedLabel)) {
      setSelectedLabel(defaultLabel(resolvedOptions, bodyHtml));
    }
  }, [resolvedOptions, selectedLabel, bodyHtml]);

  const active =
    resolvedOptions.find((o) => o.label === selectedLabel) ||
    resolvedOptions[0] ||
    null;
  const activeHtml = active?.bodyHtml || "";
  const activeLabel = active?.label;
  const canonicalLabel = canonicalBodyOption(resolvedOptions)?.label;
  useEffect(() => {
    // A save response may contain the edited option's HTML; the canonical section stays unchanged.
    onCanonicalOptionChange?.(pieceId, activeLabel === canonicalLabel);
    return () => onCanonicalOptionChange?.(pieceId, true);
  }, [activeLabel, canonicalLabel, onCanonicalOptionChange, pieceId]);
  const showToggle = resolvedOptions.length > 1;
  const canEditCallout = pullQuote !== undefined && optionSupportsPullQuote(activeLabel, resolvedOptions.length);
  const previewHtml = withPullQuote(activeHtml, pullQuote, active?.label || "", resolvedOptions.length);

  useEffect(() => {
    if (!editing || !editorRef.current) return;
    editorRef.current.innerHTML = activeHtml?.trim() ? activeHtml : "<p><br></p>";
    originalBody.current = normalizeEditorHtml(editorRef.current.innerHTML);
    editorRef.current.focus();
    // Seed when entering edit mode or switching options while editing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, selectedLabel]);

  const startEdit = () => {
    if (!canEdit) {
      onFlash("Connect Notion to edit draft bodies.");
      return;
    }
    setError("");
    originalQuote.current = pullQuote?.trim() ?? "";
    setDraftQuote(originalQuote.current);
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
    setError("");
  };

  const selectOption = (label: string) => {
    if (editing && label !== selectedLabel) {
      // Don't silently discard edits
      const ok = window.confirm("Switch options and discard unsaved edits?");
      if (!ok) return;
      setEditing(false);
      setError("");
    }
    setSelectedLabel(label);
  };

  const save = async () => {
    if (!canEdit || saving) return;
    const html = normalizeEditorHtml(editorRef.current?.innerHTML || "");
    const sectionLabel = active?.label || selectedLabel || null;
    const bodyChanged = html !== originalBody.current;
    const quote = draftQuote.trim();
    const quoteChanged = canEditCallout && quote !== originalQuote.current;
    if (!bodyChanged && !quoteChanged) {
      cancel();
      return;
    }
    if (quoteChanged && quote && !containsPullQuote(html, quote)) {
      setError("Use an exact excerpt from the current draft for the callout.");
      return;
    }

    const applySavedContent = (saved: SaveResponse) => {
      onSaved({ bodyHtml: saved.bodyHtml, hasBody: saved.hasBody,
        optionBodies: saved.optionBodies, options: saved.options,
        ...(typeof saved.pullQuote === "string" && { pullQuote: saved.pullQuote }) });
      if (saved.sectionLabel) setSelectedLabel(saved.sectionLabel);
    };

    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/pieces/${encodeURIComponent(pieceId)}/body`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sectionLabel,
          ...(bodyChanged && { bodyHtml: html }),
          ...(quoteChanged && { pullQuote: { text: quote, previousText: originalQuote.current } }) }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload.savedContent) {
          originalBody.current = html;
          originalQuote.current = payload.savedContent.pullQuote;
          applySavedContent(payload.savedContent);
        }
        throw new Error(payload.error || `Save failed (${res.status})`);
      }
      applySavedContent(payload);
      setEditing(false);
      onFlash(
        quoteChanged ? (bodyChanged ? "Saved draft and callout to Notion" : "Saved callout to Notion")
        : payload.createdSection
          ? "Saved — created Draft body in Notion"
          : `Saved ${shortLabel(payload.sectionLabel || sectionLabel || "body")} to Notion`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Save failed";
      setError(message);
      onFlash(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`body-edit${editing ? " is-editing" : ""}`}>
      {showToggle ? (
        <div className="option-toggle" role="tablist" aria-label="Draft options">
          {resolvedOptions.map((opt) => {
            const selected = opt.label === selectedLabel;
            return (
              <button
                key={opt.label}
                type="button"
                role="tab"
                aria-selected={selected}
                disabled={saving}
                className={`option-toggle__btn${selected ? " is-on" : ""}`}
                onClick={() => selectOption(opt.label)}
              >
                {shortLabel(opt.label)}
                {!opt.bodyHtml.trim() ? <span className="option-toggle__empty"> · empty</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {editing ? (
        <>
          <div
            ref={editorRef}
            className={`body-copy body-editor ${fieldMode ? "field" : ""}`}
            contentEditable={!saving}
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label={`Edit ${shortLabel(selectedLabel)}`}
          />
          {canEditCallout ? (
            <div className="body-edit__callout">
              <label htmlFor={calloutId}>Callout</label>
              <textarea id={calloutId} aria-describedby={`${calloutId}-hint`} value={draftQuote} rows={2} maxLength={2000}
                onChange={(event) => setDraftQuote(event.target.value)} disabled={saving} />
              <span id={`${calloutId}-hint`}>Use an excerpt from the draft. Clear the field to remove the callout.</span>
            </div>
          ) : null}
        </>
      ) : activeHtml.trim() ? (
        <div
          className={`body-copy ${fieldMode ? "field" : ""}`}
          dangerouslySetInnerHTML={{ __html: previewHtml }}
        />
      ) : (
        <div className="placeholder">
          {showToggle
            ? `${shortLabel(selectedLabel)} has no draft copy yet.`
            : "Draft body is not on this Piece page yet. Title and byline still preview as they would in the issue."}
        </div>
      )}

      <div className="body-edit__bar">
        {editing ? (
          <>
            <button
              type="button"
              className="body-edit__btn primary"
              disabled={saving}
              onClick={() => void save()}
            >
              {saving ? "Saving…" : "Save to Notion"}
            </button>
            <button type="button" className="body-edit__btn" disabled={saving} onClick={cancel}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="body-edit__btn" disabled={!canEdit} onClick={startEdit}>
            {activeHtml.trim()
              ? showToggle
                ? `Edit ${shortLabel(selectedLabel)}`
                : "Edit body"
              : showToggle
                ? `Add ${shortLabel(selectedLabel)}`
                : "Add draft body"}
          </button>
        )}
        {error ? <span className="body-edit__err" role="alert">{error}</span> : null}
      </div>
    </div>
  );
}
