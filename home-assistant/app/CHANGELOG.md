The Home Assistant integration now meets Home Assistant's Gold quality level: it starts its less useful entities turned off, and its docs cover setup, updates, supported devices, examples, known limitations and troubleshooting.

## Home Assistant integration

- **Entities that start off:** Memory used, CPU used, each server job's sensor and the picture settings (brightness, contrast and so on) start turned off on a new setup, as most people don't need them. Turn one on from the entity's settings. Entities you already have keep their current state.
- **Quality:** the integration's manifest now says Gold, and its `quality_scale.yaml` marks every Bronze, Silver and Gold rule done or exempt. Its tests cover 99% of the integration.

## Docs

- The Home Assistant page explains the address and pairing code that setup asks for, and how to reconfigure a server that moved.
- A table of supported devices shows what each kind of source gets: live video, detections and alerts, recordings and controls.
- New sections on how often each part updates, use cases, automation examples (a person at the door, a disk alarm, sending a camera to a preset), known limitations and troubleshooting.
