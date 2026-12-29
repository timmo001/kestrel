---
name: kestrel-release
description: Release Kestrel and roll it out, from the release notes and tag to restarting the installed server on its new package. Use when a change needs to reach the server, web app, Android app or CLI, when picking the next version, publishing a release, debugging the release jobs in the Build and package application workflow, or updating the installed app.
license: Apache-2.0
compatibility: Needs mise, Bun and the gh and kestrel Code Mode tools and SSH to the server machine, from the kestrel repository root.
---

# Releasing Kestrel

Only released versions are packaged, so anything Kestrel ships needs a
release to reach anyone: the server, the web app, the Android app, the CLI,
the sources, and the Home Assistant app, integration and connector. Docs,
CI, skills and the OpenCode plugin, which loads from `main`, need none.

Releases are part of this repository's rollout. A breaking release, one that
makes people change their setup, is agreed with the maintainer first.

## Release

The release's tag is the version: the code keeps `0.0.0`, the build sets
the tag in `packages/core/src/Version.ts` before it builds, and
timmo001/home-assistant-apps sets it in the app's `config.yaml`. Never bump
the version in code.

1. Pick the next version, with no `v`, from the latest release.
2. Make sure `main` holds everything for the release and is pushed, with
   `mise run check` and `mise run test` passing.
3. Write the release notes as [Notes](#notes) says. The build workflow
   copies them into the Home Assistant app's `CHANGELOG.md`.
4. Create the release with `gh.release_create`, tag and title the bare
   version, `target` the full SHA of the commit to release.
5. Watch the Build and package application run for the release in a
   background shell with `gh run watch <id> --exit-status`. It builds the
   Linux archives; from them it pushes the container images and
   dispatches to timmo001/home-assistant-apps straight away, without waiting
   for the other packages. Once the .deb and .rpm are done
   it attaches the archives, packages and their attestation, then
   publishes the Arch package and the AUR package. It also commits the app's
   changelog. Wait for the whole run to pass before installing.

The Android workflow publishes an APK only when the app changed since the last
one in the F-Droid index, as its App changes job's summary says. To publish
one anyway, or again after a failed run, dispatch it with `release-tag`.

## Notes

Write the notes with the `groundwork-release-notes` skill, from
`git log <last tag>..<commit to release>`. For Kestrel:

- Anything someone has to act on goes under `### Breaking` with how to update:
  a setting, environment variable, Home Assistant app option, or file or
  folder in the config or state folder that moves or changes shape, an API
  or Home Assistant entity change that breaks the integration, automations or
  scripts, a `kestrel` command or flag renamed or removed, a minimum version
  of Home Assistant or Android raised, or a package or platform dropped.
- In `### Other changes`, group what the sections above don't already
  explain by part: `**Server**:` (recording, sources, detection, alerts and
  backups), `**Web app**:`, `**Android app**:`, `**CLI**:`,
  `**Home Assistant**:` (the app, integration and connector) and `**Docs**:`.
  Dependency updates go in the part they change, in one line. Leave out a
  part with nothing left to say.
- Link new features to their page on
  [kestrel.timmo.dev](https://kestrel.timmo.dev), such as
  [Home Assistant](https://kestrel.timmo.dev/home-assistant) or
  [Running it](https://kestrel.timmo.dev/running).

## Install

The installation in use is the `kestrel-nvr-bin` Arch package on the
always-on server machine, run by the `kestrel-nvr.service` system unit. The
`dot-machines` skill says which machine that is and how to reach it. The
Home Assistant app is installed but dormant: leave it alone, and never
install or start it.

1. Wait for the machine to upgrade the package by itself, which takes a few
   minutes after the run publishes it: over SSH, `pacman -Q kestrel-nvr-bin`
   shows the new version.
2. The upgrade doesn't restart the server, so restart it over SSH with
   `sudo -n systemctl restart kestrel-nvr`, then check
   `systemctl is-active kestrel-nvr`.
3. `kestrel.status` shows it healthy, with its sources connected.

## Home Assistant

The integration in use is updated through `update.kestrel`. Installing it
changes nothing until Home Assistant restarts, and so does going back.

Never restart or stop Home Assistant without asking the maintainer right
before each time, not even to roll back or fix something. The same goes for
an update to Core, the Supervisor or the operating system, and for rebooting
the machine it runs on. A yes to a feature, a release or an install doesn't
cover it. Ask with why it's needed, roughly how long Home Assistant will be
away, and which automations and scripts are running or waiting, as a restart
cancels them. Until the answer comes, leave it installed and waiting.
