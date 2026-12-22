import { AppShell } from "@astryxdesign/core/AppShell";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { Drawer } from "@astryxdesign/core/Drawer";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { useMediaQuery } from "@astryxdesign/core/hooks";
import { HStack } from "@astryxdesign/core/HStack";
import { Layout, LayoutContent, LayoutFooter, LayoutPanel } from "@astryxdesign/core/Layout";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { TopNav, TopNavHeading, TopNavItem } from "@astryxdesign/core/TopNav";
import { VStack } from "@astryxdesign/core/VStack";
import { useEffect, useState } from "react";
import type { HomeView, PlanView, StatusView } from "../src/views.ts";
import { enter, goTo, leave, linkTo, messageOf, post, useHome, useLoad, usePlace, useSignedIn, useStatus } from "./client.ts";
import { Footing, Mark } from "./marks.tsx";
import { Plan } from "./Plan.tsx";
import { Room } from "./Room.tsx";
import { Sessions } from "./Sessions.tsx";
import { WhatIf } from "./WhatIf.tsx";
import { Why } from "./Why.tsx";
import { newest } from "./words.ts";

export function App() {
  const signedIn = useSignedIn();
  const status = useStatus();
  if (status.error) {
    return <Center minHeight="100dvh"><EmptyState title="Still Holds did not answer" description={status.error} actions={<Button label="Try again" variant="primary" clickAction={status.reload} />} /></Center>;
  }
  if (!status.data) return <Center minHeight="100dvh"><Spinner size="lg" /></Center>;
  return signedIn ? <Household status={status.data} /> : <Door status={status.data} />;
}

/** On every screen, the door included. */
function Footer({ status }: { status: StatusView }) {
  const hasRoom = useMediaQuery("(min-width: 640px)");
  return (
    <LayoutFooter hasDivider padding={3}>
      <HStack gap={3} paddingInline={2} justify="between" wrap="wrap">
        <Text type="supporting" weight="semibold">{status.disclaimer}</Text>
        {/* where typed words go is no detail, so it stays on a phone too */}
        {status.hasWriter && <Text type="supporting">Claude is on: what you type and share here goes to Anthropic.</Text>}
        {hasRoom && status.mode === "stand-in" && <Text type="supporting">Meko is played by a stand-in here{status.hasWriter ? "." : ", so nothing leaves this computer."}</Text>}
      </HStack>
    </LayoutFooter>
  );
}

// Both adults read this before either has shared anything, so it must not come from their story.
const EXAMPLE = { group: 1, role: "reason", op: "=", metric: "", threshold: 0, before: null, after: null, beforeText: null } as const;

function Door({ status }: { status: StatusView }) {
  const [error, setError] = useState<string | null>(null);
  const come = async (person: string) => {
    setError(null);
    try { await enter(person); } catch (e) { setError(messageOf(e)); }
  };
  return (
    <AppShell topNav={<TopNav heading={<TopNavHeading heading="Still Holds" logo={<Mark />} />} />} mobileNav={false}>
      <Layout
        contentWidth={960}
        footer={<Footer status={status} />}
        content={
          <LayoutContent padding={5}>
            <VStack gap={8} paddingBlock={6} maxWidth={680}>
              <VStack gap={3}>
                <Heading level={1} type="display-1" textWrap="balance">Life changed. Which advice still holds?</Heading>
                <Text type="large" as="p" textWrap="pretty">
                  Still Holds remembers what each piece of advice stood on. When a fact gives way, you see which advice went with it, and which did not.
                </Text>
              </VStack>
              <VStack gap={3}>
                <Heading level={2}>Pay extra on the credit card</Heading>
                <Footing isTall isFalling premises={[
                  { ...EXAMPLE, rule: "The card charges 10% a year or more", held: true, holds: true, afterText: null },
                  { ...EXAMPLE, rule: "Later months do not run short", held: true, holds: false, afterText: "later months fall $90 short" },
                ]} />
              </VStack>
              <VStack gap={3}>
                <Heading level={2}>Who is here?</Heading>
                <HStack gap={2} wrap="wrap">
                  {status.people.map((person) => <Button key={person} label={`I am ${person}`} variant="primary" size="lg" clickAction={() => come(person)} />)}
                </HStack>
                <Text as="p" color="secondary">Each of them has a private room the other cannot open. To be both, open this page in a second tab.</Text>
                {error && <Banner status="error" title={error} />}
              </VStack>
            </VStack>
          </LayoutContent>
        }
      />
    </AppShell>
  );
}

/** What a screen needs from the whole: the check-ins, and what to do once one of them moved on. */
export interface Shared {
  status: StatusView;
  home: HomeView;
  refresh: () => Promise<void>;
  /** Says what went wrong in a private room, or takes the message away. */
  tell: (notice: string | null) => void;
  /** Shows the plan of a check-in that was reviewed just now. */
  reviewed: (session: number) => Promise<void>;
}

function Household({ status }: { status: StatusView }) {
  const { data: home, error, reload } = useHome(true);
  const place = usePlace();
  const isWide = useMediaQuery("(min-width: 1120px)");
  const isRoomy = useMediaQuery("(min-width: 640px)");
  const [notice, setNotice] = useState<string | null>(null);
  const [falling, setFalling] = useState<number | null>(null);

  const session = home && place.page === "plan" ? (home.sessions.find((s) => s.session === place.session && s.reviewed) ?? newest(home.sessions)) : undefined;
  const plan = useLoad<PlanView>(session ? `/sessions/${session.session}/plan` : null, `${session?.hash} ${session?.saved} ${home?.saving}`);

  useEffect(() => {
    if (falling === null || plan.data?.session !== falling) return;
    const timer = setTimeout(() => setFalling(null), 2500);
    return () => clearTimeout(timer);
  }, [falling, plan.data]);

  async function saveAgain() {
    setNotice(null);
    try { await post("/save"); } catch (e) { setNotice(messageOf(e)); }
    await reload();
  }

  if (!home) {
    return <Center minHeight="100dvh">{error ? <EmptyState title="Your household did not load" description={error} actions={<Button label="Try again" variant="primary" clickAction={reload} />} /> : <Spinner size="lg" />}</Center>;
  }

  const shared: Shared = {
    status, home, refresh: reload, tell: setNotice,
    reviewed: async (n) => {
      setFalling(n);
      await reload();
      goTo({ page: "plan", session: n });
    },
  };
  const asked = place.page === "plan" && place.why ? plan.data?.advice.find((a) => a.card.kind === place.why) : undefined;
  const closeWhy = () => goTo({ page: "plan", session: session?.session });
  const why = asked && session ? <Why session={session.session} advice={asked} isSaving={home.saving} onClose={closeWhy} /> : null;
  // while a save is running nothing is wrong yet
  const shownNotice = notice ?? (home.saving ? null : home.unsaved);

  const nav = [
    { page: "plan", label: "What still holds" },
    { page: "room", label: home.waiting > 0 ? `Private room (${home.waiting})` : "Private room" },
    { page: "sessions", label: "Check-ins" },
    { page: "what-if", label: "What if" },
  ] as const;

  return (
    <AppShell
      topNav={
        <TopNav
          heading={<TopNavHeading heading="Still Holds" logo={<Mark />} headingHref={linkTo({ page: "plan" })} />}
          startContent={nav.map(({ page, label }) => <TopNavItem key={page} label={label} href={linkTo({ page })} isSelected={place.page === page} />)}
          endContent={<HStack gap={2} align="center">
            <HStack gap={1.5} align="center" role="status">{home.saving && <><Spinner size="sm" aria-hidden /><Text type="supporting">{isRoomy ? "Saving to Meko" : "Saving"}</Text></>}</HStack>
            <Text weight="semibold">{home.person}</Text><Button label="Leave" size="sm" clickAction={leave} />
          </HStack>}
        />
      }
    >
      <Layout
        contentWidth={why && isWide ? 1240 : 960}
        footer={<Footer status={status} />}
        end={why && isWide ? <LayoutPanel width={480} hasDivider label="Why?" padding={5}>{why}</LayoutPanel> : undefined}
        content={
          // a new key starts the next screen at its top
          <LayoutContent key={`${place.page} ${session?.session}`} padding={5}>
            <VStack gap={5} paddingBlockEnd={8}>
              {shownNotice && <Banner status="warning" title="Meko does not have all of it yet" description={shownNotice} endContent={<Button label="Try saving again" size="sm" clickAction={saveAgain} />} />}
              {error && <Banner status="error" title={error} />}
              {place.page === "plan" && <Plan {...shared} plan={plan} isFalling={falling !== null && falling === plan.data?.session} />}
              {place.page === "room" && <Room {...shared} />}
              {place.page === "sessions" && <Sessions {...shared} />}
              {place.page === "what-if" && <WhatIf {...shared} />}
            </VStack>
          </LayoutContent>
        }
      />
      {!isWide && (
        <Drawer isOpen={why !== null} onOpenChange={(open) => { if (!open) closeWhy(); }} label="Why?" width={480} padding={5} experimental={{ isFullWidthOnMobile: true }}>
          {why}
        </Drawer>
      )}
    </AppShell>
  );
}
