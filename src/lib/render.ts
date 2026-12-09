// Post-process generated HTML: KaTeX for math, highlight.js for Python, step-by-step reveal for quiz mode.
import katex from "katex";
import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";

hljs.registerLanguage("python", python);

export function renderMath(root: HTMLElement, macros: Record<string, string>) {
  root.querySelectorAll<HTMLElement>("span.math").forEach((el) => {
    if (el.dataset.done) return;
    const display = el.classList.contains("display");
    const tex = (el.textContent ?? "").trim().replace(/^\\[([]/, "").replace(/\\[)\]]$/, "");
    try {
      katex.render(tex, el, { displayMode: display, throwOnError: false, macros: { ...macros }, strict: "ignore" });
    } catch { /* leave the source visible */ }
    el.dataset.done = "1";
  });
}

export function highlight(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>("pre code.language-python").forEach((el) => {
    if (!el.dataset.highlighted) hljs.highlightElement(el);
  });
}

export const renderAll = (root: HTMLElement, macros: Record<string, string>) => {
  renderMath(root, macros);
  highlight(root);
  // Clean up Pandoc artifacts from \colorbox{codeinlinebg}{\texttt{\small ...}} and empty algo lines.
  root.querySelectorAll<HTMLElement>('span[style*="codeinlinebg"]').forEach((span) => {
    span.removeAttribute("style");
    span.classList.add("inline-code-wrap");
    const code = span.querySelector("code");
    if (code && code.textContent?.startsWith(" ")) code.textContent = code.textContent.trimStart();
  });
};

/** Re-highlight one code element after its text changed. */
export function rehighlight(el: HTMLElement, text: string) {
  delete el.dataset.highlighted;
  el.className = "language-python";
  el.textContent = text;
  hljs.highlightElement(el);
}

/** Quiz mode: derivations and algorithms reveal one step at a time; key-idea boxes hide until you've recalled them. */
export function makeQuiz(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>(".box-derive, .box-algobox, .box-expert, .box-deeper").forEach((box) => {
    const parts = Array.from(box.children).slice(1) as HTMLElement[];
    if (parts.length < 2) return;
    let shown = 1;
    parts.forEach((p, i) => (p.style.display = i < shown ? "" : "none"));
    const btn = document.createElement("button");
    btn.className = "reveal";
    const label = () => (btn.textContent = `Predict the next step, then reveal (${parts.length - shown} left)`);
    label();
    btn.onclick = () => {
      parts[shown].style.display = "";
      shown++;
      if (shown >= parts.length) btn.remove(); else label();
    };
    box.appendChild(btn);
  });
  root.querySelectorAll<HTMLElement>(".box-keyideas, .box-takeaways").forEach((box) => {
    const parts = Array.from(box.children).slice(1) as HTMLElement[];
    parts.forEach((p) => (p.style.display = "none"));
    const btn = document.createElement("button");
    btn.className = "reveal";
    btn.textContent = "Recall the key ideas out loud, then reveal";
    btn.onclick = () => { parts.forEach((p) => (p.style.display = "")); btn.remove(); };
    box.appendChild(btn);
  });
}

/** Tiny markdown for exercise prompts: `code`, **bold**, paragraphs. */
export function miniMd(s: string) {
  const esc = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc.replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .split(/\n{2,}/).map((p) => `<p>${p}</p>`).join("");
}

/** Markdown + KaTeX math + code-block renderer for user concept notes. */
export function renderNoteMd(src: string, macros: Record<string, string>): string {
  if (!src.trim()) return "";
  const slots: string[] = [];
  const hold = (html: string) => `\u0000SQ${slots.push(html) - 1}\u0000`;
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const katexHtml = (tex: string, displayMode: boolean) => {
    try {
      return katex.renderToString(tex.trim(), { displayMode, throwOnError: false, macros: { ...macros }, strict: "ignore" });
    } catch {
      return `<code>${esc(tex)}</code>`;
    }
  };

  let s = src.replace(/\r\n?/g, "\n");
  // 1. Fenced code blocks
  s = s.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const trimmed = code.replace(/\n$/, "");
    if (lang.toLowerCase() === "python" || lang.toLowerCase() === "py") {
      try {
        const hi = hljs.highlight(trimmed, { language: "python" }).value;
        return hold(`<pre class="code python"><code class="language-python hljs">${hi}</code></pre>`);
      } catch { /* fall back */ }
    }
    return hold(`<pre class="code text"><code>${esc(trimmed)}</code></pre>`);
  });
  // 2. Display math ($$...$$ and \[...\])
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => hold(`<div class="note-math-block">${katexHtml(tex, true)}</div>`));
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => hold(`<div class="note-math-block">${katexHtml(tex, true)}</div>`));
  // 3. Inline code (protect before inline math so `$100` in code isn't math)
  s = s.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  // 4. Inline math ($...$ and \(...\))
  s = s.replace(/\\\((.+?)\\\)/g, (_, tex) => hold(katexHtml(tex, false)));
  s = s.replace(/(^|[^\\])\$([^\n$]+?)\$/g, (_, pre, tex) => `${pre}${hold(katexHtml(tex, false))}`);

  const inline = (line: string) =>
    esc(line)
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");

  const blocks: string[] = [];
  const lines = s.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\u0000SQ\d+\u0000$/.test(line.trim())) { blocks.push(line.trim()); i++; continue; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) { const lvl = Math.min(4, h[1].length + 1); blocks.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`); i++; continue; }
    if (/^>\s?/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { q.push(inline(lines[i].replace(/^>\s?/, ""))); i++; }
      blocks.push(`<blockquote>${q.join("<br>")}</blockquote>`); continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) { items.push(`<li>${inline(lines[i].replace(/^[-*]\s+/, ""))}</li>`); i++; }
      blocks.push(`<ul>${items.join("")}</ul>`); continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) { items.push(`<li>${inline(lines[i].replace(/^\d+\.\s+/, ""))}</li>`); i++; }
      blocks.push(`<ol>${items.join("")}</ol>`); continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s+|>\s?|[-*]\s+|\d+\.\s+|\u0000SQ\d+\u0000$)/.test(lines[i])) {
      para.push(inline(lines[i])); i++;
    }
    blocks.push(`<p>${para.join("<br>")}</p>`);
  }
  return blocks.join("\n").replace(/\u0000SQ(\d+)\u0000/g, (_, idx) => slots[Number(idx)] ?? "");
}

export function ics(events: { title: string; start: number; minutes: number; desc?: string }[]) {
  const f = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Study Quest//EN", "CALSCALE:GREGORIAN"];
  events.forEach((e, i) => out.push("BEGIN:VEVENT", `UID:sq-${e.start}-${i}@studyquest`, `DTSTAMP:${f(Date.now())}`,
    `DTSTART:${f(e.start)}`, `DTEND:${f(e.start + e.minutes * 60000)}`, `SUMMARY:${esc(e.title)}`,
    `DESCRIPTION:${esc(e.desc ?? "")}`, "END:VEVENT"));
  out.push("END:VCALENDAR");
  return out.join("\r\n");
}
