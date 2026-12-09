// Obsidian-style disk sync: mirrors Study Quest state to ~/.study-quest/state.json and writes
// clean Markdown notes under ~/.study-quest/notes/<book>/<topic>.md.
import type { Data, Topic } from "./data";
import { getConnections, getMuddyItems, getState, normalizeState, replaceState, toast, type State } from "./store";
import { call, inTauri } from "./tauri";

export type StorageInfo = {
  dir: string;
  stateFile: string;
  notesDir: string;
  stateExists: boolean;
  noteCount: number;
  lastSavedMs: number;
};

type NoteFile = { relPath: string; content: string };

const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64) || "topic";

const topicFileStem = (t: Topic) => `${String(t.idx).padStart(3, "0")}-${slug(t.title)}`;

const yamlStr = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export function buildNoteFiles(s: State, data: Data): NoteFile[] {
  const out: NoteFile[] = [];
  for (const tid of data.order) {
    const t = data.topics.get(tid)!;
    const guess = s.guesses[tid]?.trim() ?? "";
    const note = s.notes[tid]?.trim() ?? "";
    const conns = getConnections(s, tid).filter((c) => c.text.trim() || c.to);
    const muddies = getMuddyItems(s, tid);
    const highlights = s.highlights?.[tid] ?? [];
    if (!guess && !note && !conns.length && !muddies.length && !highlights.length) continue;

    const b = data.books.find((x) => x.id === t.book)!;
    const updatedMs = s.noteUpdated?.[tid] || muddies[0]?.at || s.done[tid] || 0;
    const fm = [
      "---",
      `topic_id: ${yamlStr(tid)}`,
      `title: ${yamlStr(t.title)}`,
      `book: ${yamlStr(b.title)}`,
      `part: ${yamlStr(t.part)}`,
      `done: ${Boolean(s.done[tid])}`,
    ];
    if (s.conf[tid]?.before) fm.push(`confidence_before: ${s.conf[tid].before}`);
    if (s.conf[tid]?.after) fm.push(`confidence_after: ${s.conf[tid].after}`);
    if (updatedMs) fm.push(`updated: ${yamlStr(new Date(updatedMs).toISOString())}`);
    fm.push("---", "", `# ${t.title}`, "");

    if (guess) fm.push("## Prediction before reading", "", guess, "");
    if (note) fm.push("## Explanation in my own words", "", note, "");
    if (conns.length) {
      fm.push("## Connections", "");
      for (const c of conns) {
        const target = c.to ? data.topics.get(c.to) : undefined;
        if (target) fm.push(`- **[[${topicFileStem(target)}|${target.title}]]**: ${c.text.trim() || "(linked)"}`);
        else if (c.text.trim()) fm.push(`- ${c.text.trim()}`);
      }
      fm.push("");
    }
    if (muddies.length) {
      fm.push("## What's unclear", "");
      for (const m of muddies) fm.push(`- [${m.resolved ? "x" : " "}] ${m.text.trim()}`);
      fm.push("");
    }
    if (highlights.length) {
      fm.push("## Highlights", "");
      for (const h of highlights) {
        fm.push(`> ${h.text.trim().replace(/\n+/g, "\n> ")}`);
        if (h.note?.trim()) fm.push("", h.note.trim());
        fm.push("");
      }
    }

    out.push({ relPath: `${t.book}/${topicFileStem(t)}.md`, content: fm.join("\n") });
  }
  return out;
}

export function hasProgress(s: State): boolean {
  return (
    s.xp > 0 ||
    Object.keys(s.done).length > 0 ||
    Object.keys(s.notes).length > 0 ||
    Object.keys(s.guesses).length > 0 ||
    Object.keys(s.links).length > 0 ||
    Object.keys(s.connections).length > 0 ||
    Object.keys(s.muddy).length > 0 ||
    Object.keys(s.muddyList).length > 0 ||
    Object.keys(s.highlights).length > 0 ||
    Object.keys(s.cellEdits).length > 0 ||
    Object.keys(s.ex).length > 0
  );
}

function mergeById<T extends { id: string; at: number }>(
  lMap: Record<string, T[]>,
  dMap: Record<string, T[]>,
): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const k of new Set([...Object.keys(lMap), ...Object.keys(dMap)])) {
    const byId = new Map<string, T>();
    for (const item of [...(dMap[k] ?? []), ...(lMap[k] ?? [])]) {
      const prev = byId.get(item.id);
      if (!prev || item.at >= prev.at) byId.set(item.id, item);
    }
    const list = [...byId.values()].sort((a, b) => a.at - b.at);
    if (list.length) out[k] = list;
  }
  return out;
}

/** Non-destructive merge used on startup when both localStorage and ~/.study-quest/state.json have data. */
export function mergeStates(local: State, disk: State): State {
  const newerLocal = local.lastStudyMs >= disk.lastStudyMs;
  const pickTopicText = (lMap: Record<string, string>, dMap: Record<string, string>) => {
    const out: Record<string, string> = {};
    for (const k of new Set([...Object.keys(lMap), ...Object.keys(dMap)])) {
      const lv = lMap[k] ?? "", dv = dMap[k] ?? "";
      if (!lv) out[k] = dv;
      else if (!dv) out[k] = lv;
      else if (lv === dv) out[k] = lv;
      else out[k] = (local.noteUpdated[k] ?? 0) >= (disk.noteUpdated[k] ?? 0) ? lv : dv;
    }
    return out;
  };

  const muddy: State["muddy"] = {};
  for (const k of new Set([...Object.keys(local.muddy), ...Object.keys(disk.muddy)])) {
    const lm = local.muddy[k], dm = disk.muddy[k];
    if (!lm) muddy[k] = dm;
    else if (!dm) muddy[k] = lm;
    else muddy[k] = lm.at >= dm.at ? { ...lm, resolved: lm.resolved || (lm.text === dm.text && dm.resolved) } : dm;
  }

  const srs: State["srs"] = { ...disk.srs };
  for (const [k, ls] of Object.entries(local.srs)) {
    const ds = srs[k];
    if (!ds || ls.reps > ds.reps || (ls.reps === ds.reps && ls.dueAt >= ds.dueAt)) srs[k] = ls;
  }

  const ex: State["ex"] = { ...disk.ex };
  for (const [k, le] of Object.entries(local.ex)) {
    const de = ex[k];
    if (!de || (le.passed && !de.passed) || (le.passed === de.passed && le.attempts >= de.attempts)) ex[k] = le;
  }

  const days: Record<string, number> = { ...disk.days };
  for (const [d, m] of Object.entries(local.days)) days[d] = Math.max(days[d] ?? 0, m);

  const noteUpdated: Record<string, number> = { ...disk.noteUpdated };
  for (const [k, t] of Object.entries(local.noteUpdated)) noteUpdated[k] = Math.max(noteUpdated[k] ?? 0, t);

  const done: Record<string, number> = { ...disk.done };
  for (const [k, t] of Object.entries(local.done)) done[k] = Math.min(done[k] ?? t, t);

  const visited: Record<string, number> = { ...disk.visited };
  for (const [k, t] of Object.entries(local.visited)) visited[k] = Math.min(visited[k] ?? t, t);

  const awarded: Record<string, number> = { ...disk.awarded };
  for (const [k, t] of Object.entries(local.awarded)) awarded[k] = Math.min(awarded[k] ?? t, t);

  const conf: State["conf"] = { ...disk.conf };
  for (const [k, lc] of Object.entries(local.conf)) conf[k] = { ...conf[k], ...lc };

  const plansById = new Map<string, State["plans"][number]>();
  for (const p of [...disk.plans, ...local.plans]) plansById.set(p.id, p);

  const sessionsByStart = new Map<number, State["sessions"][number]>();
  for (const x of [...disk.sessions, ...local.sessions]) sessionsByStart.set(x.start, x);

  return normalizeState({
    ...(newerLocal ? local : disk),
    xp: Math.max(local.xp, disk.xp),
    days,
    done,
    visited,
    awarded,
    noteUpdated,
    notes: pickTopicText(local.notes, disk.notes),
    guesses: pickTopicText(local.guesses, disk.guesses),
    links: pickTopicText(local.links, disk.links),
    linkTargets: pickTopicText(local.linkTargets, disk.linkTargets),
    connections: mergeById(local.connections, disk.connections),
    muddyList: mergeById(local.muddyList, disk.muddyList),
    highlights: mergeById(local.highlights, disk.highlights),
    srs,
    cellEdits: newerLocal ? { ...disk.cellEdits, ...local.cellEdits } : { ...local.cellEdits, ...disk.cellEdits },
    muddy,
    ex,
    conf,
    badges: [...new Set([...disk.badges, ...local.badges])],
    plans: [...plansById.values()].sort((a, b) => a.start - b.start),
    sessions: [...sessionsByStart.values()].sort((a, b) => a.start - b.start).slice(-200),
    lastByPath: newerLocal ? { ...disk.lastByPath, ...local.lastByPath } : { ...local.lastByPath, ...disk.lastByPath },
  });
}

export async function saveDiskNow(s: State, data: Data): Promise<StorageInfo | null> {
  if (!inTauri()) return null;
  return call<StorageInfo>("save_disk_state", {
    stateJson: JSON.stringify(s, null, 2),
    notes: buildNoteFiles(s, data),
  });
}

export async function initDiskSync(data: Data): Promise<void> {
  if (!inTauri()) return;
  try {
    const raw = await call<string | null>("load_disk_state");
    const local = getState();
    if (raw) {
      const disk = normalizeState(JSON.parse(raw));
      if (!hasProgress(local) && hasProgress(disk)) {
        replaceState(disk);
        toast({ kind: "info", title: "💾 Restored from disk", body: "Loaded your saved notes & progress from ~/.study-quest" });
        await saveDiskNow(disk, data);
        return;
      }
      if (hasProgress(disk)) {
        const merged = mergeStates(local, disk);
        if (JSON.stringify(merged) !== JSON.stringify(local)) replaceState(merged);
        await saveDiskNow(merged, data);
        return;
      }
    }
    await saveDiskNow(local, data);
  } catch { /* non-fatal: localStorage remains active */ }
}

export const resetDisk = () => (inTauri() ? call("reset_disk_state") : Promise.resolve());
export const getStorageInfo = () => (inTauri() ? call<StorageInfo>("storage_info") : Promise.resolve(null));
export const revealNotesFolder = () => (inTauri() ? call("reveal_notes") : Promise.resolve());
