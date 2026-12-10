// "Adjust it": one-tap rewrites of any answer (shorter, harsher, funnier...), or the user's own typed instruction.
// Used in the browser (the chips) and on the server (the instruction sent to the AI).

export const ADJUSTS = [
  { id: "shorter", label: "✂ Shorter", how: "Make it much shorter and punchier: half the words or fewer, under 15 words." },
  { id: "harsher", label: "🔥 Harsher", how: "Make it harsher and more cutting. Hit the argument hard, with no softening words." },
  { id: "nicer", label: "🕊 Nicer", how: "Make it calmer and more respectful, but still firm and still winning the point." },
  { id: "funnier", label: "😂 Funnier", how: "Make it funny: a witty jab or a clever comparison the audience will laugh at." },
  { id: "facts", label: "📊 Add a fact", how: "Back it up with one concrete fact, number or example (search the web for current numbers) and say how recent it is." },
  { id: "simpler", label: "🧒 Simpler", how: "Use very plain, everyday words that anyone watching understands. No jargon." },
  { id: "question", label: "❓ As a question", how: "Turn it into one pointed question that puts them on the spot and corners them." },
  { id: "angle", label: "🔄 New angle", how: "Make the same point from a completely different angle or argument than this one." },
] as const;

export type AdjustId = (typeof ADJUSTS)[number]["id"] | "custom";

export const CUSTOM_MAX = 200;

/** The user's own past "my way" instructions, kept for one-tap reuse. */
export const MY_ADJUSTS_KEY = "dc.myAdjust";
export const MY_ADJUSTS_KEEP = 4;

export function readMyAdjusts(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).slice(0, MY_ADJUSTS_KEEP) : [];
  } catch {
    return [];
  }
}
