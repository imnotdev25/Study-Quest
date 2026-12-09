// Active-learning tools around a lesson. Before reading: rate confidence, guess first.
// After: Feynman explanation (Markdown + KaTeX + key-term check), cross-topic connections,
// muddy-point tracking, and confidence delta.
import { useMemo, useState } from "react";
import type { Data, Topic } from "../lib/data";
import { awardOnce, setState, useStore } from "../lib/store";
import { extractKeyTerms, matchesTerm } from "../lib/terms";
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

export type WritingTab = "explain" | "connect" | "muddy" | "confidence";

/** Shown below the lesson (and reused in the Notes view). */
export function AfterRead({
  t, data, html, showAllNotesLink = true,
}: {
  t: Topic; data: Data; html: string; showAllNotesLink?: boolean;
}) {
  const s = useStore();
  const [tab, setTab] = useState<WritingTab>("explain");
  const [showTerms, setShowTerms] = useState(false);
  const [linkQuery, setLinkQuery] = useState("");
  const id = t.id;

  const terms = useMemo(() => extractKeyTerms(html), [html]);
  const note = s.notes[id] ?? "";
  const covered = useMemo(() => terms.filter((w) => matchesTerm(note, w)), [terms, note]);

  const pos = data.order.indexOf(id);
  const recentSameBook = useMemo(
    () => data.order.slice(0, pos).filter((x) => x.split(":")[0] === id.split(":")[0] && (s.done[x] || s.visited[x])).slice(-8).reverse(),
    [data.order, pos, id, s.done, s.visited],
  );

  const savedTarget = s.linkTargets?.[id] ?? "";
  const targetId = savedTarget && data.topics.has(savedTarget) ? savedTarget : (recentSameBook[0] ?? "");
  const targetTopic = targetId ? data.topics.get(targetId) : undefined;

  const filteredTopics = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    return data.order
      .filter((tid) => tid !== id)
      .map((tid) => data.topics.get(tid)!)
      .filter((tp) => !q || `${tp.title} ${tp.part}`.toLowerCase().includes(q));
  }, [data, id, linkQuery]);

  const muddy = s.muddy[id];
  const tabs: [WritingTab, string][] = [
    ["explain", `✍️ Explain it back${note.trim() ? " ✓" : ""}`],
    ["connect", `🔗 Connect it${(s.links[id] ?? "").trim() ? " ✓" : ""}`],
    ["muddy", `🌫️ What's unclear?${muddy?.text?.trim() ? (muddy.resolved ? " ✓" : " •") : ""}`],
    ["confidence", "📈 Confidence"],
  ];

  return (
    <section className="card after" id="make-it-stick">
      <div className="row">
        <h3 className="grow">🧠 Make it stick</h3>
        {showAllNotesLink && (
          <button type="button" className="chip" onClick={() => go({ v: "notes" })}>📓 All concept notes</button>
        )}
      </div>
      <div className="seg tabs">
        {tabs.map(([k, l]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === "explain" && <>
        <p className="muted small">
          Explain this concept in your own words, without looking back up. Supports Markdown and <code>$math$</code>.
        </p>
        <NoteEditor
          rows={10}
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
        <p className="muted small">New ideas stick when they hang on old ones. Link this concept to another topic — even across books.</p>
        <div className="connect-picker">
          <input
            type="search"
            value={linkQuery}
            placeholder="Filter topics to link to…"
            onChange={(e) => setLinkQuery(e.target.value)}
          />
          <select
            value={targetId}
            onChange={(e) => setState((x) => ({
              ...x,
              linkTargets: { ...x.linkTargets, [id]: e.target.value },
              noteUpdated: { ...x.noteUpdated, [id]: Date.now() },
            }))}
          >
            {!targetId && <option value="">Choose a topic to connect…</option>}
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
        {targetTopic && (
          <div className="row" style={{ marginBottom: 6 }}>
            <button type="button" className="chip" onClick={() => go({ v: "topic", id: targetTopic.id })}>
              🔗 Linked to: {targetTopic.title} ↗
            </button>
          </div>
        )}
        <NoteEditor
          rows={4}
          value={s.links[id] ?? ""}
          macros={data.macros}
          updatedAt={s.noteUpdated?.[id]}
          xpGoal={{ chars: 50, xp: 8, awarded: !!s.awarded?.[`link:${id}`] }}
          placeholder={targetTopic ? `How does this relate to “${targetTopic.title.slice(0, 45)}”, and where does it differ?` : "This is like … because … but differs in …"}
          onChange={(v) => {
            setState((x) => ({
              ...x,
              links: { ...x.links, [id]: v },
              linkTargets: targetId ? { ...x.linkTargets, [id]: targetId } : x.linkTargets,
              noteUpdated: { ...x.noteUpdated, [id]: Date.now() },
            }));
            if (v.trim().length >= 50) awardOnce(`link:${id}`, 8, "Connected two topics");
          }}
        />
      </>}

      {tab === "muddy" && <>
        <p className="muted small">The muddiest point: the one thing that's least clear. Open points stay on your dashboard until resolved.</p>
        <NoteEditor
          rows={4}
          value={muddy?.text ?? ""}
          macros={data.macros}
          updatedAt={muddy?.at}
          xpGoal={{ chars: 20, xp: 4, awarded: !!s.awarded?.[`muddy:${id}`] }}
          placeholder="I still don't get why…"
          onChange={(v) => {
            setState((x) => {
              const nextMuddy = { ...x.muddy };
              if (!v.trim()) delete nextMuddy[id];
              else nextMuddy[id] = { text: v, at: x.muddy[id]?.at ?? Date.now(), resolved: x.muddy[id]?.resolved };
              return { ...x, muddy: nextMuddy, noteUpdated: { ...x.noteUpdated, [id]: Date.now() } };
            });
            if (v.trim().length >= 20) awardOnce(`muddy:${id}`, 4, "Named what's unclear (that's the hard part)");
          }}
        />
        {muddy?.text?.trim() && (
          <div className="row" style={{ marginTop: 8 }}>
            {!muddy.resolved ? (
              <button type="button" onClick={() => {
                setState((x) => ({ ...x, muddy: { ...x.muddy, [id]: { ...x.muddy[id], resolved: true } } }));
                awardOnce(`resolved:${id}`, 10, "Cleared up a muddy point");
              }}>✅ I get it now</button>
            ) : (
              <>
                <span className="note-xp done">✅ Marked clear</span>
                <button type="button" className="chip" onClick={() => setState((x) => ({
                  ...x, muddy: { ...x.muddy, [id]: { ...x.muddy[id], resolved: false } },
                }))}>Re-open</button>
              </>
            )}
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
