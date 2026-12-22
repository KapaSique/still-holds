import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode, SVGProps } from "react";
import { amount } from "../src/agents/templates.ts";
import type { Saving, VerdictName } from "../src/engine/types.ts";
import type { PremiseView } from "../src/views.ts";
import { capital } from "./words.ts";

const giveWay = stylex.keyframes({ from: { transform: "rotate(0deg)" }, to: { transform: "rotate(var(--fall))" } });
const strike = stylex.keyframes({ from: { textDecorationColor: "transparent" } });

const styles = stylex.create({
  bar: { height: 7, flexGrow: 1, flexBasis: 0, backgroundColor: "var(--color-text-primary)" },
  tall: { height: 11 },
  fresh: { backgroundColor: "var(--color-info)" },
  unknown: {
    backgroundColor: "transparent",
    borderWidth: 2, borderStyle: "dashed", borderColor: "var(--color-border-control)",
  },
  broken: { backgroundColor: "var(--color-error)", transform: "rotate(var(--fall))" },
  // the two halves sag towards the gap, so the break reads without the colour
  left: { "--fall": "5deg", transformOrigin: "left top" },
  right: { "--fall": "-5deg", transformOrigin: "right top" },
  falling: {
    animationName: { default: giveWay, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "420ms", animationDelay: "500ms", animationFillMode: "backwards",
    animationTimingFunction: "cubic-bezier(.5,0,.9,.4)",
  },
  // room for the sag
  bars: { paddingBlockEnd: "var(--spacing-2)" },
  struck: { textDecorationLine: "line-through", textDecorationColor: "var(--color-error)", textDecorationThickness: "max(1px, .07em)" },
  striking: {
    animationName: { default: strike, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "200ms", animationDelay: "900ms", animationFillMode: "backwards",
  },
  written: { color: "var(--color-text-blue)", textDecorationLine: "none" },
  fallen: { color: "var(--color-text-red)" },
  said: { fontFamily: "var(--font-family-heading)", fontSize: "var(--font-size-lg)", lineHeight: 1.35 },
  mark: { width: 26, height: 26, flexShrink: 0 },
});

type Standing = "holds" | "fresh" | "broken" | "unknown";

const standing = ({ held, holds }: PremiseView): Standing =>
  (holds === null ? "unknown" : !holds ? "broken" : held === false ? "fresh" : "holds");

/** One bar of what the advice stands on. */
function Bar({ is, isTall, isFalling }: { is: Standing; isTall: boolean; isFalling: boolean }) {
  if (is !== "broken") {
    return <StackItem aria-hidden xstyle={[styles.bar, isTall && styles.tall, is === "fresh" && styles.fresh, is === "unknown" && styles.unknown]} />;
  }
  return <>
    <StackItem aria-hidden xstyle={[styles.bar, isTall && styles.tall, styles.broken, styles.left, isFalling && styles.falling]} />
    <StackItem aria-hidden xstyle={[styles.bar, isTall && styles.tall, styles.broken, styles.right, isFalling && styles.falling]} />
  </>;
}

/**
 * The advice stands on these. A premise that is no longer true breaks in two, is struck out, and says
 * what is true instead.
 */
export function Footing({ premises, isTall = false, isFalling = false }: { premises: PremiseView[]; isTall?: boolean; isFalling?: boolean }) {
  return (
    <Grid role="list" aria-label="What it stands on" columns={{ minWidth: 156, max: 3, repeat: "fill" }} columnGap={2} rowGap={3}>
      {premises.map((p) => {
        const is = standing(p);
        const now = p.afterText && p.afterText.toLowerCase() !== p.rule.toLowerCase() ? capital(p.afterText) : null;
        return (
          <VStack role="listitem" key={`${p.role}${p.group}${p.rule}`} gap={1}>
            <HStack gap={is === "broken" ? 1.5 : 0} xstyle={styles.bars}><Bar is={is} isTall={isTall} isFalling={isFalling} /></HStack>
            {is === "broken" ? <>
              <Text type="supporting" as="p"><VisuallyHidden>No longer true: </VisuallyHidden><Struck isStriking={isFalling}>{p.rule}</Struck></Text>
              {now && <Text type="supporting" weight="semibold" as="p" xstyle={styles.fallen}>Now: {lower(now)}</Text>}
            </> : <>
              <Text type="supporting" as="p">{p.rule}</Text>
              {is === "fresh" && <Text type="supporting" weight="semibold" as="p" xstyle={styles.written}>{now ? `Now: ${lower(now)}` : "Became true"}</Text>}
              {is === "unknown" && <Text type="supporting" weight="semibold" as="p">Nobody has said</Text>}
            </>}
          </VStack>
        );
      })}
    </Grid>
  );
}

const LIFE: Record<VerdictName, Standing> = {
  new: "fresh", reopened: "fresh", holds: "holds", holds_new_amount: "holds", done: "holds", no_longer_holds: "broken", needs_answer: "unknown",
};

/** The same bar as one stretch of an advice's life. */
export const Life = ({ verdict }: { verdict: VerdictName }) => (
  <HStack gap={verdict === "no_longer_holds" ? 1.5 : 0} xstyle={styles.bars}><Bar is={LIFE[verdict]} isTall={false} isFalling={false} /></HStack>
);

const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);

export function Struck({ children, isStriking = false }: { children: ReactNode; isStriking?: boolean }) {
  return <Text as={"del" as "span"} type="inherit" color="inherit" xstyle={[styles.struck, isStriking && styles.striking]}>{children}</Text>;
}

/** The amount as an amended line: the old one struck out, the new one written in after it. */
export function Amount({ of }: { of: { kind: string; verdict: VerdictName; amount_before: number | null; amount_after: number | null } & Saving }) {
  const { kind, verdict } = of;
  const was = amount(kind, of.amount_before, of.saving_before);
  const now = amount(kind, of.amount_after, of.saving_after);
  if (verdict === "holds_new_amount" && was && now) {
    return (
      <Text hasTabularNumbers>
        <VisuallyHidden>Was </VisuallyHidden><Struck>{was}</Struck>{" "}
        <VisuallyHidden>, now </VisuallyHidden><Text as={"ins" as "span"} type="inherit" weight="semibold" hasTabularNumbers xstyle={styles.written}>{now}</Text>
      </Text>
    );
  }
  if (verdict === "no_longer_holds" && was) return <Text hasTabularNumbers><VisuallyHidden>Was </VisuallyHidden><Struck>{was}</Struck></Text>;
  if (verdict === "done" && was) return <Text hasTabularNumbers color="secondary">was {was}</Text>;
  return now ? <Text hasTabularNumbers weight="semibold">{now}</Text> : null;
}

/** Names a part of the page without being louder than what is in it. */
export const Label = ({ level, children }: { level: 2 | 3; children: ReactNode }) => <Text as={`h${level}`} weight="semibold">{children}</Text>;

/** A sentence somebody approved, in the voice of the plan. */
export const Said = ({ children }: { children: ReactNode }) => <Text as="p" xstyle={styles.said}>{children}</Text>;

/** One line of the footing that holds, and one that gave way. */
export const Mark = (props: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 32 32" aria-hidden {...stylex.props(styles.mark)} {...props}>
    <rect x="3" y="7" width="26" height="5" fill="var(--color-text-primary)" />
    <path d="M3 18.5 14 20.7l-.9 4.9-10.1-2z M29 18.5 18 20.7l.9 4.9 10.1-2z" fill="var(--color-error)" />
  </svg>
);
