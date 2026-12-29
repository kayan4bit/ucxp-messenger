"use client";

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — in-thread search (2026-12-30 wave).
//
// NEW FEATURE: Ctrl/Cmd+F inside a conversation opens this filter
// bar. It runs CLIENT-SIDE over the decrypted plaintext map — the
// server never learns the query (zero-knowledge by construction).
// Only messages whose decrypted text matches are shown while a
// query is active, with a live match count. Esc or ✕ clears.
// ─────────────────────────────────────────────────────────────

import * as React from "react";
import { Search, X } from "lucide-react";

export interface ThreadSearchBarProps {
  query: string;
  onQuery: (q: string) => void;
  onClose: () => void;
  matchCount: number;
  total: number;
  labels: {
    placeholder: string;
    matches: (found: number, total: number) => string;
    clear: string;
  };
}

export function ThreadSearchBar({
  query,
  onQuery,
  onClose,
  matchCount,
  total,
  labels,
}: ThreadSearchBarProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    // Ctrl/Cmd+F opens the filter (browsers' native find would search
    // raw DOM — useless on ciphertext bubbles).
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === "input" || tag === "textarea") {
          // let the composer/browser handle it while typing
          if (target !== inputRef.current) return;
        }
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      } else if (e.key === "Escape") {
        if (document.activeElement === inputRef.current) {
          (document.activeElement as HTMLElement).blur();
        }
        onQuery("");
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onQuery, onClose]);

  return (
    <div className="ucxp-thread-search" role="search">
      <Search strokeWidth={2.1} style={{ width: 14, height: 14, flexShrink: 0 }} />
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder={labels.placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-label={labels.placeholder}
        style={{
          border: 0,
          outline: "none",
          background: "transparent",
          flex: 1,
          minWidth: 0,
          fontSize: 13,
          color: "inherit",
        }}
      />
      {query ? (
        <>
          <span
            style={{
              fontSize: 11.5,
              color: "var(--muted)",
              fontVariantNumeric: "tabular-nums",
              whiteSpace: "nowrap",
            }}
          >
            {labels.matches(matchCount, total)}
          </span>
          <button
            type="button"
            aria-label={labels.clear}
            title={labels.clear}
            onClick={() => {
              onQuery("");
              onClose();
            }}
            style={{
              border: 0,
              background: "none",
              padding: 2,
              cursor: "pointer",
              color: "var(--muted)",
              display: "flex",
              flexShrink: 0,
            }}
          >
            <X strokeWidth={2.3} style={{ width: 13, height: 13 }} />
          </button>
        </>
      ) : null}
    </div>
  );
}
