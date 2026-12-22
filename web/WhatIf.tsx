import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { useMediaQuery } from "@astryxdesign/core/hooks";
import { HStack } from "@astryxdesign/core/HStack";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import { measure } from "../src/agents/templates.ts";
import type { LiveFact } from "../src/engine/engine.ts";
import type { Change, WhatIf as Imagined } from "../src/household.ts";
import type { Shared } from "./App.tsx";
import { linkTo, messageOf, post, useLoad } from "./client.ts";
import { Amount, Struck } from "./marks.tsx";
import { capital, longDate, newest, usd, VERDICT } from "./words.ts";

const NARROW = "@media (max-width: 859px)";
const styles = stylex.create({
  wording: { flexGrow: 1, flexShrink: 1, flexBasis: 220 },
  desk: { flexDirection: { default: "row", [NARROW]: "column" }, alignItems: { default: "flex-start", [NARROW]: "stretch" } },
  facts: { flexGrow: 3, flexShrink: 1, flexBasis: { default: 0, [NARROW]: "auto" }, minWidth: 0 },
  result: { flexGrow: 2, flexShrink: 1, flexBasis: { default: 0, [NARROW]: "auto" }, minWidth: 0, position: { default: "sticky", [NARROW]: "static" }, top: 0 },
});

type Start = { session: number; date: string; facts: LiveFact[] } & Imagined;
type Day = NonNullable<Change["endsOn"]>;

/** Months counted from the check-in: the last day of the month `n` months later. */
const endOfMonth = (iso: string, n: number) => {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m + n, 0)).toISOString().slice(0, 10);
};

const HAS_END = new Set(["income", "benefit", "leave"]);

/** Questions families ask, made from the facts they have. */
function presets(facts: LiveFact[], date: string): { label: string; change: Change }[] {
  return facts.flatMap((f): { label: string; change: Change }[] => {
    if (f.kind === "income" && f.ends_on) return [{ label: `${f.person}'s contract does not end`, change: { id: f.id, endsOn: null } }, { label: `${f.person}'s contract is extended by six months`, change: { id: f.id, endsOn: endOfMonth(f.ends_on, 6) } }];
    if (f.kind === "income") return [{ label: `${f.person}'s pay ends next month`, change: { id: f.id, endsOn: endOfMonth(date, 1) } }];
    if (f.label === "rent" && f.value) return [{ label: "Rent goes up by 10%", change: { id: f.id, value: Math.round(f.value * 1.1) } }];
    if (f.label === "childcare" && f.value) return [{ label: "Childcare costs half as much", change: { id: f.id, value: Math.round(f.value / 2) } }];
    return [];
  });
}

export function WhatIf({ home }: Shared) {
  const last = newest(home.sessions);
  const start = useLoad<Start>(last ? "/what-if" : null, last?.hash);
  if (!last) {
    return (
      <VStack gap={3} maxWidth={640} align="start">
        <Heading level={1} type="display-2">There is no plan to try things on yet</Heading>
        <Text type="large" as="p">Finish the first check-in, then change any fact here and see which advice would fall.</Text>
        <Button label="Start the first check-in" variant="primary" href={linkTo({ page: "plan" })} />
      </VStack>
    );
  }
  if (start.error) return <Banner status="error" title={start.error} endContent={<Button label="Try again" size="sm" clickAction={start.reload} />} />;
  if (!start.data) return <Spinner size="lg" />;
  return <Desk key={start.data.session} start={start.data} />;
}

function Desk({ start }: { start: Start }) {
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [follow, setFollow] = useState<string[]>([]);
  const [result, setResult] = useState<Imagined>(start);
  const [error, setError] = useState<string | null>(null);
  const list = Object.values(changes);
  const isNarrow = useMediaQuery("(max-width: 859px)");

  const change = (fact: LiveFact, next: Omit<Change, "id">) => setChanges((all) => {
    const merged = { ...all[fact.id], id: fact.id, ...next };
    if (merged.value === fact.value) delete merged.value;
    if (merged.endsOn === fact.ends_on) delete merged.endsOn;
    const { [fact.id]: _, ...others } = all;
    return merged.value === undefined && merged.endsOn === undefined ? others : { ...others, [fact.id]: merged };
  });

  const asked = JSON.stringify({ changes: list, follow });
  useEffect(() => {
    let isLatest = true;
    const timer = setTimeout(() => {
      post<Imagined>("/what-if", JSON.parse(asked)).then(
        (next) => { if (isLatest) { setResult(next); setError(null); } },
        (e) => { if (isLatest) setError(messageOf(e)); },
      );
    }, 200);
    return () => { isLatest = false; clearTimeout(timer); };
  }, [asked]);

  const byId = new Map(start.facts.map((f) => [f.id, f]));
  // the panel speaks about the last answer, so until the next one comes it keeps the question that one was for
  const { asked: answered } = result;
  const moved = answered.changes.length > 0 ? result.verdicts.filter((v) => v.verdict !== "holds") : [];
  const isTouched = list.length > 0 || follow.length > 0;
  const facts = (
    <VStack key="facts" as="section" gap={3} xstyle={styles.facts}>
      <Heading level={2}>What the family knows</Heading>
      {start.facts.map((f) => <FactRow key={f.id} fact={f} change={changes[f.id]} moved={result.moved.find((m) => m.id === f.id)} onChange={(next) => change(f, next)} date={start.date} />)}
    </VStack>
  );
  const outcome = (
    <Card key="outcome" variant="muted" padding={5} xstyle={styles.result}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={2}>{answered.changes.length + answered.follow.length > 0 ? "Then" : "As things stand"}</Heading>
          <Money now={start.now} after={result.after} />
        </VStack>
        {result.offers.length > 0 && (
          <VStack gap={2}>
            <Text weight="semibold">If you also followed this advice</Text>
            {result.offers.map(({ kind, title }) => (
              <CheckboxInput key={kind} label={title} value={follow.includes(kind)} onChange={(isOn) => setFollow((all) => (isOn ? [...all, kind] : all.filter((k) => k !== kind)))} />
            ))}
          </VStack>
        )}
        <Divider />
        {answered.changes.length === 0 && <Text as="p">Change a fact, or choose a question above, to see which advice would fall.</Text>}
        {answered.changes.length > 0 && moved.length === 0 && <Text as="p">Every piece of advice would stay as it is.</Text>}
        {moved.map((v) => (
          <VStack key={v.kind} gap={0.5}>
            <Text weight="semibold">{VERDICT[v.verdict]}</Text>
            <HStack gap={2} justify="between" wrap="wrap">
              <Heading level={3}>{v.verdict === "no_longer_holds" ? <Struck>{v.title}</Struck> : v.title}</Heading>
              <Amount of={v} />
            </HStack>
            {v.causes.map((id) => byId.get(id)).filter((f) => f !== undefined).map((f) => <Text key={f.id} type="supporting">Because you changed: “{f.wording}”</Text>)}
          </VStack>
        ))}
      </VStack>
    </Card>
  );

  // on a phone the answer comes first, or nobody would see it change
  return (
    <VStack gap={5}>
      <VStack gap={1} maxWidth={680}>
        <Heading level={1} type="display-2">What if something changed?</Heading>
        <Text type="large" as="p">Change any fact the family knows on {longDate(start.date)}. This is a draft: nothing is saved, and nobody else sees it.</Text>
      </VStack>
      <HStack gap={2} wrap="wrap">
        {presets(start.facts, start.date).map(({ label, change: c }) => (
          <Button key={label} label={label} size="sm" onClick={() => setChanges({ [c.id]: c })} />
        ))}
        {isTouched && <Button label="Start over" size="sm" variant="ghost" onClick={() => { setChanges({}); setFollow([]); }} />}
      </HStack>
      {error && <Banner status="error" title={error} />}
      <HStack gap={6} xstyle={styles.desk}>
        {isNarrow ? [outcome, facts] : [facts, outcome]}
      </HStack>
    </VStack>
  );
}

function Money({ now, after }: Pick<Imagined, "now" | "after">) {
  const [was, is] = [measure("steady_surplus", now.steady_surplus ?? null), measure("steady_surplus", after.steady_surplus ?? null)];
  const [planned, months] = [now.months_until_empty, after.months_until_empty];
  return (
    <VStack gap={0.5}>
      <Text type="large" weight="semibold" as="p">{capital(is ?? "nobody knows what later months leave")}.</Text>
      {was && was !== is && <Text as="p">In the plan, {was}.</Text>}
      {months != null && (after.steady_surplus ?? 0) < 0 && <Text as="p">The savings would run out within {months} {months === 1 ? "month" : "months"}{planned != null && planned !== months && `, not within ${planned} as in the plan`}.</Text>}
    </VStack>
  );
}

function FactRow({ fact, change, moved, onChange, date }: { fact: LiveFact; change?: Change; moved?: Imagined["moved"][number]; onChange: (next: Omit<Change, "id">) => void; date: string }) {
  const isPercent = fact.kind === "leave";
  return (
    <VStack gap={3}>
      <Divider />
      <HStack gap={2} align="center" wrap="wrap">
        <Text as="p" weight={change || moved ? "semibold" : "normal"} xstyle={styles.wording}>“{fact.wording}”{change && " Changed in this draft."}{moved && (moved.startsOn ? ` In this draft it starts on ${longDate(moved.startsOn)}, once ${fact.person}'s pay ends.` : ` In this draft it never starts, because ${fact.person}'s pay does not end.`)}</Text>
        {fact.value !== null && (
          <NumberInput label={`${isPercent ? "Percent of pay" : "Dollars"}: ${fact.wording}`} isLabelHidden formatValue={isPercent ? (n) => `${n}%` : usd} isWheelEnabled={false} size="sm" width={92} min={0} max={1_000_000} value={change?.value ?? fact.value} onChange={(value) => onChange({ value })} />
        )}
        {HAS_END.has(fact.kind) && (
          <DateInput label={`Ends on: ${fact.wording}`} isLabelHidden placeholder="No end date" format={longDate} size="sm" width={196} min={date as Day as never} hasClear value={((change?.endsOn === undefined ? (moved?.endsOn ?? fact.ends_on) : change.endsOn) ?? undefined) as never} onChange={(endsOn) => onChange({ endsOn: endsOn ?? null })} />
        )}
      </HStack>
    </VStack>
  );
}
