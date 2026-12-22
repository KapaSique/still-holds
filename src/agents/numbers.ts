const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** Quantities that say something about the money but have no digits to compare. */
const VAGUE = /\b(half|halves?|halved|halving|twice|thrice|doubl(?:es?|ed|ing)|tripl(?:es?|ed|ing)|quadrupl(?:es?|ed|ing)|(?:two|three|four|five|ten)fold|couple|dozens?|quarters?|thirds?|fourths?|fifths?|sixths?|sevenths?|eighths?|ninths?|tenths?|hundreds?|thousands?|millions?)\b/gi;
/** "one" is nearly always a pronoun, but not in front of these. */
const COUNTED = "months?|years?|weeks?|days?|incomes?|earners?|child|baby|parents?|percent|dollars?|payments?";

type Unit = "money" | "percent" | "plain";
interface Said {
  amounts: { value: number; unit: Unit }[];
  /** "10" for a month, "10-31" for a day, "2027" for a year, "half" for a word. */
  marks: string[];
  readable: boolean;
}

/** Matches a word in any case, for patterns that must otherwise tell "May" from "may". */
const any = (word: string) => [...word].map((c) => `[${c}${c.toUpperCase()}]`).join("");

/** Everything in a text that states a quantity or a date. */
function read(text: string): Said {
  const marks: string[] = [];
  const amounts: Said["amounts"] = [];
  const day = (m: number, d: string) => marks.push(String(m), `${m}-${Number(d)}`);
  const month = (name: string) => MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3))) + 1;
  // "may" and "march" are months in lower case only where a date can stand
  const names = `${MONTHS.map((m) => `${any(m.slice(0, 3))}(?:${any(m.slice(3))})?`).filter((_, i) => i !== 2 && i !== 4).join("|")}|${any("sept")}|M(?:ar(?:ch)?|ay)|MA(?:R(?:CH)?|Y)|(?<=\\b(?:[Ii]n|[Bb]y|[Uu]ntil|[Tt]ill|[Ff]rom|[Ss]ince|[Oo]f|[Aa]fter|[Bb]efore|[Dd]uring|[Ee]arly|[Ll]ate) )(?:mar(?:ch)?|may)`;
  const take = (pattern: RegExp, use: (...groups: string[]) => void) => {
    rest = rest.replace(pattern, (...found) => (use(...found.slice(1, -2)), " "));
  };

  let rest = text.replace(/\u2212/g, "-");
  take(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (y, m, d) => { marks.push(y!); day(Number(m), d!); });
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${names})\\b`, "g"), (d, m) => day(month(m!), d!));
  take(new RegExp(`\\b(${names}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?!,\\d)`, "g"), (m, d) => day(month(m!), d!));
  take(new RegExp(`\\b(${names})\\b`, "g"), (m) => marks.push(String(month(m!))));
  take(/(?<![$\d.,])\b(20\d\d)\b(?![,.]?\d|%)/g, (y) => marks.push(y!));
  take(VAGUE, (word) => marks.push(word!.toLowerCase()));

  const tens = TENS.slice(2).join("|");
  const units = SMALL.slice(1, 10).join("|");
  take(new RegExp(`\\b(${tens})(?:[- ](${units}))?\\b`, "gi"), (t, u) =>
    amounts.push({ value: TENS.indexOf(t!.toLowerCase()) * 10 + (u ? SMALL.indexOf(u.toLowerCase()) : 0), unit: "plain" }));
  take(new RegExp(`\\b(one)(?=[- ](?:more |full |whole )?(?:${COUNTED})\\b)`, "gi"), () => amounts.push({ value: 1, unit: "plain" }));
  take(new RegExp(`\\b(zero|${SMALL.slice(2).join("|")})\\b`, "gi"), (w) => amounts.push({ value: SMALL.indexOf(w!.toLowerCase()), unit: "plain" }));

  take(/(?<![\w)])(-?)(\$?)(-?)(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)([kKmM]\b)?(\s?(?:%|percent\b|dollars?\b))?/g, (minus, dollar, inner, digits, scale, unit) => {
    const size = Number(digits!.replaceAll(",", "")) * (!scale ? 1 : /k/i.test(scale) ? 1e3 : 1e6);
    amounts.push({ value: minus || inner ? -size : size, unit: dollar || unit?.includes("dollar") ? "money" : unit ? "percent" : "plain" });
  });
  // whatever still looks like a number was written in a way we cannot compare
  return { amounts, marks, readable: !/\p{N}/u.test(rest) };
}

/** The plain numbers a sentence states, for example `[2800]` for "Plan on $2,800 a month from me." */
export const amountsIn = (text: string): number[] => read(text).amounts.map((a) => a.value);
export const percentsIn = (text: string): number[] => read(text).amounts.filter((a) => a.unit === "percent").map((a) => a.value);

/**
 * Whether a sentence gives an ISO date away: its month, its day unless that is the first or last of
 * the month, and its year unless the date falls within a year of `today`.
 */
export function saysDate(text: string, date: string, today: string): boolean {
  const { marks } = read(text);
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const days = marks.filter((m) => m.startsWith(`${month}-`));
  const edge = day === 1 || day === new Date(Date.UTC(year, month, 0)).getUTCDate();
  const years = marks.filter((m) => /^20\d\d$/.test(m));
  const soon = date >= `${today.slice(0, 7)}-01` && date <= `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  return marks.includes(String(month))
    && (days.length > 0 ? days.includes(`${month}-${day}`) : edge)
    && (years.length > 0 ? years.includes(String(year)) : soon);
}

/**
 * True when every number and date in `text` comes from `allowed` (calculated values) or from `sources`
 * (texts it may quote, where the unit has to match too). A text that fails is replaced by a template.
 * It does not judge whether the right number stands next to the right words.
 */
export function checkNumbers(text: string, allowed: number[], sources: string[] = []): boolean {
  const said = read(text);
  const known = sources.map(read);
  const marks = new Set(known.flatMap((s) => s.marks));
  const amounts = known.flatMap((s) => s.amounts);
  const calculated = (value: number) => allowed.some((a) => a === value || Math.round(a) === value || Math.abs(a) === value);
  const quoted = ({ value, unit }: Said["amounts"][number]) => amounts.some((a) => a.value === value && a.unit === unit);
  return said.readable && said.marks.every((m) => marks.has(m)) && said.amounts.every((a) => calculated(a.value) || quoted(a));
}
