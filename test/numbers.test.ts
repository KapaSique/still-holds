import { describe, expect, it } from "vitest";
import { checkNumbers } from "../src/agents/numbers.ts";

const SOURCE = ["Pay $780 a month, then $70 a month", "The card charges 23.9% a year.", "Savings last 6 months.", "My contract ends on 31 October.", "2027-10-05", "the month is $1,431 short"];

describe("checkNumbers", () => {
  it.each([
    ["No numbers at all."],
    ["The extra payment drops from $780 to $70."],
    ["At 23.9% the card is expensive."],
    ["Savings last 6 months, six at best."],
    ["The month is $1,431 short; 1,431 dollars is a lot."],
    ["Daniel's contract ends on October 31, 2027."],
    ["It changed on 5 October 2027."],
    ["One of you may want to talk first."],
  ])("accepts %s", (text) => expect(checkNumbers(text, [], SOURCE)).toBe(true));

  it.each([
    ["a changed digit", "The extra payment drops from $780 to $75."],
    ["a rounded sum", "The month is about $1,400 short."],
    ["thousands written with k", "The month is $1.4k short."],
    ["an invented percentage", "That is 91% less."],
    ["a number in words", "Savings last seven months."],
    ["a compound number in words", "Savings last twenty-four months."],
    ["a fraction in words", "Cut it by half."],
    ["a fraction sign", "Cut it by ½."],
    ["digits of another script", "Savings last ٦ months."],
    ["the right number with the wrong unit", "Savings last until you spend $6."],
    ["a percentage that was dollars", "Pay 70% of it."],
    ["a flipped sign", "You are at -$780 a month."],
    ["a unicode minus", "You are at \u2212$780 a month."],
    ["the wrong day", "The contract ends on 30 October."],
    ["the wrong month", "The contract ends in November."],
    ["the wrong year", "The contract ends in 2028."],
    ["a day of the month used as money", "You have $31 left."],
    ["European thousands", "The month is $1.431 short."],
  ])("rejects %s", (_, text) => expect(checkNumbers(text, [], SOURCE)).toBe(false));

  it("takes calculated values directly, whole or rounded", () => {
    expect(checkNumbers("Down to -$1,431, or 2.3 months.", [-1431, 2.3])).toBe(true);
    expect(checkNumbers("About 2 months.", [2.3])).toBe(true);
    expect(checkNumbers("Down to $1,431.", [-1431])).toBe(true);
    expect(checkNumbers("Up to -$1,431.", [1431])).toBe(false);
    expect(checkNumbers("$1,310, $780.", [1310, 780])).toBe(true);
  });
});
