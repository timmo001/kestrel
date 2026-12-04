Alerts now follow what each device asks for. Every browser, phone and desktop app picks its own: server problems, and each camera's kinds of event, including the people, vehicles and animals Kestrel's own detection finds.

## Notifications

- Settings has a new Notifications panel, for this device only. Notify me and Stop notifying are there now, in place of the item in the More menu.
- Pick which cameras alert this device and about what. By default that's PIR, people, vehicles and animals, with motion off. Changes save as you make them.
- Each alert says what and where, such as "Person at Front Door", and opens Recordings at that camera 5 seconds before it happened.
- A camera alerts each kind at most once every five minutes, and a newer alert replaces the last one for the same camera and kind.
- Server problems, such as a source losing its connection or a disk failing, still alert once as each starts, and can be turned off per device.
- Unpairing a device drops its push subscription and its alert rules with it.
- Alert rules go in backups.

## Desktop app

- The desktop app shows alerts as system notifications itself, by the rules saved in its window, and follows them again if the server drops the connection.

## CLI and agents

- `kestrel alerts` lists what each device is alerted to, and the `alerts` tool does the same in Code Mode and MCP.
- The API has `/api/alerts` for the rules, and `/api/alerts/live` for an app that shows its own alerts. See the API docs.
