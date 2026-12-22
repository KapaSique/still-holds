import { describe, expect, it } from "vitest";
import { checkNumbers, saysDate } from "../src/agents/numbers.ts";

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
    ["One of you may want to talk first; march on."],
    ["It ends in october, or by Oct 31."],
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
    ["one in front of a unit", "Savings last one month."],
    ["a month in lower case", "The contract ends in november."],
    ["a short month", "The contract ends in Nov."],
    ["may as a month", "The contract ends in may."],
    ["four times in a word", "Quadruple the payment."],
    ["a doubling", "Doubling the payment would help."],
    ["a halving", "Halve the payment."],
    ["a fifth", "Set aside a fifth."],
    ["dollars read as months", "Savings last 70 months."],
  ])("rejects %s", (_, text) => expect(checkNumbers(text, [], SOURCE)).toBe(false));

  it("takes calculated values directly, whole or rounded", () => {
    expect(checkNumbers("Down to -$1,431, or 2.3 months.", [-1431, 2.3])).toBe(true);
    expect(checkNumbers("About 2 months.", [2.3])).toBe(true);
    expect(checkNumbers("Down to $1,431.", [-1431])).toBe(true);
    expect(checkNumbers("Up to -$1,431.", [1431])).toBe(false);
    expect(checkNumbers("$1,310, $780.", [1310, 780])).toBe(true);
  });
});

describe("saysDate", () => {
  const TODAY = "2027-04-12";
  it.each([
    ["in September", "2027-09-01"], ["until November", "2027-11-30"], ["on 31 October", "2027-10-31"], ["in January", "2028-01-01"],
    ["on 5 May", "2027-05-05"], ["from September 2029", "2029-09-01"], ["from april", "2027-04-01"],
  ])("%s says %s", (text, date) => expect(saysDate(text, date, TODAY)).toBe(true));

  it.each([
    ["soon", "2027-09-01"], ["in September", "2027-09-14"], ["on 15 October", "2027-10-31"], ["in September", "2029-09-01"],
    ["in September 2028", "2027-09-01"], ["in March", "2027-03-01"],
  ])("%s does not say %s", (text, date) => expect(saysDate(text, date, TODAY)).toBe(false));
});
