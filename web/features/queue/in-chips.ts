// (Stage 9.9q) Which items are the composer's queued chips (./Chips.tsx): a queued message, not a queued write (a
// compaction summary or reset, which cannot be moved nor withdrawn). The log draws none of them (web/features/transcript
// shown.ts): a queued message shows once, as its chip.

/** Whether `item` is shown as a queued chip in the composer (and so not in the log). */
export const inChips = (item: { queued?: unknown; mode?: unknown } | null | undefined): boolean => !!item && !!item.queued && item.mode !== "write";
