// One topic: warm-up, read or quiz mode, runnable code, notebooks inline, side-by-side writing drawer,
// text-selection highlights, active-learning tools, prev/next.
import { useEffect, useRef, useState } from "react";
import { pathOf, relatedExercises, relatedNotebooks, topicHtml, useNotebooks, type Data } from "../lib/data";
import { makeQuiz, renderAll } from "../lib/render";
import { addXP, awardOnce, getConnections, getMuddyItems, getState, setState, toast, uid, useStore, type Highlight } from "../lib/store";
import { inTauri } from "../lib/tauri";
import { widgetsFor } from "../components/Widgets";
import { InlineNotebook } from "../components/InlineNotebook";
import { AfterRead, WarmUp } from "../components/ActiveLearning";
import { attachCells } from "../lib/cells";
import { createNotebook } from "./Notebooks";
import { promptDialog } from "../components/Dialog";
import { hasBoard, topicBoardId } from "../lib/boards";
import { BoardFrame, exportBoard } from "./Diagrams";
import { go } from "../App";
import { useVideos, videosFor } from "../lib/videos";
import { VideoPlayer } from "./Videos";

/** Safely wrap matching single-text-node phrases in <mark class="sq-hl"> without touching KaTeX or code blocks. */
function markHighlights(root: HTMLElement, list: Highlight[]) {
  root.querySelectorAll("mark.sq-hl").forEach((m) => {
    const parent = m.parentNode;
    if (parent) { parent.replaceChild(document.createTextNode(m.textContent ?? ""), m); parent.normalize(); }
  });
  if (!list.length) return;
  for (const h of list) {
    const needle = h.text.trim();
    if (needle.length < 6) continue;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const el = node.parentElement;
        if (!el || el.closest("pre, code, .katex, button, mark.sq-hl, .cell-bar, .cell-out")) return NodeFilter.FILTER_REJECT;
        return (node.nodeValue ?? "").includes(needle) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    const node = walker.nextNode() as Text | null;
    if (!node || !node.nodeValue) continue;
    const idx = node.nodeValue.indexOf(needle);
    if (idx < 0) continue;
    const mid = node.splitText(idx);
    mid.splitText(needle.length);
    const mark = document.createElement("mark");
    mark.className = "sq-hl";
    mark.textContent = needle;
    mid.parentNode?.replaceChild(mark, mid);
  }
}

export function TopicView({ data, id }: { data: Data; id: string }) {
  const t = data.topics.get(id);
  const s = useStore();
  const notebooks = useNotebooks(data);
  const videos = useVideos();
  const [html, setHtml] = useState("");
  const [quiz, setQuiz] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [closedBook, setClosedBook] = useState(false);
  const [sel, setSel] = useState<{ text: string; top: number; left: number } | null>(null);
  useEffect(() => { setDrawing(false); setClosedBook(false); setSel(null); }, [id]);
  const [extra, setExtra] = useState<string[]>([]);       // notebooks opened here from the picker
  useEffect(() => setExtra([]), [id]);
  const body = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setHtml("");
    topicHtml(id).then(setHtml);
    setState((x) => ({ ...x, lastTopic: id, lastByPath: { ...x.lastByPath, [pathOf(id)]: id }, visited: { ...x.visited, [id]: x.visited[id] ?? Date.now() } }));
    document.querySelector(".main")?.scrollTo(0, 0);
  }, [id]);

  useEffect(() => {
    if (!body.current || !html) return;
    body.current.innerHTML = html;
    renderAll(body.current, data.macros);
    if (quiz) makeQuiz(body.current);
    attachCells(body.current, id, () => addXP(3, "Ran lesson code"));
    markHighlights(body.current, getState().highlights?.[id] ?? []);
  }, [html, quiz, id, data.macros]);

  const highlights = s.highlights?.[id] ?? [];
  useEffect(() => {
    if (!body.current || !html) return;
    markHighlights(body.current, highlights);
  }, [highlights, html]);

  useEffect(() => { if (title.current && t) { title.current.innerHTML = t.titleHtml; renderAll(title.current, data.macros); } }, [t, data.macros]);

  useEffect(() => {
    const clear = () => setSel(null);
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest(".sel-pop")) clear();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  if (!t) return <div className="page"><p>Topic not found.</p></div>;
  const pos = data.order.indexOf(id);
  const prev = data.order[pos - 1], next = data.order[pos + 1];
  const book = data.books.find((b) => b.id === t.book)!;
  const done = !!s.done[id];
  const hasNote = !!(s.notes[id]?.trim() || getConnections(s, id).length || getMuddyItems(s, id).length || highlights.length);
  const widgets = widgetsFor(`${t.title} ${t.heads.join(" ")}`);
  const exs = relatedExercises(t, data);
  const related = relatedNotebooks(t, notebooks);
  const nbs = [...related, ...extra.map((f) => notebooks.find((n) => n.file === f)!).filter((n) => n && !related.includes(n))];
  const scrollTo = (file: string) => document.getElementById(`nb-${file}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const groups = [...new Set(notebooks.map((n) => n.group || "Other"))].sort();

  const finish = () => {
    if (done) return;
    addXP(20, `Finished “${t.title.slice(0, 40)}”`, (x) => ({ ...x, done: { ...x.done, [id]: Date.now() },
      today: { ...x.today, topics: x.today.topics + 1 } }));
    if (getState().today.topics === 1) setTimeout(() => toast({ kind: "praise", title: "First topic today!", body: "The streak gods are pleased." }), 600);
  };
  const newHere = async () => {
    const name = await promptDialog("New notebook for this topic", `Notes: ${t.title.slice(0, 50)}`);
    if (!name) return;
    try {
      const file = await createNotebook(data, name, "My notebooks", t.title.split(/[:(]/)[0].trim().slice(0, 60), "blank");
      setExtra((x) => [...x, file]);
      setTimeout(() => scrollTo(file), 150);
    } catch (e) { toast({ kind: "error", title: "Couldn't create notebook", body: String(e) }); }
  };

  const handleSelect = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !body.current) { setSel(null); return; }
    const text = selection.toString().replace(/\s+/g, " ").trim();
    if (text.length < 6 || !selection.anchorNode || !body.current.contains(selection.anchorNode)) { setSel(null); return; }
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    setSel({
      text: text.slice(0, 600),
      top: Math.max(16, rect.top - 42),
      left: Math.min(window.innerWidth - 280, Math.max(16, rect.left + rect.width / 2 - 120)),
    });
  };

  const addHighlight = (quoteText: string) => {
    const item: Highlight = { id: uid(), text: quoteText, at: Date.now() };
    setState((x) => ({
      ...x,
      highlights: { ...x.highlights, [id]: [...(x.highlights?.[id] ?? []), item] },
      noteUpdated: { ...x.noteUpdated, [id]: Date.now() },
    }));
    awardOnce(`hl:${id}`, 2, "Highlighted a key passage");
    window.getSelection()?.removeAllRanges();
    setSel(null);
  };

  const quoteToNote = (quoteText: string) => {
    const quote = `> ${quoteText}`;
    setState((x) => ({
      ...x,
      notes: { ...x.notes, [id]: x.notes[id]?.trim() ? `${x.notes[id].trimEnd()}\n\n${quote}\n\n` : `${quote}\n\n` },
      noteUpdated: { ...x.noteUpdated, [id]: Date.now() },
    }));
    setDrawer(true);
    window.getSelection()?.removeAllRanges();
    setSel(null);
  };

  const flagUnclear = (quoteText: string) => {
    setState((x) => ({
      ...x,
      muddyList: { ...x.muddyList, [id]: [...(x.muddyList?.[id] ?? []), { id: uid(), text: `Unclear passage: "${quoteText}"`, at: Date.now() }] },
      noteUpdated: { ...x.noteUpdated, [id]: Date.now() },
    }));
    setDrawer(true);
    window.getSelection()?.removeAllRanges();
    setSel(null);
  };

  return (
    <div className={`page topic ${drawer ? "topic-wide" : ""}`}>
      <div className="crumbs">{book.icon} {book.title} · {t.part}</div>
      <h1 ref={title} />
      <div className="topic-bar">
        <span className="muted">⏱ ~{t.minutes} min{t.figs ? ` · ${t.figs} diagrams` : ""}{t.hasCode ? " · code" : ""}</span>
        <div className="seg">
          <button className={!quiz ? "on" : ""} onClick={() => setQuiz(false)}>📖 Read</button>
          <button className={quiz ? "on" : ""} onClick={() => setQuiz(true)} title="Derivations reveal one step at a time">🧠 Quiz me</button>
        </div>
        <button className={drawer ? "on chip" : "chip"} onClick={() => setDrawer(!drawer)} title="Open side-by-side writing panel">
          {drawer ? "✕ Close drawer" : hasNote ? "✍️ Notes drawer ✓" : "✍️ Notes drawer"}
        </button>
        <button className={done ? "done-btn" : "primary"} onClick={finish}>{done ? "✅ Done" : "Mark done +20 XP"}</button>
      </div>

      <div className={drawer ? "topic-shell with-drawer" : "topic-shell"}>
        <div className="topic-reading">
          <div className="related">
            {!drawer && (
              <button className="chip" onClick={() => document.getElementById("make-it-stick")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                {hasNote ? "✍️ Notes saved" : "✍️ Write notes"}
              </button>
            )}
            {nbs.map((n) => <button key={n.file} className="chip" onClick={() => scrollTo(n.file)}>{n.emoji} Notebook below: {n.title}</button>)}
            {exs.map((e) => <button key={e.id} className="chip" onClick={() => go({ v: "play", id: e.id })}>🧪 Exercise: {e.title}</button>)}
            {t.hasCode && <span className="chip muted">▶ Code in this lesson runs in place</span>}
          </div>

          <WarmUp t={t} />

          {!html && <div className="loading">Loading…</div>}
          <div className={closedBook ? "prose-hidden" : ""}>
            {closedBook && (
              <div className="warn row" style={{ marginBottom: 12 }}>
                <span className="grow">🙈 Lesson hidden for closed-book recall. Explain it in the drawer, then reveal!</span>
                <button type="button" onClick={() => setClosedBook(false)}>📖 Reveal lesson</button>
              </div>
            )}
            <article className="prose" ref={body} onMouseUp={handleSelect} />
          </div>

          {t && videosFor(t, videos).slice(0, 2).map((v) => (
            <section key={v.id} className="card video-inline">
              <div className="row"><h3 className="grow">🎬 Watch: {v.title}</h3><button onClick={() => go({ v: "videos" })}>All videos</button></div>
              <p className="muted small">{v.desc}</p>
              <VideoPlayer v={v} />
            </section>
          ))}

          {nbs.map((n) => <InlineNotebook key={n.file} nb={n} autoOpen={extra.includes(n.file)} />)}
          <div className="nb-picker">
            <span className="muted">📓 Notebook in this lesson:</span>
            <select value="" onChange={(e) => {
              const f = e.target.value;
              if (!f) return;
              setExtra((x) => (x.includes(f) ? x : [...x, f]));
              setTimeout(() => scrollTo(f), 50);
            }}>
              <option value="">Open one…</option>
              {groups.map((g) => (
                <optgroup key={g} label={g}>
                  {notebooks.filter((n) => (n.group || "Other") === g).map((n) => <option key={n.file} value={n.file}>{n.emoji} {n.title}</option>)}
                </optgroup>
              ))}
            </select>
            {inTauri() && <button onClick={newHere}>+ New notebook for this topic</button>}
          </div>

          {widgets.map((w) => (
            <section key={w.id} className="card widget"><h3>{w.emoji} Try it: {w.title}</h3>{w.el()}</section>
          ))}

          {hasBoard(id) && (
            <section className="card design-it">
              <div className="row">
                <h3 className="grow">🏗️ Design it yourself</h3>
                {drawing && <button onClick={() => exportBoard(topicBoardId(id), t.title)}>Export</button>}
                {drawing && <button onClick={() => go({ v: "draw", id: topicBoardId(id) })}>Full screen</button>}
                <button className={drawing ? "" : "primary"} onClick={() => setDrawing(!drawing)}>{drawing ? "Hide board" : "✏️ Open drawing board"}</button>
              </div>
              {!drawing && <p className="muted small">Sketch the architecture before (or after) reading: clients, load balancers, services, caches,
                queues, databases. Your board for this lesson is saved and also listed under Diagrams.</p>}
              {drawing && <BoardFrame id={topicBoardId(id)} title={t.title} height={620} />}
            </section>
          )}

          {html && !drawer && <AfterRead t={t} data={data} html={html} />}

          <nav className="prevnext">
            {prev ? <button onClick={() => go({ v: "topic", id: prev })}>← {data.topics.get(prev)!.title.slice(0, 50)}</button> : <span />}
            {next && <button onClick={() => { finish(); go({ v: "topic", id: next }); }}>{data.topics.get(next)!.title.slice(0, 50)} →</button>}
          </nav>
        </div>

        {drawer && (
          <aside className="topic-drawer">
            <div className="row" style={{ marginBottom: 8 }}>
              <b className="grow">✍️ Writing Drawer</b>
              <button type="button" className={closedBook ? "on chip" : "chip"} onClick={() => setClosedBook(!closedBook)}>
                {closedBook ? "📖 Show lesson" : "🙈 Closed-book"}
              </button>
            </div>
            {html ? <AfterRead t={t} data={data} html={html} compact /> : <div className="loading">Loading…</div>}
          </aside>
        )}
      </div>

      {sel && (
        <div className="sel-pop" style={{ top: sel.top, left: sel.left }}>
          <button type="button" onClick={() => addHighlight(sel.text)}>🖍 Highlight</button>
          <button type="button" onClick={() => quoteToNote(sel.text)}>✍️ Quote</button>
          <button type="button" onClick={() => flagUnclear(sel.text)}>🌫️ Unclear</button>
        </div>
      )}
    </div>
  );
}
