The Home Assistant integration now reaches Platinum on Home Assistant's quality scale: its code is checked with Home Assistant's strict type settings. Nothing changes in how it behaves.

## Home Assistant integration

- The integration is type-checked with mypy under Home Assistant's own strict settings, and CI runs the check alongside its lints and tests.
- Every method that replaces one of Home Assistant's is marked as an override, so a rename in Home Assistant shows up as an error rather than a quietly dead method.
- The camera controls and server activity readings are typed as possibly empty until their first read succeeds, which setup doesn't wait for. The code already handled that case; now the types say so too.
- The manifest now gives the integration's quality scale as Platinum.
