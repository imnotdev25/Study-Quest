// Clean conceptual key-term extraction and word-boundary matching for "Explain it back".

const NOISE_PREFIX =
  /^(step\s+\d+|input|output|note|notes|example|examples|answer|answers|why|common mistakes|goal|problem|problems|solution|solutions|hint|hints|result|results|interpretation|diagnostics|full loss|shape check|branching rule|getting one|meaning|route example|rl term|shapes used throughout|not run locally|main road|detour|llm connection|takeaway|takeaways|comparison|summary|warning|tip|starting point|quick retrieval|checks for understanding|pytorch exercise|debugging experiment|retrieval answers|check answers|for|end|then|else|if|while|return|break|continue|function|procedure|this book|a chinchilla)/i;

const PURE_SCALE = /^\d+(\.\d+)?\s*[kKmMbBtT]?(\s+users?)?$/;

export function extractKeyTerms(html: string): string[] {
  if (!html) return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("pre, code, .algo, .box-title, figure, thead, th, script, style").forEach((el) => el.remove());
  const firstP = doc.body.querySelector("p");
  if (firstP && /^\d+\s+minutes?:/i.test(firstP.textContent?.trim() ?? "")) firstP.remove();

  const scores = new Map<string, { label: string; score: number }>();
  const add = (raw: string, weight: number) => {
    const w = raw.replace(/\s+/g, " ").trim().replace(/[.:,?!;]+$/, "");
    if (w.length < 3 || w.length > 42) return;
    if (!/[a-zA-Z]/.test(w)) return;
    if (w.split(" ").length > 4) return;
    if (NOISE_PREFIX.test(w) || PURE_SCALE.test(w)) return;
    const key = w.toLowerCase();
    const prev = scores.get(key);
    scores.set(key, { label: prev ? prev.label : w, score: (prev?.score ?? 0) + weight });
  };

  doc.querySelectorAll("strong, b, dt").forEach((el) => {
    const inKeyBox = !!el.closest(".box-keyideas, .box-takeaways");
    add(el.textContent ?? "", inKeyBox ? 3 : 2);
  });

  doc.querySelectorAll("h2, h3").forEach((el) => {
    const txt = (el.textContent ?? "").replace(/^\d+\.\s*/, "");
    // Extract concise conceptual part before em-dash/colon if present
    const head = txt.split(/\s+[—–:]\s+/)[0] ?? txt;
    add(head, 1);
  });

  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((x) => x.label);
}

const norm = (s: string) => s.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");

export function matchesTerm(text: string, term: string): boolean {
  const hay = norm(text);
  const needle = norm(term).trim();
  if (!needle) return false;
  const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${esc}(s|es)?($|[^a-z0-9])`).test(hay);
}
