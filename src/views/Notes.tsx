// Concept writing hub: browse, filter, search, edit (Markdown + KaTeX) and export all your concept notes.
import { useEffect, useMemo, useState } from "react";
import { topicHtml, type Data, type Topic } from "../lib/data";
import { dayKey, toast, useStore } from "../lib/store";
import { call, inTauri } from "../lib/tauri";
import { AfterRead, WarmUp } from "../components/ActiveLearning";
import { go } from "../App";

type Filter = "written" | "explain" | "guess" | "connect" | "muddy" | "unwritten";

export function Notes({ data, id }: { data: Data; id?: string }) {
  const s = useStore();
  const [filter, setFilter] = useState<Filter>("written");
  const [bookFilter, setBookFilter] = useState("all");
  const [q, setQ] = useState("");
  const [html, setHtml] = useState("");

  const hasAny = (tid: string) =>
    !!(s.notes[tid]?.trim() || s.guesses[tid]?.trim() || s.links[tid]?.trim() || s.muddy[tid]?.text?.trim());

  const counts = useMemo(() => {
    let written = 0, explain = 0, guess = 0, connect = 0, muddy = 0, unwritten = 0;
    for (const tid of data.order) {
      if (hasAny(tid)) written++;
      if (s.notes[tid]?.trim()) explain++;
      if (s.guesses[tid]?.trim()) guess++;
      if (s.links[tid]?.trim()) connect++;
      if (s.muddy[tid]?.text?.trim() && !s.muddy[tid].resolved) muddy++;
      if (s.done[tid] && !s.notes[tid]?.trim()) unwritten++;
    }
    return { written, explain, guess, connect, muddy, unwritten };
  }, [data.order, s.notes, s.guesses, s.links, s.muddy, s.done]);

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    const matchesFilter = (tid: string) => {
      if (filter === "written") return hasAny(tid);
      if (filter === "explain") return !!s.notes[tid]?.trim();
      if (filter === "guess") return !!s.guesses[tid]?.trim();
      if (filter === "connect") return !!s.links[tid]?.trim();
      if (filter === "muddy") return !!(s.muddy[tid]?.text?.trim() && !s.muddy[tid].resolved);
      return !!s.done[tid] && !s.notes[tid]?.trim();
    };
    const items: Topic[] = [];
    for (const tid of data.order) {
      const t = data.topics.get(tid)!;
      if (bookFilter !== "all" && t.book !== bookFilter) continue;
      if (!matchesFilter(tid)) continue;
      if (term) {
        const hay = `${t.title} ${t.part} ${s.notes[tid] ?? ""} ${s.guesses[tid] ?? ""} ${s.links[tid] ?? ""} ${s.muddy[tid]?.text ?? ""}`.toLowerCase();
        if (!hay.includes(term)) continue;
      }
      items.push(t);
    }
    return items.sort((a, b) => (s.noteUpdated?.[b.id] ?? 0) - (s.noteUpdated?.[a.id] ?? 0));
  }, [data, filter, bookFilter, q, s.notes, s.guesses, s.links, s.muddy, s.done, s.noteUpdated]);

  const selectedId = (id && data.topics.has(id) ? id : undefined) ?? list[0]?.id;
  const topic = selectedId ? data.topics.get(selectedId) : undefined;
  const book = topic ? data.books.find((b) => b.id === topic.book) : undefined;

  useEffect(() => {
    setHtml("");
    if (!selectedId) return;
    let alive = true;
    topicHtml(selectedId).then((h) => { if (alive) setHtml(h); });
    return () => { alive = false; };
  }, [selectedId]);

  const exportMarkdown = async () => {
    const writtenIds = data.order.filter(hasAny);
    if (!writtenIds.length) {
      toast({ kind: "info", title: "Nothing to export yet", body: "Write an explanation, prediction, connection or muddy point first." });
      return;
    }
    const lines: string[] = [`# Study Quest Concept Notes`, ``, `Exported ${new Date().toLocaleDateString()} · ${writtenIds.length} topics`, ``];
    let curBook = "", curPart = "";
    for (const tid of writtenIds) {
      const t = data.topics.get(tid)!;
      const b = data.books.find((x) => x.id === t.book)!;
      if (b.id !== curBook) { curBook = b.id; curPart = ""; lines.push(`# ${b.icon} ${b.title}`, ``); }
      if (t.part !== curPart) { curPart = t.part; lines.push(`## ${t.part}`, ``); }
      lines.push(`### ${t.title}`, ``);
      if (s.guesses[tid]?.trim()) lines.push(`**Prediction before reading**`, ``, s.guesses[tid].trim(), ``);
      if (s.notes[tid]?.trim()) lines.push(`**Explanation in my own words**`, ``, s.notes[tid].trim(), ``);
      if (s.links[tid]?.trim()) {
        const tgt = s.linkTargets?.[tid] ? data.topics.get(s.linkTargets[tid])?.title : "";
        lines.push(`**Connection${tgt ? ` (to ${tgt})` : ""}**`, ``, s.links[tid].trim(), ``);
      }
      if (s.muddy[tid]?.text?.trim()) {
        lines.push(`**What's unclear${s.muddy[tid].resolved ? " (resolved)" : ""}**`, ``, s.muddy[tid].text.trim(), ``);
      }
    }
    const md = lines.join("\n");
    const name = `study-quest-notes-${dayKey()}.md`;
    if (!inTauri()) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
      a.download = name; a.click();
      return;
    }
    try {
      const p = await call<string>("save_download", { name, contents: md });
      toast({ kind: "info", title: "💾 Notes exported", body: p });
    } catch (e) { toast({ kind: "error", title: "Export failed", body: String(e) }); }
  };

  const suggestions = useMemo(() => {
    const visited = data.order.filter((tid) => s.done[tid] || s.visited[tid]).slice(-6).reverse();
    return (visited.length ? visited : data.order.slice(0, 5)).map((tid) => data.topics.get(tid)!);
  }, [data, s.done, s.visited]);

  return (
    <div className="notes-view">
      <aside className="notes-list">
        <div className="row" style={{ padding: "0 6px 8px" }}>
          <b className="grow">✍️ Concept Notes</b>
          <button type="button" className="chip" onClick={exportMarkdown} title="Export all concept notes as Markdown">Export .md</button>
        </div>

        <input
          type="search"
          className="notes-search"
          placeholder="Search notes & topics…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />

        <div className="notes-filters">
          {([
            ["written", `All (${counts.written})`],
            ["explain", `✍️ Explained (${counts.explain})`],
            ["guess", `🔮 Guessed (${counts.guess})`],
            ["connect", `🔗 Linked (${counts.connect})`],
            ["muddy", `🌫️ Unclear (${counts.muddy})`],
            ["unwritten", `📝 Needs notes (${counts.unwritten})`],
          ] as [Filter, string][]).map(([k, label]) => (
            <button key={k} type="button" className={`chip ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>

        <select className="notes-book" value={bookFilter} onChange={(e) => setBookFilter(e.target.value)} aria-label="Filter by book">
          <option value="all">All books</option>
          {data.books.map((b) => <option key={b.id} value={b.id}>{b.icon} {b.title}</option>)}
        </select>

        <div className="notes-items">
          {list.map((t) => {
            const b = data.books.find((x) => x.id === t.book)!;
            const flags = [
              s.notes[t.id]?.trim() ? "✍️" : "",
              s.guesses[t.id]?.trim() ? "🔮" : "",
              s.links[t.id]?.trim() ? "🔗" : "",
              s.muddy[t.id]?.text?.trim() ? (s.muddy[t.id].resolved ? "✅" : "🌫️") : "",
            ].filter(Boolean).join(" ");
            return (
              <button
                key={t.id}
                type="button"
                className={`note-item ${t.id === selectedId ? "on" : ""}`}
                onClick={() => go({ v: "notes", id: t.id })}
              >
                <div className="row" style={{ width: "100%" }}>
                  <span>{b.icon}</span>
                  <span className="grow"><b>{t.title}</b></span>
                </div>
                <div className="row small muted" style={{ width: "100%" }}>
                  <span className="grow">{t.part}</span>
                  <span>{flags || "No notes yet"}</span>
                </div>
              </button>
            );
          })}
          {!list.length && (
            <p className="muted small" style={{ padding: 10 }}>
              {filter === "unwritten" ? "Every completed topic already has an explanation." : "No matching concept notes here yet."}
            </p>
          )}
        </div>
      </aside>

      <section className="notes-main">
        {topic && book ? (
          <div className="notes-doc">
            <div className="row">
              <div className="grow">
                <div className="crumbs">{book.icon} {book.title} · {topic.part}</div>
                <h1 style={{ margin: "4px 0 8px" }}>{topic.title}</h1>
              </div>
              <button type="button" onClick={() => go({ v: "topic", id: topic.id })}>📖 Open lesson ↗</button>
            </div>
            <WarmUp key={`wu-${topic.id}`} t={topic} />
            <AfterRead key={`ar-${topic.id}`} t={topic} data={data} html={html} showAllNotesLink={false} />
          </div>
        ) : (
          <div className="notes-empty">
            <h2>✍️ Explain concepts in your own words</h2>
            <p className="muted">
              Every prediction, Feynman explanation, cross-topic link, and muddy point you write lives here — with Markdown and
              <code>$math$</code> preview, key-concept coverage checks, and one-click Markdown export.
            </p>
            <h3>Pick a concept to write about</h3>
            <div className="card">
              {suggestions.map((t) => {
                const b = data.books.find((x) => x.id === t.book)!;
                return (
                  <button key={t.id} type="button" className="quest" onClick={() => go({ v: "notes", id: t.id })}>
                    <span>{b.icon}</span>
                    <span className="grow">{t.title}</span>
                    <small className="muted">{t.part}</small>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
