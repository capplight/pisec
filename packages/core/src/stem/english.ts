/**
 * English stemmer: a small, dependency-free implementation of the Snowball
 * English (Porter2) algorithm (https://snowballstem.org/algorithms/english/stemmer.html).
 * Snowball algorithms are published under the BSD-3-Clause license, compatible with MIT.
 */

const isV = (c: string | undefined) => c === "a" || c === "e" || c === "i" || c === "o" || c === "u" || c === "y";

const EXCEPTIONS: Record<string, string> = {
  skis: "ski", skies: "sky", dying: "die", lying: "lie", tying: "tie",
  idly: "idl", gently: "gentl", ugly: "ugli", early: "earli", only: "onli", singly: "singl",
  sky: "sky", news: "news", howe: "howe", atlas: "atlas", cosmos: "cosmos", bias: "bias", andes: "andes",
};
const EXCEPTIONS_1A = new Set(["inning", "outing", "canning", "herring", "earring", "proceed", "exceed", "succeed"]);
const DOUBLES = ["bb", "dd", "ff", "gg", "mm", "nn", "pp", "rr", "tt"];
const LI_ENDING = new Set(["c", "d", "e", "g", "h", "k", "m", "n", "r", "t"]);

function longestSuffix(w: string, list: string[]): string | null {
  let best: string | null = null;
  for (const s of list) if (w.endsWith(s) && (!best || s.length > best.length)) best = s;
  return best;
}

/** Vowel/consonant test that treats `Y` (consonant y) as a consonant. */
function vowelAt(w: string, i: number): boolean {
  return isV(w[i]);
}

function markRegion(w: string, from: number): number {
  for (let i = from + 1; i < w.length; i++) if (!vowelAt(w, i) && vowelAt(w, i - 1)) return i + 1;
  return w.length;
}

function endsShortSyllable(w: string): boolean {
  const n = w.length;
  if (n === 2) return vowelAt(w, 0) && !vowelAt(w, 1);
  if (n >= 3) {
    const c = w[n - 1];
    return !vowelAt(w, n - 3) && vowelAt(w, n - 2) && !vowelAt(w, n - 1) && c !== "w" && c !== "x" && c !== "Y";
  }
  return false;
}

function containsVowel(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (isV(s[i])) return true;
  return false;
}

export function stemEnglish(word: string): string {
  let w = word.toLowerCase();
  if (w.length <= 2) return w;
  if (EXCEPTIONS[w]) return EXCEPTIONS[w];
  if (w.startsWith("'")) w = w.slice(1);
  // consonant y
  if (w.startsWith("y")) w = "Y" + w.slice(1);
  for (let i = 1; i < w.length; i++) if (w[i] === "y" && isV(w[i - 1])) w = w.slice(0, i) + "Y" + w.slice(i + 1);

  let r1: number;
  const pre = ["gener", "commun", "arsen"].find((p) => w.startsWith(p));
  r1 = pre ? pre.length : markRegion(w, 0);
  const r2 = markRegion(w, r1);
  const inR1 = (suffixLen: number) => w.length - suffixLen >= r1;
  const inR2 = (suffixLen: number) => w.length - suffixLen >= r2;

  // Step 0
  const s0 = longestSuffix(w, ["'s'", "'s", "'"]);
  if (s0) w = w.slice(0, -s0.length);

  // Step 1a
  const s1a = longestSuffix(w, ["sses", "ied", "ies", "us", "ss", "s"]);
  if (s1a === "sses") w = w.slice(0, -2);
  else if (s1a === "ied" || s1a === "ies") w = w.length > 4 ? w.slice(0, -2) : w.slice(0, -1);
  else if (s1a === "s") {
    if (containsVowel(w.slice(0, -2))) w = w.slice(0, -1);
  }
  if (EXCEPTIONS_1A.has(w)) return w;

  // Step 1b
  const s1b = longestSuffix(w, ["eed", "eedly", "ed", "edly", "ing", "ingly"]);
  if (s1b === "eed" || s1b === "eedly") {
    if (inR1(s1b.length)) w = w.slice(0, -s1b.length) + "ee";
  } else if (s1b) {
    const stem = w.slice(0, -s1b.length);
    if (containsVowel(stem)) {
      w = stem;
      if (w.endsWith("at") || w.endsWith("bl") || w.endsWith("iz")) w += "e";
      else if (DOUBLES.some((d) => w.endsWith(d))) w = w.slice(0, -1);
      else if (r1 >= w.length && endsShortSyllable(w)) w += "e";
    }
  }

  // Step 1c
  if (w.length > 2 && (w.endsWith("y") || w.endsWith("Y")) && !isV(w[w.length - 2])) w = w.slice(0, -1) + "i";

  // Step 2
  const S2: Record<string, string> = {
    tional: "tion", enci: "ence", anci: "ance", abli: "able", entli: "ent", izer: "ize", ization: "ize",
    ational: "ate", ation: "ate", ator: "ate", alism: "al", aliti: "al", alli: "al", fulness: "ful",
    ousli: "ous", ousness: "ous", iveness: "ive", iviti: "ive", biliti: "ble", bli: "ble", ogi: "og",
    fulli: "ful", lessli: "less", li: "",
  };
  const s2 = longestSuffix(w, Object.keys(S2));
  if (s2 && inR1(s2.length)) {
    if (s2 === "ogi") {
      if (w[w.length - 4] === "l") w = w.slice(0, -3) + "og";
    } else if (s2 === "li") {
      if (LI_ENDING.has(w[w.length - 3])) w = w.slice(0, -2);
    } else w = w.slice(0, -s2.length) + S2[s2];
  }

  // Step 3
  const S3: Record<string, string> = { tional: "tion", ational: "ate", alize: "al", icate: "ic", iciti: "ic", ical: "ic", ful: "", ness: "", ative: "" };
  const s3 = longestSuffix(w, Object.keys(S3));
  if (s3 && inR1(s3.length)) {
    if (s3 === "ative") {
      if (inR2(5)) w = w.slice(0, -5);
    } else w = w.slice(0, -s3.length) + S3[s3];
  }

  // Step 4
  const S4 = ["al", "ance", "ence", "er", "ic", "able", "ible", "ant", "ement", "ment", "ent", "ism", "ate", "iti", "ous", "ive", "ize", "ion"];
  const s4 = longestSuffix(w, S4);
  if (s4 && inR2(s4.length)) {
    if (s4 === "ion") {
      const p = w[w.length - 4];
      if (p === "s" || p === "t") w = w.slice(0, -3);
    } else w = w.slice(0, -s4.length);
  }

  // Step 5
  if (w.endsWith("e")) {
    if (inR2(1) || (inR1(1) && !endsShortSyllable(w.slice(0, -1)))) w = w.slice(0, -1);
  } else if (w.endsWith("l") && inR2(1) && w[w.length - 2] === "l") {
    w = w.slice(0, -1);
  }
  return w.replace(/Y/g, "y");
}
