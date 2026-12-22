import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { ChatComposer, ChatMessage, ChatMessageBubble, ChatMessageList } from "@astryxdesign/core/Chat";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Spinner } from "@astryxdesign/core/Spinner";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import type { ShareCard } from "../src/agents/cards.ts";
import type { RoomView } from "../src/views.ts";
import type { Shared } from "./App.tsx";
import { linkTo, messageOf, post, useLoad } from "./client.ts";
import { Label } from "./marks.tsx";
import { list, monthOf, saidBy } from "./words.ts";

const NARROW = "@media (max-width: 859px)";
const styles = stylex.create({
  room: { flexDirection: { default: "row", [NARROW]: "column" } },
  side: { flexGrow: 1, flexShrink: 1, flexBasis: { default: 0, [NARROW]: "auto" }, minWidth: 0 },
  record: { flexGrow: 1, flexShrink: 1, flexBasis: 180 },
  // a wall with some thickness: what is on one side is not on the other
  wall: {
    flexShrink: 0, alignSelf: "stretch", backgroundColor: "var(--color-text-primary)",
    width: { default: 10, [NARROW]: "auto" }, height: { default: "auto", [NARROW]: 10 },
  },
});

export function Room({ home, refresh, tell }: Shared) {
  const room = useLoad<RoomView>("/room", home.sessions.map((s) => `${s.status}${s.shared.length}`).join());
  const [error, setError] = useState<string | null>(null);
  const other = home.person === "Maya" ? "Daniel" : "Maya";

  if (!room.data) return room.error ? <Banner status="error" title={room.error} endContent={<Button label="Try again" size="sm" clickAction={room.reload} />} /> : <Spinner size="lg" />;
  const { data } = room;

  const send = async (path: string, body?: unknown) => {
    setError(null);
    try {
      const next = await post<RoomView>(path, body);
      room.set(next);
      tell(next.notice);
      void refresh();
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    }
  };

  const waiting = data.cards.filter((c) => c.status === "proposed");
  const approved = data.cards.filter((c) => c.status === "shared");
  const session = home.sessions.find((s) => s.session === data.session);
  const known = session?.shared.filter((f) => f.shared_by !== "statement") ?? [];
  return (
    <VStack gap={5}>
      <VStack gap={1} maxWidth={760}>
        <Heading level={1} type="display-2">{home.person}'s private room</Heading>
        <Text type="large" as="p">{other} cannot open this room. The family sees a sentence only after you approve it.</Text>
      </VStack>
      {error && <Banner status="error" title={error} />}
      <HStack gap={5} xstyle={styles.room}>
        <VStack as="section" gap={4} xstyle={styles.side}>
          <Heading level={2}>Between you and your assistant</Heading>
          <Talk room={data} send={send} />
          {data.kept.length > 0 && <>
            <Divider />
            <Collapsible defaultIsOpen={false} trigger={<Text weight="semibold">Kept in this room: {data.kept.length} {data.kept.length === 1 ? "note" : "notes"}</Text>}>
              <VStack as="ul" gap={2} paddingBlockStart={2}>{data.kept.map((note) => <Text key={note} as={"li" as "p"}>{note}</Text>)}</VStack>
            </Collapsible>
          </>}
        </VStack>
        <StackItem aria-hidden xstyle={styles.wall} />
        <VStack as="section" gap={4} xstyle={styles.side}>
          <Heading level={2}>What the family would see</Heading>
          {!session && <>
            <VStack gap={2} align="start">
              <Text as="p">No check-in is open, so there is nothing to share right now.</Text>
              <Button label="Go to the plan" size="sm" href={linkTo({ page: "plan" })} />
            </VStack>
            {approved.length > 0 && <VStack gap={2}>
              <Label level={3}>You have shared</Label>
              <VStack as="ul" gap={1.5}>{approved.map((c) => <Text key={c.id} as={"li" as "p"}>“{c.text}”</Text>)}</VStack>
            </VStack>}
          </>}
          {session && waiting.length === 0 && <Text as="p">{known.length > 0 ? "Nothing waits for your approval." : "Nothing yet. Tell your assistant what is new, and it will suggest sentences here."}</Text>}
          {waiting.some((c) => c.from !== "learning") && <Text as="p">Change the words if you like. Then share each sentence, or keep it here.</Text>}
          {waiting.map((card) => <Approval key={card.id} card={card} send={send} />)}
          {session && known.length > 0 && <>
            <Divider />
            <VStack gap={2} align="start">
              <Label level={3}>The family knows for {monthOf(session.date)}</Label>
              <VStack as="ul" gap={1.5}>{known.map((f) => <Text key={f.id} as={"li" as "p"}>{saidBy(f.shared_by)}: “{f.wording}”</Text>)}</VStack>
              <Button label="Go to the plan" size="sm" href={linkTo({ page: "plan" })} />
            </VStack>
          </>}
        </VStack>
      </HStack>
    </VStack>
  );
}

type Send = (path: string, body?: unknown) => Promise<boolean>;

function Talk({ room, send }: { room: RoomView; send: Send }) {
  const canTell = room.session !== null;
  const [wish, setMode] = useState<"tell" | "ask">("tell");
  const mode = canTell ? wish : "ask";
  const [draft, setDraft] = useState("");
  const [isBusy, setBusy] = useState(false);

  const submit = async (words: string) => {
    if (!words.trim() || isBusy) return;
    setBusy(true);
    if (await send(mode === "tell" ? "/room/say" : "/room/ask", mode === "tell" ? { text: words } : { question: words })) setDraft("");
    setBusy(false);
  };

  return (
    <VStack gap={3}>
      {room.lines.length > 0 && (
        <ChatMessageList align="top" density="compact">
          {room.lines.map((line, i) => (
            <ChatMessage key={i} sender={line.from === "assistant" ? "assistant" : "user"}>
              <ChatMessageBubble variant={line.from === "assistant" ? "ghost" : "filled"}
                metadata={line.found && line.found.length > 0 ? <Text type="supporting">Found in: {list(line.found.map((f) => `“${f}”`))}</Text> : undefined}>
                {line.text}
              </ChatMessageBubble>
            </ChatMessage>
          ))}
        </ChatMessageList>
      )}
      {room.suggestion && mode === "tell" && draft === "" && (
        <VStack gap={1} align="start">
          <Text type="supporting" as="p">A line from the example story: “{room.suggestion}”</Text>
          <Button label="Use this line" size="sm" onClick={() => setDraft(room.suggestion!)} />
        </VStack>
      )}
      <SegmentedControl label="What do you want to do?" size="sm" value={mode} onChange={(v) => setMode(v as "tell" | "ask")}>
        <SegmentedControlItem value="tell" label="Tell something new" isDisabled={!canTell} />
        <SegmentedControlItem value="ask" label="Ask about your notes" />
      </SegmentedControl>
      <ChatComposer elevation="none" value={draft} onChange={setDraft} onSubmit={submit} isDisabled={isBusy}
        placeholder={mode === "tell" ? "What is new? This stays in your room." : (room.example ?? "Ask about anything you said here.")} />
    </VStack>
  );
}

const withAmount = (card: ShareCard) => card.fact.value != null;

function Approval({ card, send }: { card: ShareCard; send: Send }) {
  const [text, setText] = useState(card.text);
  const [value, setValue] = useState(card.fact.value ?? 0);
  const [found, setFound] = useState({ recorded: card.recorded, unsaid: card.unsaid });
  const isChanged = text !== card.text || value !== (card.fact.value ?? 0);
  const approved = { text, ...(withAmount(card) ? { value } : {}) };

  // what the record would say follows the words while they are being changed
  useEffect(() => {
    if (!isChanged) return setFound({ recorded: card.recorded, unsaid: card.unsaid });
    let isLatest = true;
    const timer = setTimeout(() => {
      post<Pick<ShareCard, "recorded" | "unsaid">>(`/room/cards/${card.id}/check`, { text, ...(withAmount(card) ? { value } : {}) })
        .then((next) => { if (isLatest) setFound(next); }, () => {});
    }, 250);
    return () => { isLatest = false; clearTimeout(timer); };
  }, [card, text, value, isChanged]);

  const isPercent = card.fact.kind === "leave" || card.fact.kind === "debt_apr";
  // measured, not said: the family reads it as "Your spending shows", so nobody may reword it
  const isMeasured = card.from === "learning";
  return (
    <VStack as="article" gap={2}>
      {isMeasured
        ? <VStack gap={1}>
            <Text type="label" as="p">Learned from your spending. One of you decides for both</Text>
            <Text as="p">“{card.text}”</Text>
          </VStack>
        : <TextArea label="The sentence the family would read" isLabelHidden rows={2} value={text} onChange={setText}
            status={found.unsaid.length > 0 ? { type: "error", message: `The plan would also record ${list(found.unsaid)}, and this sentence does not say so. Add it, or keep the sentence private.` } : undefined} />}
      <HStack gap={4} align="start" wrap="wrap">
        {withAmount(card) && !isMeasured && <NumberInput label={isPercent ? "Percent" : "Amount in dollars"} width={150} size="sm" min={0} max={1_000_000} value={value} onChange={setValue} />}
        <VStack gap={0.5} xstyle={styles.record}>
          <Text type="label" as="p">The plan would record</Text>
          {found.recorded.map((line) => <Text key={line} as="p">{line}</Text>)}
        </VStack>
      </HStack>
      <HStack gap={2}>
        <Button label="Share with the family" size="sm" variant="primary" isDisabled={found.unsaid.length > 0 || !text.trim()} clickAction={async () => { await send(`/room/cards/${card.id}/share`, approved); }} />
        <Button label={isMeasured ? "Leave it out of the plan" : "Keep it private"} size="sm" clickAction={async () => { await send(`/room/cards/${card.id}/decline`); }} />
      </HStack>
      <Divider />
    </VStack>
  );
}
