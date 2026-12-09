// Spaced Repetition Review (SM-2): resurfaces your Feynman explanations, lesson key-idea/derivation boxes,
// and open muddy points so concepts stick over weeks.
import { useEffect, useMemo, useRef, useState } from "react";
import { PATHS, pathOf, topicHtml, type Data } from "../lib/data";
import { renderAll, renderNoteMd } from "../lib/render";
import { awardOnce, dayKey, getMuddyItems, nextSrs, setState, useStore } from "../lib/store";
import { extractKeyTerms } from "../lib/terms";
import { go } from "../App";
import { VoiceTextarea } from "../components/VoiceTextarea";

function fmtInterval(days: number, grade: 1 | 2 | 3 | 4) {
  if (grade === 1 || days <= 0) return "15m";
  return days === 1 ? "1d" : `${days}d`;
}

function extractBoxesHtml(html: string): string {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  const picked = Array.from(doc.querySelectorAll(".box-keyideas, .box-takeaways, .box-derive")).slice(0, 2);
  return picked.map((el) => el.outerHTML).join("");
}

export function Review({ data }: { data: Data }) {
  const s = useStore();
  const [scope, setScope] = useState<"due" | "all">("due");
  const [pathFilter, setPathFilter] = useState("all");
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [recall, setRecall] = useState("");
  const [html, setHtml] = useState("");
  const boxesRef = useRef<HTMLDivElement>(null);
  const now = Date.now();

  const pool = useMemo(() => {
    const items = data.order.filter((tid) => {
      if (pathFilter !== "all" && pathOf(tid) !== pathFilter) return false;
      const hasNote = !!s.notes[tid]?.trim();
      const hasMuddy = getMuddyItems(s, tid).some((m) => !m.resolved);
      return hasNote || hasMuddy || !!s.done[tid];
    });
    const due = items.filter((tid) => (s.srs?.[tid]?.dueAt ?? 0) <= now || getMuddyItems(s, tid).some((m) => !m.resolved));
    const sortFn = (a: string, b: string) => {
      const ma = getMuddyItems(s, a).some((m) => !m.resolved) ? 0 : 1;
      const mb = getMuddyItems(s, b).some((m) => !m.resolved) ? 0 : 1;
      if (ma !== mb) return ma - mb;
      return (s.srs?.[a]?.dueAt ?? 0) - (s.srs?.[b]?.dueAt ?? 0);
    };
    return { due: due.sort(sortFn), all: items.sort(sortFn) };
  }, [data.order, pathFilter, s.notes, s.done, s.muddy, s.muddyList, s.srs, now]);

  const queue = scope === "due" ? pool.due : pool.all;
  const currentId = queue[idx] ?? queue[0];
  const topic = currentId ? data.topics.get(currentId) : undefined;
  const book = topic ? data.books.find((b) => b.id === topic.book) : undefined;

  useEffect(() => {
    setFlipped(false);
    setRecall("");
    setHtml("");
    if (!currentId) return;
    let alive = true;
    topicHtml(currentId).then((h) => { if (alive) setHtml(h); });
    return () => { alive = false; };
  }, [currentId]);

  const boxesHtml = useMemo(() => extractBoxesHtml(html), [html]);
  const terms = useMemo(() => extractKeyTerms(html).slice(0, 6), [html]);

  useEffect(() => {
    if (flipped && boxesRef.current && boxesHtml) {
      boxesRef.current.innerHTML = boxesHtml;
      renderAll(boxesRef.current, data.macros);
    }
  }, [flipped, boxesHtml, data.macros]);

  const grade = (g: 1 | 2 | 3 | 4) => {
    if (!currentId || !topic) return;
    const next = nextSrs(s.srs?.[currentId], g);
    setState((x) => ({ ...x, srs: { ...x.srs, [currentId]: next } }));
    awardOnce(`review:${currentId}:${dayKey()}`, 5, `Reviewed “${topic.title.slice(0, 35)}”`);
    setFlipped(false);
    setRecall("");
    setIdx((i) => (queue.length <= 1 ? 0 : (i + (scope === "all" ? 1 : 0)) % Math.max(1, queue.length - (scope === "due" && g > 1 ? 1 : 0))));
  };

  const entry = currentId ? s.srs?.[currentId] : undefined;
  const noteHtml = useMemo(() => (currentId && s.notes[currentId]?.trim() ? renderNoteMd(s.notes[currentId], data.macros) : ""), [currentId, s.notes, data.macros]);
  const openMuddies = currentId ? getMuddyItems(s, currentId).filter((m) => !m.resolved) : [];

  return (
    <div className="page review">
      <div className="row">
        <h1 className="grow">🔁 Review</h1>
        <div className="seg small-seg">
          <button type="button" className={scope === "due" ? "on" : ""} onClick={() => { setScope("due"); setIdx(0); }}>
            Due now ({pool.due.length})
          </button>
          <button type="button" className={scope === "all" ? "on" : ""} onClick={() => { setScope("all"); setIdx(0); }}>
            All studied ({pool.all.length})
          </button>
        </div>
        <select value={pathFilter} onChange={(e) => { setPathFilter(e.target.value); setIdx(0); }} aria-label="Filter by path">
          <option value="all">All paths</option>
          {PATHS.map((p) => <option key={p.id} value={p.id}>{p.icon} {p.long}</option>)}
        </select>
      </div>
      <p className="muted small">
        Active recall over your Feynman notes, key-idea/derivation boxes, and unresolved muddy questions.
      </p>

      {!topic ? (
        <section className="card">
          <h2>{pool.all.length ? "🎉 All caught up for today!" : "Nothing to review yet"}</h2>
          <p className="muted">
            {pool.all.length
              ? `You have ${pool.all.length} studied topic(s) scheduled in the future. Switch to “All studied” to practice early.`
              : "Finish a topic or write an explanation in Notes, and it will enter your spaced-repetition queue."}
          </p>
          <div className="row">
            {pool.all.length > 0 && <button type="button" className="primary" onClick={() => setScope("all")}>Practice all ({pool.all.length})</button>}
            <button type="button" onClick={() => go({ v: "notes" })}>✍️ Open Notes</button>
          </div>
        </section>
      ) : (
        <div className="flash">
          <div className="row small muted" style={{ marginBottom: 8 }}>
            <span>{book?.icon} {book?.title} · {topic.part}</span>
            <span className="grow" />
            <span>{idx + 1} / {queue.length}</span>
          </div>

          <div className="flash-front">{topic.title}</div>

          {openMuddies.length > 0 && (
            <div className="warn small" style={{ marginBottom: 12 }}>
              <b>🌫️ Open question{openMuddies.length > 1 ? "s" : ""} to resolve:</b>
              <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
                {openMuddies.map((m) => <li key={m.id}>{m.text}</li>)}
              </ul>
            </div>
          )}

          {terms.length > 0 && !flipped && (
            <div className="terms" style={{ marginBottom: 12 }}>
              <small className="muted">Try to cover:</small>
              {terms.map((w) => <span key={w} className="term">{w}</span>)}
            </div>
          )}

          {!flipped ? (
            <>
              <VoiceTextarea
                rows={4}
                value={recall}
                placeholder="Write or speak what you remember before flipping… (optional)"
                onChange={setRecall}
              />
              <div className="row" style={{ marginTop: 12 }}>
                <button type="button" className="primary" onClick={() => setFlipped(true)}>👁 Reveal answer</button>
                <button type="button" onClick={() => go({ v: "topic", id: topic.id })}>📖 Open lesson</button>
                <span className="grow" />
                {queue.length > 1 && (
                  <button type="button" className="chip" onClick={() => setIdx((i) => (i + 1) % queue.length)}>Skip →</button>
                )}
              </div>
            </>
          ) : (
            <div className="flash-back">
              {recall.trim() && (
                <div className="compare" style={{ marginBottom: 12 }}>
                  <small className="muted"><b>What you just recalled:</b></small>
                  <p style={{ margin: "4px 0 0" }}>{recall}</p>
                </div>
              )}

              {noteHtml ? (
                <div style={{ marginBottom: 14 }}>
                  <div className="small muted" style={{ marginBottom: 4 }}><b>✍️ Your Feynman note</b></div>
                  <div className="prose" dangerouslySetInnerHTML={{ __html: noteHtml }} />
                </div>
              ) : (
                <p className="muted small">You haven't written a Feynman note for this topic yet.</p>
              )}

              {boxesHtml && (
                <div style={{ marginBottom: 14 }}>
                  <div className="small muted" style={{ marginBottom: 4 }}><b>📘 From the lesson</b></div>
                  <div className="prose" ref={boxesRef} />
                </div>
              )}

              <div className="row" style={{ marginBottom: 14 }}>
                <button type="button" className="chip" onClick={() => go({ v: "notes", id: topic.id })}>✍️ Edit note</button>
                <button type="button" className="chip" onClick={() => go({ v: "topic", id: topic.id })}>📖 Open lesson</button>
              </div>

              <div className="grades">
                {([
                  [1, "Again", "danger"],
                  [2, "Hard", ""],
                  [3, "Good", "primary"],
                  [4, "Easy", ""],
                ] as const).map(([g, label, cls]) => {
                  const preview = nextSrs(entry, g);
                  return (
                    <button key={g} type="button" className={cls} onClick={() => grade(g)}>
                      <div><b>{label}</b></div>
                      <small>{fmtInterval(preview.intervalDays, g)}</small>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
