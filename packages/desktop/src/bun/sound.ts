/**
 * Plays an alert's sound from the main process, which has no audio of its
 * own and keeps running after the window closes, through the system's
 * player: PipeWire's, PulseAudio's or ALSA's on Linux, whichever is there,
 * `afplay` on macOS, and Windows' own through PowerShell. The file's path
 * goes as an argument or in the environment, never into a command line. A
 * computer with no player stays quiet.
 */

const linuxPlayers = ["pw-play", "paplay", "aplay"] as const;

/** The command that plays `file` here, or none. */
const playerFor = (file: string): ReadonlyArray<string> | undefined => {
  switch (process.platform) {
    case "win32":
      return [
        "powershell",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(New-Object Media.SoundPlayer $env:KESTREL_SOUND).PlaySync()",
      ];
    case "darwin":
      return ["afplay", file];
    default: {
      const player = linuxPlayers.find((name) => Bun.which(name) !== null);

      return player === undefined ? undefined : [player, file];
    }
  }
};

/** Plays the WAV at `file` without waiting for it, or does nothing where it can't. */
export const playSound = (file: string) => {
  const command = playerFor(file);

  if (command === undefined) return;

  try {
    Bun.spawn([...command], {
      env: { ...process.env, KESTREL_SOUND: file },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
  } catch {
    // A player that's gone since, or won't start: the notification still shows
  }
};
