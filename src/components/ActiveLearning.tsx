// Active-learning tools around a lesson. Before reading: rate confidence, guess first.
// After: Feynman explanation (Markdown + KaTeX + key-term check + optional AI accuracy check),
// multi-topic connections, multi-item muddy checklist, lesson highlights, and confidence delta.
import { useMemo, useState } from "react";
import type { Data, Topic } from "../lib/data";
import { renderNoteMd } from "../lib/render";
import { awardOnce, getConnections, getMuddyItems, setState, uid, useStore } from "../lib/store";
import { extractKeyTerms, matchesTerm } from "../lib/terms";
import { call, inTauri } from "../lib/tauri";
import { go } from "../App";
import { NoteEditor } from "./NoteEditor";
import { VoiceTextarea } from "./VoiceTextarea";

const FACES = ["😶", "😕", "🙂", "😊", "😎"];

function Confidence({ id, which }: { id: string; which: "before" | "after" }) {
  const s = useStore();
  const v = s.conf[id]?.[which];
  const set = (n: number) => {
    setState((x) => ({ ...x, conf: { ...x.conf, [id]: { ...x.conf[id], [which]: n } } }));
    awardOnce(`conf-${which}:${id}`, 2, which === "before" ? "Rated what you already know" : "Re-rated your confidence");
  };
  return (
    <div className="conf">
      {FACES.map((f, i) => (
        <button key={i} className={v === i + 1 ? "on" : ""} onClick={() => set(i + 1)} title={`${i + 1}/5`}>{f}</button>
      ))}
    </div>
  );
}

/** Shown above the lesson. */
export function WarmUp({ t }: { t: Topic }) {
  const s = useStore();
  const [open, setOpen] = useState(!s.guesses[t.id] && !s.done[t.id]);
  const guess = s.guesses[t.id] ?? "";
  const prompts = t.heads.filter((h) => !/retrieval|answers|exercise|checks?|hints|solutions/i.test(h)).slice(0, 3);
  if (!open) {
    return (
      <button className="warmup-closed" onClick={() => setOpen(true)}>
        🔮 Warm-up {guess ? "· your guess saved" : "· predict before you read"}
      </button>
    );
  }
  return (
    <section className="card warmup">
      <div className="row">
        <h3 className="grow">🔮 Warm-up: predict before you read</h3>
        {guess.trim() && <span className="pill-soft">✓ Saved</span>}
        <button onClick={() => setOpen(false)}>Hide</button>
      </div>
      <p className="muted small">Guessing first, even wrongly, makes the real answer stick better. You'll compare at the end.</p>
      <div className="row"><span className="small">How well do you know this already?</span><Confidence id={t.id} which="before" /></div>
      {prompts.length > 0 && (
        <ul className="small muted">{prompts.map((p) => <li key={p}>{p}?</li>)}</ul>
      )}
      <VoiceTextarea
        rows={3}
        value={guess}
        placeholder={`What do you think “${t.title.slice(0, 60)}” is about? How might it work?`}
        onChange={(v) => {
          setState((x) => ({ ...x, guesses: { ...x.guesses, [t.id]: v }, noteUpdated: { ...x.noteUpdated, [t.id]: Date.now() } }));
          if (v.trim().length >= 40) awardOnce(`guess:${t.id}`, 5, "Made a prediction before reading");
        }}
      />
      <div className="row small muted" style={{ marginTop: 4 }}>
        <span>{guess.trim().length}/40 chars for +5 XP</span>
        {s.awarded?.[`guess:${t.id}`] && <span className="note-xp done">✓ +5 XP earned</span>}
      </div>
    </section>
  );
}

function lessonExcerpt(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("pre, figure, script, style").forEach((el) => el.remove());
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 6000);
}

export type WritingTab = "explain" | "connect" | "muddy" | "highlights" | "confidence";

/** Shown below the lesson (and reused in the Notes view and side-by-side drawer). */
export function AfterRead({
  t, data, html, showAllNotesLink = true, compact = false,
}: {
  t: Topic; data: Data; html: string; showAllNotesLink?: boolean; compact?: boolean;
}) {
  const s = useStore();
  const [tab, setTab] = useState<WritingTab>("explain");
  const [showTerms, setShowTerms] = useState(false);
  const [linkQuery, setLinkQuery] = useState("");
  const [newConnTo, setNewConnTo] = useState("");
  const [newConnText, setNewConnText] = useState("");
  const [newMuddyText, setNewMuddyText] = useState("");
  const [aiFeedback, setAiFeedback] = useState("");
  const [aiError, setAiError] = useState("");
  const [aiBusy, setAiBusy] = useState(false);

  const id = t.id;
  const terms = useMemo(() => extractKeyTerms(html), [html]);
  const note = s.notes[id] ?? "";
  const covered = useMemo(() => terms.filter((w) => matchesTerm(note, w)), [terms, note]);

  const pos = data.order.indexOf(id);
  const recentSameBook = useMemo(
    () => data.order.slice(0, pos).filter((x) => x.split(":")[0] === id.split(":")[0] && (s.done[x] || s.visited[x])).slice(-8).reverse(),
    [data.order, pos, id, s.done, s.visited],
  );

  const connections = useMemo(() => getConnections(s, id), [s, id]);
  const muddies = useMemo(() => getMuddyItems(s, id), [s, id]);
  const highlights = s.highlights?.[id] ?? [];
  const effectiveConnTo = newConnTo || recentSameBook[0] || "";

  const filteredTopics = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    return data.order
      .filter((tid) => tid !== id)
      .map((tid) => data.topics.get(tid)!)
      .filter((tp) => !q || `${tp.title} ${tp.part}`.toLowerCase().includes(q));
  }, [data, id, linkQuery]);

  const addConnection = () => {
    if (!newConnText.trim() && !effectiveConnTo) return;
    const item = { id: uid(), to: effectiveConnTo, text: newConnText.trim(), at: Date.now() };
    setState((x) => ({
      ...x,
      connections: { ...x.connections, [id]: [...(x.connections?.[id] ?? []), item] },
      noteUpdated: { ...x.noteUpdated, [id]: Date.now() },
    }));
    if (item.text.length >= 50) awardOnce(`link:${id}`, 8, "Connected two topics");
    setNewConnText("");
  };

  const removeConnection = (cid: string) => {
    setState((x) => {
      if (cid === "legacy") {
        const nextLinks = { ...x.links };
        const nextTargets = { ...x.linkTargets };
        delete nextLinks[id];
        delete nextTargets[id];
        return { ...x, links: nextLinks, linkTargets: nextTargets, noteUpdated: { ...x.noteUpdated, [id]: Date.now() } };
      }
      const rest = (x.connections?.[id] ?? []).filter((c) => c.id !== cid);
      const next = { ...x.connections };
      if (rest.length) next[id] = rest; else delete next[id];
      return { ...x, connections: next, noteUpdated: { ...x.noteUpdated, [id]: Date.now() } };
    });
  };

  const addMuddy = () => {
    const txt = newMuddyText.trim();
    if (!txt) return;
    const item = { id: uid(), text: txt, at: Date.now(), resolved: false };
    setState((x) => ({
      ...x,
      muddyList: { ...x.muddyList, [id]: [...(x.muddyList?.[id] ?? []), item] },
      noteUpdated: { ...x.noteUpdated, [id]: Date.now() },
    }));
    if (txt.length >= 20) awardOnce(`muddy:${id}`, 4, "Named what's unclear (that's the hard part)");
    setNewMuddyText("");
  };

  const toggleMuddy = (mid: string) => {
    setState((x) => {
      if (mid === "legacy") {
        const cur = x.muddy[id];
        if (!cur) return x;
        const resolved = !cur.resolved;
        if (resolved) awardOnce(`resolved:${id}`, 10, "Cleared up a muddy point");
        return { ...x, muddy: { ...x.muddy, [id]: { ...cur, resolved } } };
      }
      const nextList = (x.muddyList?.[id] ?? []).map((m) => (m.id === mid ? { ...m, resolved: !m.resolved } : m));
      if (nextList.some((m) => m.id === mid && m.resolved)) awardOnce(`resolved:${id}`, 10, "Cleared up a muddy point");
      return { ...x, muddyList: { ...x.muddyList, [id]: nextList } };
    });
  };

  const removeMuddy = (mid: string) => {
    setState((x) => {
      if (mid === "legacy") {
        const next = { ...x.muddy };
        delete next[id];
        return { ...x, muddy: next };
      }
      const rest = (x.muddyList?.[id] ?? []).filter((m) => m.id !== mid);
      const next = { ...x.muddyList };
      if (rest.length) next[id] = rest; else delete next[id];
      return { ...x, muddyList: next };
    });
  };

  const removeHighlight = (hid: string) => {
    setState((x) => {
      const rest = (x.highlights?.[id] ?? []).filter((h) => h.id !== hid);
      const next = { ...x.highlights };
      if (rest.length) next[id] = rest; else delete next[id];
      return { ...x, highlights: next };
    });
  };

  const checkWithAi = async () => {
    if (aiBusy) return;
    if (!inTauri()) {
      setAiError("AI check uses the desktop app so your endpoint & key stay local without browser CORS limits.");
      return;
    }
    const ai = s.settings.ai;
    if (!ai?.baseUrl?.trim() || !ai?.model?.trim()) {
      setAiError("Configure an Anthropic or OpenAI-compatible endpoint in Settings → AI Feedback first.");
      return;
    }
    if (note.trim().length < 20) {
      setAiError("Write at least a couple sentences first, then check your explanation.");
      return;
    }
    setAiBusy(true); setAiError("");
    try {
      const excerpt = lessonExcerpt(html);
      const res = await call<string>("ai_complete", {
        kind: ai.kind,
        baseUrl: ai.baseUrl,
        model: ai.model,
        apiKey: ai.apiKey ?? "",
        system: "You are a concise, accurate technical tutor checking a student's Feynman-style explanation against a lesson excerpt. Use Markdown and $math$ when helpful.",
        prompt: [
          `Topic: ${t.title}`,
          ``,
          `Lesson excerpt:`,
          excerpt,
          ``,
          `Student's explanation:`,
          note,
          ``,
          `Reply with four short bullet sections:`,
          `**What you nailed** (specific accurate points)`,
          `**Missing or imprecise** (key ideas or conditions left out)`,
          `**Misconceptions to fix** (only if something is wrong; otherwise say "None spotted")`,
          `**Follow-up check** (one crisp question to test deeper understanding)`,
        ].join("\n"),
      });
      setAiFeedback(res);
      awardOnce(`aicheck:${id}`, 5, "Checked explanation with AI tutor");
    } catch (e) {
      setAiError(String(e));
    } finally {
      setAiBusy(false);
    }
  };

  const openMuddyCount = muddies.filter((m) => !m.resolved).length;
  const tabs: [WritingTab, string][] = [
    ["explain", `✍️ Explain${note.trim() ? " ✓" : ""}`],
    ["connect", `🔗 Connect${connections.length ? ` (${connections.length})` : ""}`],
    ["muddy", `🌫️ Unclear${muddies.length ? ` (${openMuddyCount}/${muddies.length})` : ""}`],
    ["highlights", `🖍️ Highlights${highlights.length ? ` (${highlights.length})` : ""}`],
    ["confidence", "📈 Confidence"],
  ];

  const aiHtml = useMemo(() => (aiFeedback ? renderNoteMd(aiFeedback, data.macros) : ""), [aiFeedback, data.macros]);

  return (
    <section className={`card after ${compact ? "after-compact" : ""}`} id={compact ? undefined : "make-it-stick"}>
      <div className="row">
        <h3 className="grow">🧠 Make it stick</h3>
        {showAllNotesLink && (
          <button type="button" className="chip" onClick={() => go({ v: "notes", id })}>📓 All notes</button>
        )}
      </div>
      <div className="seg tabs">
        {tabs.map(([k, l]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === "explain" && <>
        <p className="muted small">
          Explain this concept in your own words without peeking. Supports Markdown and <code>$math$</code>.
        </p>
        <NoteEditor
          rows={compact ? 8 : 10}
          value={note}
          macros={data.macros}
          feynmanTemplate
          updatedAt={s.noteUpdated?.[id]}
          xpGoal={{ chars: 80, xp: 10, awarded: !!s.awarded?.[`explain:${id}`] }}
          placeholder="In plain words, the core idea is… (supports **bold**, `code`, $math$, or 🎙 voice)"
          onChange={(v) => {
            setState((x) => ({ ...x, notes: { ...x.notes, [id]: v }, noteUpdated: { ...x.noteUpdated, [id]: Date.now() } }));
            if (v.trim().length >= 80) awardOnce(`explain:${id}`, 10, "Explained it in your own words");
          }}
        />
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" onClick={checkWithAi} disabled={aiBusy} title={`Using ${s.settings.ai?.name || s.settings.ai?.model || "AI"}`}>
            {aiBusy ? "✨ Checking…" : "✨ Check my explanation"}
          </button>
          <span className="muted small grow">
            {s.settings.ai?.model ? `${s.settings.ai.name || s.settings.ai.kind}: ${s.settings.ai.model}` : "No AI provider set"}
          </span>
          <button type="button" className="link small" onClick={() => go({ v: "settings" })}>Configure AI ↗</button>
        </div>
        {aiError && <div className="warn small">{aiError}</div>}
        {aiFeedback && (
          <div className="ai-feedback prose">
            <div className="row" style={{ marginBottom: 6 }}>
              <b className="grow">✨ AI Feedback</b>
              <button type="button" className="link small" onClick={() => setAiFeedback("")}>Dismiss</button>
            </div>
            <div dangerouslySetInnerHTML={{ __html: aiHtml }} />
          </div>
        )}
        {terms.length > 0 && (
          <div className="terms-wrap">
            {note.length < 20 && !showTerms ? (
              <button type="button" className="link small" onClick={() => setShowTerms(true)}>
                🎯 Peek {terms.length} key concepts to include
              </button>
            ) : (
              <div className="terms">
                <small className="muted">Key concepts ({covered.length}/{terms.length}):</small>
                {terms.map((w) => (
                  <span key={w} className={covered.includes(w) ? "term hit" : "term"}>
                    {covered.includes(w) ? "✓ " : ""}{w}
                  </span>
                ))}
                {note.length < 20 && (
                  <button type="button" className="link small" onClick={() => setShowTerms(false)}>Hide</button>
                )}
              </div>
            )}
          </div>
        )}
        {s.guesses[id] && (
          <details className="compare">
            <summary>🔮 Compare with your prediction before reading</summary>
            <p>{s.guesses[id]}</p>
            <p className="muted small">What did you get right? What surprised you? That surprise is where learning sticks.</p>
          </details>
        )}
      </>}

      {tab === "connect" && <>
        <p className="muted small">Link this concept to one or more related topics — even across books. Connections also build your Knowledge Graph.</p>
        {connections.length > 0 && (
          <div className="conn-list">
            {connections.map((c) => {
              const target = c.to ? data.topics.get(c.to) : undefined;
              return (
                <div key={c.id} className="conn-card">
                  <div className="row">
                    {target ? (
                      <button type="button" className="chip" onClick={() => go({ v: "topic", id: target.id })}>
                        🔗 {target.title} ↗
                      </button>
                    ) : <span className="small muted">🔗 General connection</span>}
                    <span className="grow" />
                    <button type="button" className="link small danger" onClick={() => removeConnection(c.id)}>✕</button>
                  </div>
                  {c.text.trim() && (
                    <div className="prose small" style={{ marginTop: 6 }} dangerouslySetInnerHTML={{ __html: renderNoteMd(c.text, data.macros) }} />
                  )}
                </div>
              );
            })}
          </div>
        )}
        <div className="connect-picker">
          <input
            type="search"
            value={linkQuery}
            placeholder="Filter topics to link…"
            onChange={(e) => setLinkQuery(e.target.value)}
          />
          <select value={effectiveConnTo} onChange={(e) => setNewConnTo(e.target.value)}>
            {!effectiveConnTo && <option value="">Choose a topic to connect…</option>}
            {recentSameBook.length > 0 && !linkQuery.trim() && (
              <optgroup label="Recently studied in this book">
                {recentSameBook.map((x) => <option key={`rec-${x}`} value={x}>{data.topics.get(x)!.title}</option>)}
              </optgroup>
            )}
            {data.books.map((b) => {
              const items = filteredTopics.filter((tp) => tp.book === b.id);
              if (!items.length) return null;
              return (
                <optgroup key={b.id} label={`${b.icon} ${b.title}`}>
                  {items.map((tp) => <option key={tp.id} value={tp.id}>{tp.title}</option>)}
                </optgroup>
              );
            })}
          </select>
        </div>
        <NoteEditor
          rows={4}
          value={newConnText}
          macros={data.macros}
          placeholder="How does this relate, and where does it differ?"
          onChange={setNewConnText}
        />
        <div className="row" style={{ marginTop: 6 }}>
          <button type="button" className="primary" onClick={addConnection} disabled={!newConnText.trim() && !effectiveConnTo}>
            + Add connection
          </button>
        </div>
      </>}

      {tab === "muddy" && <>
        <p className="muted small">Track specific questions or points of confusion. Open items stay on your Dashboard and Review queue until resolved.</p>
        {muddies.length > 0 && (
          <div className="muddy-list">
            {muddies.map((m) => (
              <div key={m.id} className={`muddy-item ${m.resolved ? "resolved" : ""}`}>
                <button type="button" className="chip" onClick={() => toggleMuddy(m.id)} title={m.resolved ? "Re-open" : "Mark clear"}>
                  {m.resolved ? "✅" : "❓"}
                </button>
                <div className="grow prose small" dangerouslySetInnerHTML={{ __html: renderNoteMd(m.text, data.macros) }} />
                <button type="button" className="link small danger" onClick={() => removeMuddy(m.id)}>✕</button>
              </div>
            ))}
          </div>
        )}
        <NoteEditor
          rows={3}
          value={newMuddyText}
          macros={data.macros}
          placeholder="Add a muddy question… e.g. Why doesn't importance sampling blow up here?"
          onChange={setNewMuddyText}
        />
        <div className="row" style={{ marginTop: 6 }}>
          <button type="button" className="primary" onClick={addMuddy} disabled={!newMuddyText.trim()}>
            + Add unclear point
          </button>
        </div>
      </>}

      {tab === "highlights" && <>
        <p className="muted small">Select any text in the lesson to highlight it, quote it into your notes, or flag it as unclear.</p>
        {!highlights.length ? (
          <p className="muted small">No highlights in this lesson yet. Highlight text while reading to save key quotes here.</p>
        ) : (
          <div className="hl-list">
            {highlights.map((h) => (
              <div key={h.id} className="hl-card">
                <blockquote>{h.text}</blockquote>
                <div className="row small">
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      const quote = `> ${h.text.trim().replace(/\n+/g, "\n> ")}`;
                      setState((x) => ({
                        ...x,
                        notes: { ...x.notes, [id]: x.notes[id]?.trim() ? `${x.notes[id].trimEnd()}\n\n${quote}\n\n` : `${quote}\n\n` },
                        noteUpdated: { ...x.noteUpdated, [id]: Date.now() },
                      }));
                      setTab("explain");
                    }}
                  >
                    ✍️ Quote into explanation
                  </button>
                  <span className="grow muted">{new Date(h.at).toLocaleDateString()}</span>
                  <button type="button" className="link small danger" onClick={() => removeHighlight(h.id)}>✕</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </>}

      {tab === "confidence" && <>
        <p className="muted small">How well could you explain this now, without notes?</p>
        <Confidence id={id} which="after" />
        {s.conf[id]?.before && s.conf[id]?.after && (
          <p className="small">Before {FACES[s.conf[id].before! - 1]} → after {FACES[s.conf[id].after! - 1]}
            {s.conf[id].after! - s.conf[id].before! > 0 ? " · nice jump!" : s.conf[id].after! <= 2 ? " · flag what's unclear and come back tomorrow." : ""}</p>
        )}
      </>}
    </section>
  );
}
