/**
 * Russian stemmer: a small, dependency-free implementation of the Snowball
 * Russian algorithm (https://snowballstem.org/algorithms/russian/stemmer.html).
 * Snowball algorithms are published under the BSD-3-Clause license, compatible with MIT.
 */

const VOWELS = new Set("аеиоуыэюя");

const PERFECTIVE_GERUND_1 = ["вшись", "вши", "в"]; // preceded by а/я
const PERFECTIVE_GERUND_2 = ["ившись", "ывшись", "ивши", "ывши", "ив", "ыв"];
const ADJECTIVE = ["ими", "ыми", "его", "ого", "ему", "ому", "ее", "ие", "ые", "ое", "ей", "ий", "ый", "ой", "ем", "им", "ым", "ом", "их", "ых", "ую", "юю", "ая", "яя", "ою", "ею"];
const PARTICIPLE_1 = ["ем", "нн", "вш", "ющ", "щ"]; // preceded by а/я
const PARTICIPLE_2 = ["ивш", "ывш", "ующ"];
const REFLEXIVE = ["ся", "сь"];
const VERB_1 = ["ла", "на", "ете", "йте", "ли", "й", "л", "ем", "н", "ло", "но", "ет", "ют", "ны", "ть", "ешь", "нно"]; // preceded by а/я
const VERB_2 = ["ила", "ыла", "ена", "ейте", "уйте", "ите", "или", "ыли", "ей", "уй", "ил", "ыл", "им", "ым", "ен", "ило", "ыло", "ено", "ят", "ует", "уют", "ит", "ыт", "ены", "ить", "ыть", "ишь", "ую", "ю"];
const NOUN = ["а", "ев", "ов", "ие", "ье", "е", "иями", "ями", "ами", "еи", "ии", "и", "ией", "ей", "ой", "ий", "й", "иям", "ям", "ием", "ем", "ам", "ом", "о", "у", "ах", "иях", "ях", "ы", "ь", "ию", "ью", "ю", "ия", "ья", "я"];
const SUPERLATIVE = ["ейше", "ейш"];
const DERIVATIONAL = ["ость", "ост"];

type Group = { endings: string[]; needAYa: boolean };

/** Longest ending (across groups) that ends `w` and starts at or after `limit`. */
function longest(w: string, limit: number, groups: Group[]): { len: number; needAYa: boolean } | null {
  let best: { len: number; needAYa: boolean } | null = null;
  for (const g of groups) {
    for (const e of g.endings) {
      if (e.length > (best?.len ?? 0) && w.length - e.length >= limit && w.endsWith(e)) best = { len: e.length, needAYa: g.needAYa };
    }
  }
  return best;
}

/** Removes the longest matching ending; for group-1 endings the preceding а/я (inside RV) must exist and stays. */
function removeEnding(w: string, rv: number, groups: Group[]): string | null {
  const m = longest(w, rv, groups);
  if (!m) return null;
  const start = w.length - m.len;
  if (m.needAYa) {
    if (start - 1 < rv) return null;
    const prev = w[start - 1];
    if (prev !== "а" && prev !== "я") return null;
  }
  return w.slice(0, start);
}

function regions(w: string): { rv: number; r2: number } {
  let rv = w.length;
  for (let i = 0; i < w.length; i++) if (VOWELS.has(w[i])) { rv = i + 1; break; }
  const after = (from: number) => {
    for (let i = from + 1; i < w.length; i++) if (!VOWELS.has(w[i]) && VOWELS.has(w[i - 1])) return i + 1;
    return w.length;
  };
  const r1 = after(0);
  // R1: after the first non-vowel following a vowel; R2: the same inside R1
  let r2 = w.length;
  for (let i = r1 + 1; i < w.length; i++) if (!VOWELS.has(w[i]) && VOWELS.has(w[i - 1])) { r2 = i + 1; break; }
  return { rv, r2 };
}

export function stemRussian(word: string): string {
  let w = word.toLowerCase().replace(/ё/g, "е");
  const { rv, r2 } = regions(w);
  if (rv >= w.length) return w;

  // Step 1
  let r = removeEnding(w, rv, [{ endings: PERFECTIVE_GERUND_1, needAYa: true }, { endings: PERFECTIVE_GERUND_2, needAYa: false }]);
  if (r !== null) {
    w = r;
  } else {
    r = removeEnding(w, rv, [{ endings: REFLEXIVE, needAYa: false }]);
    if (r !== null) w = r;
    r = removeEnding(w, rv, [{ endings: ADJECTIVE, needAYa: false }]);
    if (r !== null) {
      w = r;
      const p = removeEnding(w, rv, [{ endings: PARTICIPLE_1, needAYa: true }, { endings: PARTICIPLE_2, needAYa: false }]);
      if (p !== null) w = p;
    } else {
      r = removeEnding(w, rv, [{ endings: VERB_1, needAYa: true }, { endings: VERB_2, needAYa: false }]);
      if (r !== null) w = r;
      else {
        r = removeEnding(w, rv, [{ endings: NOUN, needAYa: false }]);
        if (r !== null) w = r;
      }
    }
  }

  // Step 2
  if (w.endsWith("и") && w.length - 1 >= rv) w = w.slice(0, -1);

  // Step 3: derivational ending inside R2
  r = removeEnding(w, Math.max(rv, r2), [{ endings: DERIVATIONAL, needAYa: false }]);
  if (r !== null) w = r;

  // Step 4
  const sup = longest(w, rv, [{ endings: SUPERLATIVE, needAYa: false }, { endings: ["н", "ь"], needAYa: false }]);
  if (sup) {
    const tail = w.slice(w.length - sup.len);
    if (tail === "ь") w = w.slice(0, -1);
    else if (tail === "н") {
      if (w.endsWith("нн") && w.length - 2 >= rv) w = w.slice(0, -1);
    } else {
      w = w.slice(0, -sup.len);
      if (w.endsWith("нн") && w.length - 2 >= rv) w = w.slice(0, -1);
    }
  }
  return w;
}
