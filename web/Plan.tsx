import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Spinner } from "@astryxdesign/core/Spinner";
import { StackItem } from "@astryxdesign/core/Stack";
import { Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { Decision, PlanView, SessionView } from "../src/views.ts";
import type { Shared } from "./App.tsx";
import { goTo, linkTo, type Loaded, messageOf, post } from "./client.ts";
import { Amount, Footing, Label, Struck } from "./marks.tsx";
import { answer, GROUPS, groundsOf, longDate, monthOf, newest, saidBy, usd } from "./words.ts";

const styles = stylex.create({
  // the verdict in the margin, the advice beside it; under each other once there is no room
  margin: { flexBasis: 152, flexShrink: 0, flexGrow: 0 },
  clauses: { flexBasis: 420, flexGrow: 1, minWidth: 0 },
  figure: { fontVariantNumeric: "tabular-nums" },
});

type Advice = PlanView["advice"][number];

export function Plan({ plan, isFalling, ...shared }: Shared & { plan: Loaded<PlanView>; isFalling: boolean }) {
  const { sessions } = shared.home;
  const last = newest(sessions);
  const current = sessions.find((s) => s.status === "open" || s.status === "next");
  if (!last) return <CheckIn {...shared} session={current!} />;
  if (plan.error) return <Banner status="error" title={plan.error} endContent={<Button label="Try again" size="sm" clickAction={plan.reload} />} />;
  if (!plan.data) return <Spinner size="lg" />;

  const { data } = plan;
  const isNewest = data.session === last.session;
  const [first, ...rest] = answer(data.advice);
  return (
    <VStack gap={6}>
      <HStack gap={3} justify="between" align="center" wrap="wrap">
        <SegmentedControl label="Check-in" value={String(data.session)} onChange={(n) => goTo({ page: "plan", session: Number(n) })}>
          {sessions.map((s) => <SegmentedControlItem key={s.session} value={String(s.session)} label={monthOf(s.date)} isDisabled={!s.reviewed} />)}
        </SegmentedControl>
        {current?.status === "next" && <Next {...shared} session={current} />}
      </HStack>
      {current?.status === "open" && <CheckIn {...shared} session={current} />}

      <VStack gap={2} maxWidth={720}>
        <Text color="secondary">{longDate(data.date)}: {data.title}</Text>
        <Heading level={1} type="display-2" textWrap="balance">{first}</Heading>
        {rest.length > 0 && <Text type="large" as="p">{rest.join(" ")}</Text>}
        <Text as="p" textWrap="pretty">{data.summary}</Text>
      </VStack>

      {GROUPS.map(({ name, verdicts, note }) => {
        const advice = data.advice.filter((a) => verdicts.includes(a.card.verdict));
        if (advice.length === 0) return null;
        return (
          <VStack key={name} gap={5}>
            <Divider />
            <HStack as="section" gap={5} wrap="wrap">
              <VStack gap={0.5} xstyle={styles.margin}>
                <Label level={2}>{name}</Label>
                <Text type="supporting">{note}</Text>
              </VStack>
              <VStack gap={6} xstyle={styles.clauses}>
                {advice.map((a) => (
                  <Clause key={a.card.kind} advice={a} session={data.session} isFalling={isFalling}
                    decision={data.decisions.find((d) => d.kind === a.card.kind)}
                    onDecided={isNewest ? (decisions) => plan.set({ ...data, decisions }) : undefined} />
                ))}
              </VStack>
            </HStack>
          </VStack>
        );
      })}

      {data.path.length > 0 && <Path plan={data} />}
    </VStack>
  );
}

const MAY_REFUSE = ["new", "holds", "holds_new_amount", "reopened"];

function Clause({ advice: { card }, session, isFalling, decision, onDecided }: {
  advice: Advice; session: number; isFalling: boolean; decision?: Decision; onDecided?: (all: Decision[]) => void;
}) {
  const [isAnswering, setAnswering] = useState(false);
  const isOver = card.verdict === "no_longer_holds";
  const [cause, ...others] = card.causes;
  return (
    <VStack as="article" gap={3}>
      <HStack gap={3} justify="between" align="start" wrap="wrap">
        <StackItem size="fill"><Heading level={3} type="display-3" textWrap="balance">{isOver ? <Struck isStriking={isFalling}>{card.title}</Struck> : card.title}</Heading></StackItem>
        <Amount of={card} />
      </HStack>
      <Footing premises={groundsOf(card)} isFalling={isFalling} />
      {(card.refusal || cause || decision) && <VStack gap={1}>
        {card.refusal && <Text as="p">{card.refusal.decided_by} said no before: “{card.refusal.reason}”</Text>}
        {cause && <Text as="p">{saidBy(cause.shared_by)}: “{cause.wording}”{others.length > 0 && ` ${others.length} more ${others.length === 1 ? "fact" : "facts"} changed it too.`}</Text>}
        {decision && <Text as="p" weight="semibold">{decision.decided_by} said {decision.choice === "declined" ? "no" : "yes"}: “{decision.reason}”</Text>}
      </VStack>}
      {isAnswering && onDecided
        ? <Refusal session={session} kind={card.kind} mayReturn={card.premises.some((p) => p.role === "refusal")} onClose={() => setAnswering(false)} onDecided={onDecided} />
        : (
          <HStack gap={2}>
            <Button label={`Why? ${card.title}`} size="sm" href={linkTo({ page: "plan", session, why: card.kind })}>Why?</Button>
            {onDecided && !decision && MAY_REFUSE.includes(card.verdict) && (
              <Button label={`Say no to: ${card.title}`} size="sm" variant="ghost" onClick={() => setAnswering(true)}>Say no</Button>
            )}
          </HStack>
        )}
    </VStack>
  );
}

function Refusal({ session, kind, mayReturn, onClose, onDecided }: { session: number; kind: string; mayReturn: boolean; onClose: () => void; onDecided: (all: Decision[]) => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const keep = async () => {
    if (!reason.trim()) return setError("Write a reason. The plan keeps it next to your answer.");
    try {
      onDecided((await post<{ decisions: Decision[] }>(`/sessions/${session}/decide`, { kind, choice: "declined", reason })).decisions);
      onClose();
    } catch (e) { setError(messageOf(e)); }
  };
  return (
    <VStack gap={2} maxWidth={460}>
      <TextInput label="Why not?" description={mayReturn ? "The plan keeps your reason and asks again only if later months run short." : "The plan keeps your reason and does not suggest this again."} placeholder={kind === "car_refi" ? "We don't want a longer debt." : undefined}
        value={reason} onChange={setReason} hasAutoFocus status={error ? { type: "error", message: error } : undefined} />
      <HStack gap={2}>
        <Button label="Keep this answer" size="sm" variant="primary" clickAction={keep} />
        <Button label="Cancel" size="sm" variant="ghost" onClick={onClose} />
      </HStack>
    </VStack>
  );
}

function Path({ plan }: { plan: PlanView }) {
  const now = plan.advice.flatMap((a) => a.card.premises).find((p) => p.metric === "steady_surplus")?.after;
  const steps = [...(now != null ? [{ kind: "now", title: "If nothing changes", steadySurplus: now }] : []), ...plan.path];
  return (
    <VStack gap={5}>
      <Divider />
      <VStack gap={3} maxWidth={620}>
        <Heading level={2}>What each step does for later months</Heading>
        <Table data={steps} idKey="kind" density="compact" columns={[
          { key: "title", header: "Step", renderCell: (s) => (s.kind === "now" ? s.title : `Then: ${s.title[0]!.toLowerCase()}${s.title.slice(1)}`) },
          { key: "steadySurplus", header: "Left each month", align: "end", renderCell: (s) => <Text hasTabularNumbers weight="semibold">{usd(s.steadySurplus)}</Text> },
        ]} />
      </VStack>
    </VStack>
  );
}

// --- a check-in that is not a plan yet ---------------------------------------------------------------

function useSteps({ reviewed, refresh, tell }: Shared) {
  const [error, setError] = useState<string | null>(null);
  const trying = (step: () => Promise<unknown>) => async () => {
    setError(null);
    try { await step(); } catch (e) { setError(messageOf(e)); }
  };
  return {
    error,
    open: (n: number) => trying(async () => { tell((await post<{ notice: string | null }>(`/sessions/${n}/open`)).notice); await refresh(); }),
    review: (n: number) => trying(async () => { await post(`/sessions/${n}/review`); await reviewed(n); }),
    play: (n: number) => trying(async () => { await post("/story", { through: n }); await reviewed(n); }),
  };
}

function Next({ session, ...shared }: Shared & { session: SessionView }) {
  const steps = useSteps(shared);
  const month = monthOf(session.date);
  return (
    <VStack gap={1}>
      <HStack gap={2} wrap="wrap">
        <Button label={`Open the ${month} check-in`} variant="primary" clickAction={steps.open(session.session)} />
        {shared.status.canRestart && <Button label={`Play ${month} for me`} clickAction={steps.play(session.session)} />}
      </HStack>
      {steps.error && <Banner status="error" title={steps.error} />}
    </VStack>
  );
}

function CheckIn({ session, ...shared }: Shared & { session: SessionView }) {
  const steps = useSteps(shared);
  const { status, home } = shared;
  const isFirst = session.session === 1;
  const last = home.sessions.length;
  if (session.status === "next") {
    return (
      <VStack gap={5} maxWidth={640} paddingBlock={6}>
        <VStack gap={2}>
          <Heading level={1} type="display-2">There is no plan yet</Heading>
          <Text type="large" as="p">Maya and Daniel each talk to their own assistant and approve what the family may know. The plan is built from those sentences only, and remembers which one each piece of advice stands on.</Text>
        </VStack>
        <HStack gap={2} wrap="wrap">
          <Button label="Open the first check-in" variant="primary" clickAction={steps.open(session.session)} />
          {status.canRestart && <Button label="Play all three check-ins for me" clickAction={steps.play(last)} />}
        </HStack>
        {steps.error && <Banner status="error" title={steps.error} />}
      </VStack>
    );
  }
  const people = session.shared.filter((f) => f.shared_by !== "statement");
  const statements = session.shared.length - people.length;
  const isReady = people.length > 0;
  return (
    <Card variant="muted" padding={5}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={isFirst ? 1 : 2} type="display-3">The {monthOf(session.date)} check-in is open</Heading>
          <Text as="p">
            {isReady ? "The family knows this so far. Check the plan once both of you have shared what matters." : "Nobody has shared anything yet. Tell your assistant what is new, then choose what the family may know."}
            {statements > 0 && ` ${statements} ${statements === 1 ? "fact" : "facts"} came from your statements.`}
          </Text>
        </VStack>
        {isReady && <VStack as="ul" gap={1.5}>{people.map((f) => <Text key={f.id} as={"li" as "p"}>{saidBy(f.shared_by)}: “{f.wording}”</Text>)}</VStack>}
        <HStack gap={2} wrap="wrap">
          <Button label={home.waiting > 0 ? `Go to your private room, ${home.waiting} waiting` : "Go to your private room"} variant={isReady ? "secondary" : "primary"} href={linkTo({ page: "room" })} />
          <Button label={isFirst ? "Build the first plan" : "Check what still holds"} variant={isReady ? "primary" : "secondary"} clickAction={steps.review(session.session)} />
          {status.canRestart && <Button label={`Play the rest of ${monthOf(session.date)} for me`} variant="ghost" clickAction={steps.play(session.session)} />}
        </HStack>
        {steps.error && <Banner status="error" title={steps.error} />}
      </VStack>
    </Card>
  );
}
