// A textarea with a 🎙 button. Uses the WebKit speech recognizer when the webview has one; otherwise it focuses
// the field and points to OS dictation (🌐 twice on macOS, Win + H on Windows).
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { toast } from "../lib/store";
import { DICTATION, OS } from "../lib/platform";

type Rec = {
  continuous: boolean; interimResults: boolean; lang: string; start(): void; stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
};

const Recognizer = (window as unknown as { webkitSpeechRecognition?: new () => Rec; SpeechRecognition?: new () => Rec })
  .SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => Rec }).webkitSpeechRecognition;

export function VoiceTextarea({
  value, onChange, rows = 3, placeholder, className, textareaRef, onKeyDown, autoGrow = true, maxHeight = 1200,
}: {
  value: string; onChange: (v: string) => void; rows?: number; placeholder?: string;
  className?: string; textareaRef?: RefObject<HTMLTextAreaElement | null>;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void; autoGrow?: boolean; maxHeight?: number;
}) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const rec = useRef<Rec | null>(null);
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const area = textareaRef ?? localRef;
  const latest = useRef(value);
  latest.current = value;
  const lastAutoH = useRef(0);
  const userMinH = useRef(0);

  useEffect(() => () => { rec.current?.stop(); rec.current = null; }, []);

  const fitHeight = useCallback(() => {
    const el = area.current;
    if (!autoGrow || !el) return;
    const lineH = 23;
    const baseMin = rows * lineH + 18;
    // Preserve any taller height the user dragged manually via the resize handle.
    if (lastAutoH.current && el.offsetHeight > lastAutoH.current + 4) {
      userMinH.current = Math.max(userMinH.current, el.offsetHeight);
    }
    el.style.height = "auto";
    const target = Math.max(baseMin, userMinH.current, Math.min(maxHeight, el.scrollHeight + 2));
    el.style.height = `${target}px`;
    lastAutoH.current = target;
  }, [area, autoGrow, maxHeight, rows]);

  useEffect(() => {
    fitHeight();
    const id = requestAnimationFrame(fitHeight);
    return () => cancelAnimationFrame(id);
  }, [value, fitHeight]);

  // Refit height when width changes (e.g. toggling Write ↔ Split mode wraps lines differently).
  useEffect(() => {
    const el = area.current;
    if (!autoGrow || !el || typeof ResizeObserver === "undefined") return;
    let lastW = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastW) {
        lastW = el.clientWidth;
        fitHeight();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [area, autoGrow, fitHeight]);

  const toggle = () => {
    if (listening) { rec.current?.stop(); return; }
    if (!Recognizer) {
      area.current?.focus();
      toast({ kind: "info", ...DICTATION });
      return;
    }
    const r = new Recognizer();
    r.continuous = true; r.interimResults = true; r.lang = navigator.language || "en-US";
    r.onresult = (e) => {
      let finalText = "", live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript; else live += res[0].transcript;
      }
      if (finalText) {
        const cur = latest.current;
        onChange((cur && !/\s$/.test(cur) ? cur + " " : cur) + finalText.trim());
      }
      setInterim(live);
    };
    r.onerror = (e) => {
      setListening(false);
      setInterim("");
      rec.current = null;
      if (e.error === "aborted" || e.error === "no-speech") return;
      toast({
        kind: e.error === "not-allowed" || e.error === "service-not-allowed" ? "info" : "error",
        title: "🎙 Voice typing unavailable",
        body: e.error === "not-allowed"
          ? `Microphone access was denied. ${DICTATION.body}`
          : `${e.error}. ${DICTATION.body}`,
      });
    };
    r.onend = () => { setListening(false); setInterim(""); rec.current = null; };
    rec.current = r;
    try { r.start(); setListening(true); }
    catch {
      rec.current = null;
      setListening(false);
      area.current?.focus();
      toast({ kind: "info", ...DICTATION });
    }
  };

  return (
    <div className={`voice-box ${className ?? ""}`}>
      <textarea
        ref={area}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onKeyDown={onKeyDown}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className={`mic ${listening ? "on" : ""}`}
        onClick={toggle}
        title={listening ? "Stop voice typing" : OS === "mac" ? "Voice typing (or press 🌐 twice for Dictation)" : OS === "windows" ? "Voice typing (or press Win + H)" : "Voice typing"}
      >
        {listening ? "⏹" : "🎙"}
      </button>
      {listening && <div className="voice-live">🔴 Listening… {interim && <i>{interim}</i>}</div>}
    </div>
  );
}
