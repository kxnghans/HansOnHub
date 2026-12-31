# Keep HansOnHub running in the background

Use the standard setup command on your desktop: `npx @hansonhub/cli init --auto` (or `@hansonhub/cli@beta` on Beta). Pass `--no-service` to start without adding a login service (existing registrations stay intact). Plain `npx @hansonhub/cli` prints help and changes nothing.

HansOnHub installs for the current user, not as administrator/root: Windows Task Scheduler in your user session, macOS Aqua LaunchAgent, or Linux `systemd --user`. They survive terminal close and start at sign-in, but cannot wake a sleeping machine, run before login, or bypass OS lock. Linux hosts without a user manager use the normal local startup path.

The login service records runtime directories at install time so vault CLIs can find Node after a restart. After moving Node or a vault CLI, stop idle services and run `hansonhub service install` again. For paired hosts, `hansonhub doctor` and `hansonhub status` flag a missing or disabled login service. Standalone stdio warns on stderr when the paired daemon is unavailable. It cannot deliver live Portal requests.

A Windows supervisor waits for the prior process to close before restarting
it, backs off after failures, and stops retrying after five restarts in a
minute. A clean operator stop doesn't trigger a restart. On macOS launchd
paces failed restarts; on Linux systemd limits repeated starts. Routine
recovery leaves detached Chromium sessions available for reattachment.

- `hansonhub service status` reports whether a local definition exists; use
  `hansonhub status` to confirm the daemon is actually up and to identify its
  relay. Run `hansonhub doctor --fix` from that OS user session for stale locks, browser discovery, or client configuration. On an already paired device, keep its current relay and home.
- `hansonhub stop` stops the running daemon without removing its login
  registration. `hansonhub stop --with-browsers` also requests that managed
  Chromium profiles close gracefully.
- `hansonhub service uninstall` removes the registration. Stop any busy
  workflows or takeovers before servicing this installation.
- If an existing installation still has the previous Windows launcher,
  stop the daemon and run `hansonhub service install` from a durable CLI
  installation to refresh it. A second service requires both a separate HansOnHub home and a separate port.

Staged npm services do not self-update. Update checks still report a newer
version; use the newer package to explicitly reinstall the service when ready.

The 250 MiB idle RSS watchdog logs five numeric memory fields in local diagnostics and never interrupts an active Take Over.

## Release verification on each OS

On an isolated test account, run the npm setup, close its terminal, and
check health from a new terminal. Verify the registered launch target is
outside the temporary npm cache. Start a managed browser, repeat the normal
daemon recycle and confirm the new PID reattaches without a duplicate daemon.
Verify clean stop does not restart it, then sign out and back in to verify
login startup. Finally uninstall and confirm the service is no longer
registered. Test the Linux fallback on a host without a user manager.
