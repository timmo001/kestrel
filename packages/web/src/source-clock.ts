/** A source's clock as just read, local time with no zone, or null where it gave none. */
export interface SourceClock {
  readonly source: string;
  readonly clock: string | null;
}

/**
 * Gives the time now from each reading of the clocks, in the sources' order: by
 * the first source that has ever given a clock, carried on from how far ahead
 * of the browser's it last was while it gives none, so today doesn't jump to
 * the browser's day and back. The browser's time where none ever has.
 */
export const sourceTime = () => {
  const ahead = new Map<string, number>();

  return (readings: ReadonlyArray<SourceClock>, now: Date) => {
    for (const { source, clock } of readings) {
      if (clock !== null) {
        ahead.set(source, new Date(clock).getTime() - now.getTime());
      }
    }

    const first = readings.find(({ source }) => ahead.has(source));

    return new Date(now.getTime() + (ahead.get(first?.source ?? "") ?? 0));
  };
};
