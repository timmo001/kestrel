/**
 * The H.264 level a small stream is marked at. The level tells a player how
 * much decoding to expect, and some cameras mark every stream at the most
 * there is: a Reolink sub stream of 640×480 says 5.1, and a player that only
 * decodes up to 4.1, such as a Google Nest Hub, gives up on it. ffmpeg can
 * mark it again without encoding it again, but its own `level=auto` doesn't
 * see the frame rate and assumes the most reference frames, so the level is
 * worked out here from what one ffmpeg run says of the stream.
 *
 * @module
 */

/**
 * H.264's levels (Rec. ITU-T H.264, table A-1), as `level_idc`, with the most
 * macroblocks a second, in a frame, and in the reference frames held.
 */
const levels = [
  [10, 1485, 99, 396],
  [11, 3000, 396, 900],
  [12, 6000, 396, 2376],
  [13, 11880, 396, 2376],
  [20, 11880, 396, 2376],
  [21, 19800, 792, 4752],
  [22, 20250, 1620, 8100],
  [30, 40500, 1620, 8100],
  [31, 108000, 3600, 18000],
  [32, 216000, 5120, 20480],
  [40, 245760, 8192, 32768],
  [42, 522240, 8704, 34816],
  [50, 589824, 22080, 110400],
  [51, 983040, 36864, 184320],
  [52, 2073600, 36864, 184320],
] as const;

/** The highest level left as it is: what common players decode, a Nest Hub among them. */
const playable = 41;

/** The rate taken for a stream that doesn't say a believable one. */
const usualRate = 30;

/**
 * The go2rtc source that copies one of its streams, marked at a level or as
 * it is, from the `templates` in its config. It asks for the video alone, so
 * it shares the connection the stream already has: asked for sound too, a sub
 * stream that takes its sound from the main one opens that as well.
 */
export const copySource = (stream: string, level: number | null) =>
  `ffmpeg:${stream}#input=at-once#video=level-${level ?? "kept"}`;

/**
 * The ffmpeg arguments that source names, for go2rtc's config: its API takes
 * no source with arguments of its own, only the names of ones in the config.
 * The level goes as its `level_idc`, since ffmpeg reads `3.0` as 3, not 30.
 * Home Assistant gives a stream 5 seconds to answer, so the input isn't
 * studied first, and the copy starts before the first key frame, which some
 * cameras send only every 4 seconds.
 */
export const templates = {
  "input/at-once":
    "-fflags nobuffer -flags low_delay -analyzeduration 0 -probesize 32 -timeout {timeout} -rtsp_flags prefer_tcp -i {input}",
  "level-kept": "-c:v copy -copyinkf:v",
  ...Object.fromEntries(
    levels.map(([level]) => [
      `level-${level}`,
      `-c:v copy -copyinkf:v -bsf:v h264_metadata=level=${level}`,
    ]),
  ),
};

/**
 * The level a small stream needs marking at before a player such as a Nest
 * Hub takes it, as its `level_idc`, or null to leave it as it is. Null alone
 * when it isn't H.264.
 */
export type Marking = { readonly level: number | null } | null;

/**
 * Reads the stream from ffmpeg's output with the `trace_headers` filter. None
 * when ffmpeg never got as far as the stream, so it's worth asking again.
 */
export const markingOf = (output: string): Marking | undefined => {
  const video = /Stream #\S+ Video: (\w+)(.*)/.exec(output);

  if (video === null) return undefined;

  if (video[1] !== "h264") return null;

  const field = (name: string) => {
    const value = new RegExp(`\\b${name}\\s+[01]+ = (\\d+)`).exec(output)?.[1];

    return value === undefined ? undefined : Number(value);
  };

  const sent = field("level_idc");
  const across = field("pic_width_in_mbs_minus1");
  const down = field("pic_height_in_map_units_minus1");

  if (sent === undefined || across === undefined || down === undefined) {
    return undefined;
  }

  const rates = (video[2] ?? "")
    .matchAll(/([\d.]+) (?:fps|tbr)\b/g)
    .map((each) => Number(each[1]))
    .filter((rate) => rate > 0 && rate <= 120)
    .toArray();

  const rate = rates.length === 0 ? usualRate : Math.max(...rates);
  // Interlaced video counts its height in pairs of macroblocks
  const rows = (down + 1) * (field("frame_mbs_only_flag") === 0 ? 2 : 1);
  const frame = (across + 1) * rows;
  const held = frame * (field("max_num_ref_frames") ?? 1);

  const needed =
    levels.find(
      ([, second, most, buffer]) =>
        frame * rate <= second && frame <= most && held <= buffer,
    )?.[0] ?? 52;

  return {
    level: sent >= needed && sent <= playable ? null : needed,
  };
};
