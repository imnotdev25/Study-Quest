// Interactive SVG Knowledge Graph built from your "Connect it" links and written notes across books.
import { useMemo, useState } from "react";
import { PATHS, pathOf, type Data } from "../lib/data";
import { getConnections, useStore } from "../lib/store";
import { go } from "../App";

type Node = { id: string; title: string; path: string; color: string; x: number; y: number; deg: number; hasNote: boolean };
type Edge = { from: string; to: string; text: string };

const W = 820, H = 520;
const PATH_CENTER: Record<string, [number, number]> = {
  rl: [230, 155],
  llm: [590, 155],
  sd: [230, 365],
  safety: [590, 365],
};

export function ConceptGraph({ data }: { data: Data }) {
  const s = useStore();
  const [showUnlinked, setShowUnlinked] = useState(true);
  const [selected, setSelected] = useState<string>("");

  const { nodes, edges } = useMemo(() => {
    const edgeList: Edge[] = [];
    const connectedIds = new Set<string>();
    for (const tid of data.order) {
      for (const c of getConnections(s, tid)) {
        if (c.to && data.topics.has(c.to)) {
          edgeList.push({ from: tid, to: c.to, text: c.text });
          connectedIds.add(tid);
          connectedIds.add(c.to);
        }
      }
    }

    const nodeIds = new Set<string>(connectedIds);
    if (showUnlinked) {
      for (const tid of data.order) {
        if (s.notes[tid]?.trim() || s.guesses[tid]?.trim()) nodeIds.add(tid);
      }
    }

    const raw = [...nodeIds].slice(0, 80).map((tid, i) => {
      const t = data.topics.get(tid)!;
      const pid = pathOf(tid);
      const p = PATHS.find((x) => x.id === pid) ?? PATHS[0];
      const [cx, cy] = PATH_CENTER[pid] ?? [W / 2, H / 2];
      const angle = ((i * 137.5) * Math.PI) / 180;
      const r = 45 + (i % 6) * 20;
      return {
        id: tid,
        title: t.title,
        path: pid,
        color: p.color,
        x: Math.max(60, Math.min(W - 60, cx + Math.cos(angle) * r)),
        y: Math.max(50, Math.min(H - 50, cy + Math.sin(angle) * r)),
        deg: edgeList.filter((e) => e.from === tid || e.to === tid).length,
        hasNote: !!s.notes[tid]?.trim(),
      } satisfies Node;
    });

    const byId = new Map(raw.map((n) => [n.id, n]));
    // Run deterministic spring-repulsion relaxation
    for (let iter = 0; iter < 90; iter++) {
      for (let i = 0; i < raw.length; i++) {
        for (let j = i + 1; j < raw.length; j++) {
          const a = raw[i], b = raw[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          const d2 = dx * dx + dy * dy || 1;
          const d = Math.sqrt(d2);
          if (d < 130) {
            const f = ((130 - d) / d) * 0.14;
            dx *= f; dy *= f;
            a.x -= dx; a.y -= dy;
            b.x += dx; b.y += dy;
          }
        }
      }
      for (const e of edgeList) {
        const a = byId.get(e.from), b = byId.get(e.to);
        if (!a || !b) continue;
        const dx = (b.x - a.x) * 0.05, dy = (b.y - a.y) * 0.05;
        a.x += dx; a.y += dy;
        b.x -= dx; b.y -= dy;
      }
      for (const n of raw) {
        const [cx, cy] = PATH_CENTER[n.path] ?? [W / 2, H / 2];
        n.x += (cx - n.x) * 0.025;
        n.y += (cy - n.y) * 0.025;
        n.x = Math.max(70, Math.min(W - 70, n.x));
        n.y = Math.max(46, Math.min(H - 46, n.y));
      }
    }
    return { nodes: raw, edges: edgeList.filter((e) => byId.has(e.from) && byId.has(e.to)) };
  }, [data, s.connections, s.links, s.linkTargets, s.notes, s.guesses, showUnlinked]);

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const active = selected ? byId.get(selected) : undefined;
  const activeEdges = active ? edges.filter((e) => e.from === active.id || e.to === active.id) : [];

  if (!nodes.length) {
    return (
      <div className="card">
        <h3>🕸️ Concept Knowledge Graph</h3>
        <p className="muted">Write notes or link topics under <b>Connect it</b> to see your personal knowledge map grow across books.</p>
      </div>
    );
  }

  return (
    <div className="graph-wrap">
      <div className="row" style={{ marginBottom: 10 }}>
        <div className="row grow">
          {PATHS.map((p) => (
            <span key={p.id} className="graph-leg">
              <i style={{ background: p.color }} /> {p.title}
            </span>
          ))}
        </div>
        <label className="small row" style={{ cursor: "pointer" }}>
          <input type="checkbox" checked={showUnlinked} onChange={(e) => setShowUnlinked(e.target.checked)} />
          Show unlinked notes
        </label>
      </div>

      <svg className="graph-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Concept knowledge graph">
        <defs>
          <marker id="sq-arrow" viewBox="0 0 10 10" refX="19" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="currentColor" opacity="0.6" />
          </marker>
        </defs>
        {edges.map((e, idx) => {
          const a = byId.get(e.from)!, b = byId.get(e.to)!;
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - 18;
          const hot = selected && (e.from === selected || e.to === selected);
          return (
            <path
              key={`${e.from}-${e.to}-${idx}`}
              d={`M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`}
              className={`graph-edge ${hot ? "hot" : ""}`}
              markerEnd="url(#sq-arrow)"
            />
          );
        })}
        {nodes.map((n) => {
          const r = 7 + Math.min(8, n.deg * 2) + (n.hasNote ? 2 : 0);
          const on = selected === n.id;
          return (
            <g key={n.id} className={`graph-node ${on ? "on" : ""}`} onClick={() => setSelected(n.id)}>
              <circle cx={n.x} cy={n.y} r={r} fill={n.color} opacity={n.hasNote || n.deg ? 0.92 : 0.45} />
              <text x={n.x} y={n.y + r + 13} textAnchor="middle">{n.title.length > 26 ? `${n.title.slice(0, 24)}…` : n.title}</text>
            </g>
          );
        })}
      </svg>

      {active && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="row">
            <b className="grow">{active.title}</b>
            <button type="button" className="chip" onClick={() => go({ v: "notes", id: active.id })}>✍️ Edit note</button>
            <button type="button" className="chip" onClick={() => go({ v: "topic", id: active.id })}>📖 Open lesson ↗</button>
          </div>
          {activeEdges.length > 0 ? (
            <ul className="small" style={{ margin: "8px 0 0 18px" }}>
              {activeEdges.map((e, i) => {
                const otherId = e.from === active.id ? e.to : e.from;
                const other = data.topics.get(otherId)!;
                return (
                  <li key={i}>
                    <b>{e.from === active.id ? "→" : "←"} {other.title}</b>
                    {e.text ? `: ${e.text}` : ""}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted small" style={{ margin: "6px 0 0" }}>No links yet — open this topic's Connect tab to link it to another concept.</p>
          )}
        </div>
      )}
    </div>
  );
}
