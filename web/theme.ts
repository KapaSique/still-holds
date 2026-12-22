import { defineTheme } from "@astryxdesign/core/theme";

/**
 * Account-book green for the ground, one ink for everything that holds. Red and blue belong to the
 * plan only: struck out and written in. Slab letters for the advice, because advice stands on something.
 */
export const stillHolds = defineTheme({
  name: "still-holds",
  typography: {
    scale: { base: 15, ratio: 1.2 },
    body: { family: "Public Sans Variable", fallbacks: "Public Sans, system-ui, sans-serif" },
    heading: { family: "Zilla Slab", fallbacks: "Rockwell, Georgia, serif", weight: "semibold" },
    code: { family: "IBM Plex Mono", fallbacks: "ui-monospace, Menlo, monospace" },
  },
  radius: { base: 2, multiplier: 1 },
  motion: { character: "crisp" },
  components: { "top-nav-heading": { base: { fontFamily: "var(--font-family-heading)" } } },
  tokens: {
    "--text-large-weight": "400",
    "--color-background-body": ["#E3EBE5", "#0D1310"],
    "--color-background-surface": ["#FBFDFB", "#151D19"],
    "--color-background-card": ["#FBFDFB", "#151D19"],
    "--color-background-popover": ["#FFFFFF", "#1D2722"],
    "--color-background-muted": ["#EDF2EE", "#1D2722"],
    "--color-background-inverted": ["#15211B", "#E6EEE9"],
    "--color-neutral": ["#15211B14", "#E6EEE91F"],
    "--color-text-primary": ["#15211B", "#E6EEE9"],
    "--color-text-secondary": ["#4A5850", "#A8B7AE"],
    "--color-text-accent": ["#15211B", "#E6EEE9"],
    "--color-icon-primary": ["#15211B", "#E6EEE9"],
    "--color-icon-secondary": ["#4A5850", "#A8B7AE"],
    "--color-icon-accent": ["#15211B", "#E6EEE9"],
    "--color-accent": ["#15211B", "#E6EEE9"],
    "--color-accent-muted": ["#15211B1A", "#E6EEE926"],
    "--color-on-accent": ["#FBFDFB", "#0D1310"],
    "--color-border": ["#C6D2CA", "#2E3A34"],
    "--color-border-emphasized": ["#9DADA3", "#4B5A52"],
    "--color-border-control": ["#748379", "#74857B"],
    // struck out
    "--color-error": ["#A8261F", "#FF8F82"],
    "--color-on-error": ["#FFFFFF", "#0D1310"],
    "--color-text-red": ["#A8261F", "#FF8F82"],
    // written in
    "--color-info": ["#1D4A9E", "#93B5FF"],
    "--color-on-info": ["#FFFFFF", "#0D1310"],
    "--color-text-blue": ["#1D4A9E", "#93B5FF"],
    "--color-info-muted": ["#1D4A9E17", "#93B5FF1F"],
    "--color-warning-muted": ["#8A6A0024", "#E2C04824"],
    "--color-text-yellow": ["#5F4900", "#EBD07A"],
  },
});
