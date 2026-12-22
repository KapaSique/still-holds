import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Spinner } from "@astryxdesign/core/Spinner";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { ReactNode } from "react";
import type { PlanView, WhyView } from "../src/views.ts";
import { useLoad } from "./client.ts";
import { Amount, Footing, Label, Said } from "./marks.tsx";
import { groundsOf, longDate, VERDICT } from "./words.ts";

const FROM: Record<string, string> = { statement: "From a statement", learning: "Learned from your spending" };

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <VStack as="section" gap={2}><Label level={3}>{title}</Label>{children}</VStack>;
}

export function Why({ session, advice, isSaving, onClose }: { session: number; advice: PlanView["advice"][number]; isSaving: boolean; onClose: () => void }) {
  const why = useLoad<WhyView>(`/sessions/${session}/why/${advice.card.kind}`, isSaving);
  const { card } = advice;
  return (
    <VStack gap={5} paddingBlockEnd={6}>
      <VStack gap={1}>
        <HStack gap={3} justify="between" align="start">
          <StackItem size="fill"><Heading level={2} type="display-3" textWrap="balance">{card.title}</Heading></StackItem>
          <StackItem><Button label="Close" size="sm" onClick={onClose} /></StackItem>
        </HStack>
        <Text as="p"><Text weight="semibold">{VERDICT[card.verdict]}</Text>, <Amount of={card} /></Text>
      </VStack>

      <Part title={card.verdict === "reopened" ? "What your “no” stood on" : card.verdict === "done" ? "What it was for" : "What it stands on"}>
        <Footing isTall premises={groundsOf(card)} />
        {card.refusal && <Text as="p">{card.refusal.decided_by} said no before: “{card.refusal.reason}”</Text>}
      </Part>

      <Part title="What changed">
        {card.causes.length === 0 && <Text as="p">{card.verdict === "new" ? "Nothing yet. This is the first plan." : "Nothing it stands on has changed."}</Text>}
        {card.causes.map((f) => (
          <VStack key={f.id} gap={0.5}>
            <Said>“{f.wording}”</Said>
            <Text type="supporting">{FROM[f.shared_by] ?? `Shared by ${f.shared_by}`}, {longDate(f.happened_on)}</Text>
          </VStack>
        ))}
      </Part>

      <Part title={advice.agent === "Coordinator" ? "In the coordinator's words" : `In the ${advice.agent.toLowerCase()} specialist's words`}>
        <Text as="p" textWrap="pretty">{advice.text}</Text>
        <Text type="supporting">{advice.writtenBy === "model" ? "Worded by Claude. The numbers and the verdict come from the database." : "Worded from a template. The numbers and the verdict come from the database."}</Text>
      </Part>

      <Divider />
      {why.error && <Banner status="error" title={why.error} endContent={<Button label="Try again" size="sm" clickAction={why.reload} />} />}
      {!why.data && !why.error && <Spinner />}
      {why.data && <>
        <Collapsible defaultIsOpen={false} trigger={<Text weight="semibold">Check it yourself: {why.data.proof.length} queries</Text>}>
          <VStack gap={5} paddingBlockStart={3}>
            {why.data.proof.map(({ step, sql, rows }) => (
              <VStack key={step} gap={2}>
                <Text weight="semibold" as="p">{step}</Text>
                <CodeBlock code={sql} language="sql" size="sm" width="100%" isWrapped hasLanguageLabel={false} />
                <CodeBlock code={asTable(rows)} title="Answer" hasLanguageLabel={false} hasCopyButton={false} size="sm" width="100%" />
              </VStack>
            ))}
          </VStack>
        </Collapsible>
        <Collapsible defaultIsOpen={false} trigger={<Text weight="semibold">All {why.data.facts.length} facts behind the numbers</Text>}>
          <VStack as="ul" gap={2} paddingBlockStart={3}>
            {why.data.facts.map((f) => (
              <VStack as="li" key={f.id} gap={0}>
                <Text>“{f.wording}”</Text>
                <Text type="supporting">{FROM[f.shared_by] ?? `Shared by ${f.shared_by}`}, {longDate(f.happened_on)}</Text>
              </VStack>
            ))}
          </VStack>
        </Collapsible>
        <Collapsible defaultIsOpen={false} trigger={<Text weight="semibold">The specialist's record in Meko</Text>}>
          <Trace {...why.data.trace} isSaving={isSaving} />
        </Collapsible>
      </>}
    </VStack>
  );
}

const show = (value: unknown) => (value === null ? "null" : typeof value === "object" ? JSON.stringify(value) : String(value));

/** Laid out the way psql prints it. */
function asTable(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "(0 rows)";
  const names = Object.keys(rows[0]!);
  const lines = [names, ...rows.map((row) => names.map((name) => show(row[name])))];
  const widths = names.map((_, i) => Math.max(...lines.map((line) => line[i]!.length)));
  const [head, ...body] = lines.map((line) => line.map((cell, i) => cell.padEnd(widths[i]!)).join(" | ").trimEnd());
  return [head, widths.map((w) => "-".repeat(w)).join("-+-"), ...body].join("\n");
}

function Trace({ status, trace, message, isSaving }: WhyView["trace"] & { isSaving: boolean }) {
  if (status === "not_saved" && isSaving) return <VStack paddingBlockStart={3}><Text as="p">This record is being saved to Meko now.</Text></VStack>;
  if (!trace) return <VStack paddingBlockStart={3}><Text as="p">{message ?? (status === "still_writing" ? "Meko is still writing this record. Open it again in a minute." : "Meko has no record of this yet.")}</Text></VStack>;
  return (
    <VStack gap={4} paddingBlockStart={3}>
      {trace.input && <VStack gap={1}><Text weight="semibold">Asked</Text><Text as="p">{trace.input}</Text></VStack>}
      <VStack gap={1}><Text weight="semibold">Steps</Text>{trace.plan.map((step) => <Text key={step} as="p">{step}</Text>)}</VStack>
      <VStack gap={1}><Text weight="semibold">Reasoning</Text>{trace.reasoning.split("\n").map((line) => <Text key={line} as="p">{line}</Text>)}</VStack>
    </VStack>
  );
}
