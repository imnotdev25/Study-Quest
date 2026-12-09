// Concept writing editor: Write / Split / Preview modes, Markdown + KaTeX math preview, quick math symbols,
// optional Feynman scaffold, voice typing, and XP/save status.
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { renderNoteMd } from "../lib/render";
import { confirmDialog } from "./Dialog";
import { VoiceTextarea } from "./VoiceTextarea";

const MATH_SYMBOLS = ["π", "θ", "γ", "α", "∇", "∑", "𝔼", "→"] as const;

const FEYNMAN_TEMPLATE = `**In one sentence:** 

**Intuition / analogy:** 

**How it works (math or steps):** 

**When it fails / pitfall:** `;

function fmtAgo(ms?: number) {
  if (!ms) return "";
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 45) return "Saved just now";
  if (s < 3600) return `Saved ${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `Saved ${Math.floor(s / 3600)}h ago`;
  return `Saved ${new Date(ms).toLocaleDateString()}`;
}

export function NoteEditor({
  value, onChange, macros, placeholder, rows = 6, xpGoal, updatedAt, feynmanTemplate = false,
}: {
  value: string; onChange: (v: string) => void; macros: Record<string, string>;
  placeholder?: string; rows?: number;
  xpGoal?: { chars: number; xp: number; awarded: boolean };
  updatedAt?: number; feynmanTemplate?: boolean;
}) {
  const [mode, setMode] = useState<"write" | "split" | "preview">("write");
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const previewHtml = useMemo(() => (mode === "write" ? "" : renderNoteMd(value, macros)), [value, macros, mode]);

  const wrap = (before: string, after = "", fallback = "") => {
    const el = ref.current;
    if (!el) {
      onChange(value + before + fallback + after);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const sel = value.slice(start, end) || fallback;
    const next = value.slice(0, start) + before + sel + after + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const cStart = start + before.length;
      const cEnd = cStart + sel.length;
      el.setSelectionRange(cStart, cEnd);
    });
  };

  const insertLinePrefix = (prefix: string) => {
    const el = ref.current;
    if (!el) { onChange((value ? value + "\n" : "") + prefix); return; }
    const start = el.selectionStart ?? value.length;
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const next = value.slice(0, lineStart) + prefix + value.slice(lineStart);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    if (k === "b") { e.preventDefault(); wrap("**", "**", "bold"); }
    else if (k === "i") { e.preventDefault(); wrap("*", "*", "italic"); }
    else if (k === "e") { e.preventDefault(); wrap("`", "`", "code"); }
    else if (k === "m") { e.preventDefault(); wrap("$", "$", "x"); }
  };

  const applyTemplate = async () => {
    if (!value.trim()) { onChange(FEYNMAN_TEMPLATE); return; }
    if (await confirmDialog("Insert Feynman template?", "It will be appended below what you already wrote.", { ok: "Append template" })) {
      onChange(`${value.trimEnd()}\n\n${FEYNMAN_TEMPLATE}`);
    }
  };

  const clearNote = async () => {
    if (!value) return;
    if (value.trim().length >= 20 && !(await confirmDialog("Clear this note?", "This deletes the text in this box.", { ok: "Clear", danger: true }))) return;
    onChange("");
  };

  const words = value.trim() ? value.trim().split(/\s+/).length : 0;
  const chars = value.length;
  const pct = xpGoal ? Math.min(100, Math.round((chars / xpGoal.chars) * 100)) : 0;

  return (
    <div className="note-studio">
      <div className="note-bar">
        <div className="seg small-seg">
          <button type="button" className={mode === "write" ? "on" : ""} onClick={() => setMode("write")}>✏️ Write</button>
          <button type="button" className={mode === "split" ? "on" : ""} onClick={() => setMode("split")}>▥ Split</button>
          <button type="button" className={mode === "preview" ? "on" : ""} onClick={() => setMode("preview")}>👁 Preview</button>
        </div>

        {mode !== "preview" && (
          <div className="note-tools" role="toolbar" aria-label="Formatting">
            <button type="button" title="Bold (Mod+B)" onClick={() => wrap("**", "**", "key idea")}><b>B</b></button>
            <button type="button" title="Italic (Mod+I)" onClick={() => wrap("*", "*", "emphasis")}><i>I</i></button>
            <button type="button" title="Inline code (Mod+E)" onClick={() => wrap("`", "`", "code")}><code>`c`</code></button>
            <button type="button" title="Bullet list" onClick={() => insertLinePrefix("- ")}>• List</button>
            <button type="button" title="Inline math (Mod+M)" onClick={() => wrap("$", "$", "V^\\pi(s)")}>$x$</button>
            <button type="button" title="Display math block" onClick={() => wrap("\n$$\n", "\n$$\n", "\\nabla_\\theta J(\\theta)")}>$$</button>
            <span className="note-syms">
              {MATH_SYMBOLS.map((sym) => (
                <button key={sym} type="button" title={`Insert ${sym}`} onClick={() => wrap(sym)}>{sym}</button>
              ))}
            </span>
          </div>
        )}

        <div className="note-actions">
          {feynmanTemplate && mode !== "preview" && (
            <button type="button" className="chip" onClick={applyTemplate} title="Insert Feynman structure">📋 Feynman template</button>
          )}
        </div>
      </div>

      <div className={`note-body ${mode}`}>
        {mode !== "preview" && (
          <VoiceTextarea
            textareaRef={ref}
            rows={rows}
            value={value}
            placeholder={placeholder}
            onKeyDown={onKeyDown}
            onChange={onChange}
          />
        )}
        {mode !== "write" && (
          <div className="note-preview prose">
            {value.trim()
              ? <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
              : <p className="muted small">Nothing written yet. Switch to Write or Split to start — supports Markdown and <code>$math$</code>.</p>}
          </div>
        )}
      </div>

      <div className="note-foot">
        <span className="muted small">{words} {words === 1 ? "word" : "words"} · {chars} chars</span>
        {xpGoal && (
          xpGoal.awarded
            ? <span className="note-xp done">✓ +{xpGoal.xp} XP earned</span>
            : <span className="note-xp">
                <span className="note-xp-bar"><i style={{ width: `${pct}%` }} /></span>
                <small className="muted">{chars}/{xpGoal.chars} chars for +{xpGoal.xp} XP</small>
              </span>
        )}
        <span className="grow" />
        {updatedAt && value.trim() && <span className="muted small">{fmtAgo(updatedAt)}</span>}
        {value.trim() && <button type="button" className="link small" onClick={clearNote}>Clear</button>}
      </div>
    </div>
  );
}
