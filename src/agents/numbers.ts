const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** Quantities that say something about the money but have no digits to compare. */
const VAGUE = /\b(half|halves|halved|twice|double[ds]?|triple[ds]?|dozens?|quarters?|thirds?|hundreds?|thousands?|millions?)\b/gi;

type Unit = "money" | "percent" | "plain";
interface Said {
  amounts: { value: number; unit: Unit }[];
  /** "10" for a month, "10-31" for a day, "2027" for a year, "half" for a word. */
  marks: string[];
  readable: boolean;
}

/** Everything in a text that states a quantity or a date. */
function read(text: string): Said {
  const marks: string[] = [];
  const amounts: Said["amounts"] = [];
  const day = (m: number, d: string) => marks.push(String(m), `${m}-${Number(d)}`);
  const month = (name: string) => MONTHS.indexOf(name.toLowerCase()) + 1;
  const names = MONTHS.map((m) => m[0]!.toUpperCase() + m.slice(1)).join("|");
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
  // "one" is nearly always a pronoun
  take(new RegExp(`\\b(zero|${SMALL.slice(2).join("|")})\\b`, "gi"), (w) => amounts.push({ value: SMALL.indexOf(w!.toLowerCase()), unit: "plain" }));

  take(/(?<![\w)])(-?)(\$?)(-?)(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)([kKmM]\b)?(\s?(?:%|percent\b))?/g, (minus, dollar, inner, digits, scale, percent) => {
    const size = Number(digits!.replaceAll(",", "")) * (!scale ? 1 : /k/i.test(scale) ? 1e3 : 1e6);
    amounts.push({ value: minus || inner ? -size : size, unit: dollar ? "money" : percent ? "percent" : "plain" });
  });
  // whatever still looks like a number was written in a way we cannot compare
  return { amounts, marks, readable: !/\p{N}/u.test(rest) };
}

/** The plain numbers a sentence states, for example `[2800]` for "Plan on $2,800 a month from me." */
export const amountsIn = (text: string): number[] => read(text).amounts.map((a) => a.value);

/** Whether a sentence names the month of an ISO date. */
export const namesMonth = (text: string, date: string): boolean => read(text).marks.includes(String(Number(date.slice(5, 7))));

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
  const quoted = ({ value, unit }: Said["amounts"][number]) => amounts.some((a) => a.value === value && (a.unit === unit || unit === "plain" && a.unit !== "percent"));
  return said.readable && said.marks.every((m) => marks.has(m)) && said.amounts.every((a) => calculated(a.value) || quoted(a));
}
