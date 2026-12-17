# IOTC Share V11.4 — Electron / Node.js

Cross-platform desktop application for Windows, Linux and macOS.

## Requirements
- Node.js 20. (Use an active LTS release.)
- npm

## Run
```bash
npm install
npm start
```

## Build installers
```bash
npm run build:win
npm run build:linux
npm run build:mac
```
Or `npm run build` to package for the current operating system. Output is written to `dist/`.

## V10 compatibility
The network engine implements the V10 NO-TLS `IOTC8` transfer framing:
- Authentication mode byte and optional PIN challenge.
- PBKDF2-SHA256 (250,000 rounds) and HMAC-SHA256 challenge proof.
- `IOTC8` header, UTF-8 filename, 64-bit file size, SHA-256 digest.
- Receiver approval byte (1=accept, 2=accept and trust).
- 64-bit resume offset, byte stream, final verification acknowledgement.

Both peers must use compatible settings and the same listening port. V10 settings are JSON and are retained at `IOTC_Share/data.log` under the platform app-data directory. On Windows this is `%APPDATA%\\IOTC_Share\\data.log`; on Linux/macOS it is under the user's app-data directory.

## Current implementation status
Implemented: Electron UI, device list, incoming approval, trusted peer PIN authentication, blocked IP hashes, single/multi-file transfer, resume offsets, SHA-256 verification, transfer history in memory, settings persistence, TCP listener, packaging configuration.

Not yet ported from the full V10 feature set: folder ZIP packaging/extraction, pause/cancel queue controls, per-device folder UI, CSV/XLSX/PDF export, Tailscale automatic discovery, diagnostics/ping, tray behavior, and persistent transfer-history storage. This is an initial V11 foundation, not a feature-complete replacement yet.

## Security / operational notes
- The app listens on all local interfaces. Restrict the port to your private LAN/Tailscale network with the OS firewall; do not expose it to the public internet.
- A manually added IP is not cryptographic device identity. PIN pairing and receiver approval should remain enabled for unknown peers.
- SHA-256 detects accidental or malicious transfer corruption; it does not authenticate the sender.
- No application TLS is enabled in this NO-TLS compatibility build. Tailscale's WireGuard tunnel encrypts traffic between tailnet devices.
- Review incoming files before opening them.


## V11.1 changes

- Fixed shutdown/restart ordering so active TCP connections are destroyed before the listener is closed.
- Added persistent transfer history (`history.json`) with an upper bound of 2,000 records.
- Added safer incoming filename normalization, including traversal and Windows reserved-name handling.
- Added checks for partial-file type before attempting resume.
- Added incoming connection concurrency and socket timeout limits.
- Added outgoing regular-file and configured maximum-size checks.
- Added validation for the listening port and receive folder settings.
- Added Node's built-in test suite (`npm test`).

### Validation status

JavaScript syntax checks and the built-in unit tests are included. Electron packaging and real V10-to-V11.1 transfer interoperability still need to be run on the target operating systems and two actual devices. This release does not claim that integration testing has been completed.


## V11.2 changes

- Added live transfer progress reporting in the send screen.
- Added a one-click clear-files action.
- Prevented concurrent incoming transfers from writing to the same partial/resume file.
- Added strict destination-IP validation before outgoing connections.
- Added request-batch limits (500 files and 100 destination devices per request).
- Added outgoing socket timeouts using the configured timeout setting.
- Updated the package version to `11.2.0`.
- Expanded automated tests for device validation, blocklist state, invalid destinations, and batch limits.

### Validation status

Run `npm test` to execute the included unit tests. JavaScript syntax checks are also run when preparing this archive. A real transfer test between V10 and V11.2, plus Electron packaging on Windows/Linux/macOS, remains necessary before treating this as a production release.


## V11.3 changes

- Added a configurable incoming-approval timeout (5–600 seconds); unanswered requests are rejected automatically.
- Added CSV export for transfer history.
- Added spreadsheet-formula injection protection and correct CSV escaping.
- Added stricter incoming file-size header validation using BigInt before numeric conversion.
- Added safer handling of receive-stream write errors.
- Removed deleted devices from the current send selection.
- Added automated tests for CSV quoting and formula protection.

### Validation status

Run `npm test` for the included automated tests. JavaScript syntax checks are included in release preparation. Actual V10 interoperability and packaged Electron builds still require testing on the target operating systems and two devices.


## V11.4 release hardening

- Trusted-device approvals are now persisted immediately, including the trusted sender/receiver lists.
- Adding/removing devices, changing the blocklist, and changing the pairing PIN now trigger settings persistence.
- Removing a device also clears its trust entries and custom display name.
- Application shutdown now waits for active TCP sockets to close before exiting.
- Added a `npm run check` syntax-validation command.
- Added regression tests for settings persistence and device removal.

## Release status — read before deployment

V11.4 is a **final source candidate**, not a claim of fully production-certified software. The included tests cover core logic, but this archive has not been packaged and exercised on Windows, Linux, and macOS, nor has real V10-to-V11.4 interoperability been verified in this environment. Folder transfer is still not implemented: the folder picker intentionally reports that limitation. Do not describe this build as fully complete until folder transfer, real network transfer, and platform packaging tests have passed.

### Build

```bash
npm install
npm run check
npm test
npm run build:win
npm run build:linux
npm run build:mac
```
