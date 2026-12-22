import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { amount } from "../src/agents/templates.ts";
import type { PlanFile } from "../src/household.ts";
import type { SessionView } from "../src/views.ts";
import type { Shared } from "./App.tsx";
import { get, linkTo, messageOf } from "./client.ts";
import { Life } from "./marks.tsx";
import { longDate, monthOf, saidBy, VERDICT } from "./words.ts";

const styles = stylex.create({ stretch: { width: "25%" } });

export function Sessions({ home }: Shared) {
  const reviewed = home.sessions.filter((s) => s.reviewed);
  if (reviewed.length === 0) {
    return (
      <VStack gap={3} maxWidth={640} align="start">
        <Heading level={1} type="display-2">No check-ins yet</Heading>
        <Text type="large" as="p">Every check-in leaves a version of the plan here, with the facts it was built from.</Text>
        <Button label="Start the first check-in" variant="primary" href={linkTo({ page: "plan" })} />
      </VStack>
    );
  }
  const titles = new Map(reviewed.flatMap((s) => s.verdicts.map((v) => [v.kind, v.title] as const)));
  return (
    <VStack gap={6}>
      <VStack gap={1} maxWidth={640}>
        <Heading level={1} type="display-2">How each piece of advice has held up</Heading>
        <Text type="large" as="p">A line runs on while the advice holds and breaks where it fell. Nothing here is ever overwritten.</Text>
      </VStack>
      <Table density="compact" verticalAlign="top">
        <TableHeader>
          <TableRow>
            <TableHeaderCell>Advice</TableHeaderCell>
            {reviewed.map((s) => <TableHeaderCell key={s.session} xstyle={styles.stretch}><Link href={linkTo({ page: "plan", session: s.session })} type="inherit" hasUnderline>{monthOf(s.date)}</Link></TableHeaderCell>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...titles].map(([kind, title]) => (
            <TableRow key={kind}>
              <TableCell><Text weight="semibold">{title}</Text></TableCell>
              {reviewed.map((s) => {
                const v = s.verdicts.find((x) => x.kind === kind);
                if (!v) return <TableCell key={s.session}><VisuallyHidden>Not part of this plan</VisuallyHidden></TableCell>;
                const shown = v.verdict === "no_longer_holds" || v.verdict === "done" ? null : amount(kind, v.amount_after, v.saving_after);
                return (
                  <TableCell key={s.session}>
                    <VStack gap={1}>
                      <Life verdict={v.verdict} />
                      <Text type="supporting" as="p"><Text type="inherit" weight="semibold">{VERDICT[v.verdict]}</Text>{shown && `, ${shown}`}{v.refused && ". You said no"}</Text>
                    </VStack>
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {reviewed.toReversed().map((s) => <Version key={s.session} session={s} isSaving={home.saving} />)}
    </VStack>
  );
}

const short = (hash: string) => hash.slice(0, 12);

function Version({ session: s, isSaving }: { session: SessionView; isSaving: boolean }) {
  const [file, setFile] = useState<PlanFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = async () => {
    setError(null);
    try { setFile(await get<PlanFile>(`/sessions/${s.session}/file`)); } catch (e) { setError(messageOf(e)); }
  };
  const people = s.shared.filter((f) => f.shared_by !== "statement");
  return (
    <VStack as="section" gap={3}>
      <Divider />
      <VStack gap={0.5}>
        <Heading level={2}>{s.title}</Heading>
        <Text as="p">Version {s.session}, {longDate(s.date)}. {s.saved ? "Filed in Meko." : isSaving ? "Being filed in Meko now." : "Not filed in Meko yet."}</Text>
        {s.hash && <Text as="p">Its hash is <Text type="code">{short(s.hash)}</Text>{s.previous && <>, and it amends version {s.session - 1}, <Text type="code">{short(s.previous)}</Text></>}.</Text>}
      </VStack>
      <Collapsible defaultIsOpen={false} trigger={<Text weight="semibold">{s.shared.length} facts it added, {people.length} from the two of you</Text>}>
        <VStack as="ul" gap={1.5} paddingBlockStart={2}>
          {[...people, ...s.shared.filter((f) => f.shared_by === "statement")].map((f) => (
            <Text key={f.id} as={"li" as "p"}>{saidBy(f.shared_by)}: “{f.wording}”{f.replaces && <Text color="secondary"> It replaces “{f.replaces}”</Text>}</Text>
          ))}
        </VStack>
      </Collapsible>
      {s.saved && !file && <HStack><Button label="Read the file back from Meko" size="sm" clickAction={read} /></HStack>}
      {error && <Banner status="error" title={error} />}
      {file && (file.body
        ? <VStack gap={2}>
          <Text as="p" weight="semibold">{file.matches ? "What came back still has this hash, so nobody changed it." : "What came back does not have this hash. The file was changed."}</Text>
          <CodeBlock code={file.body} language="json" size="sm" width="100%" maxHeight={360} isWrapped />
        </VStack>
        : <Banner status="warning" title={file.message ?? "Meko does not have this file yet."} />)}
    </VStack>
  );
}
