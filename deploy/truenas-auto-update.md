# Automatic Watchlist updates on TrueNAS 25.04.2.6

The updater runs on TrueNAS, checks the registry for newer images used by the
Watchlist app, and asks TrueNAS to pull and redeploy only when an update exists.
No GitHub runner, incoming connection or API token is required. Existing app
YAML, environment variables and data mounts are retained.

## One-time setup

1. Copy `truenas-update.py` into a persistent dataset on TrueNAS, for example
   `/mnt/POOL/admin-scripts/truenas-update.py` (replace `POOL` with your pool).
   Keep this outside the Watchlist container's `/data` mount. Only administrators
   should be able to modify this file or its parent directory: it runs as root.
2. In the TrueNAS shell, run a check without deploying:

   ```sh
   sudo /usr/bin/python3 /mnt/POOL/admin-scripts/truenas-update.py --check
   ```

   Defaults assume the TrueNAS app ID is `watchlist` and Watchlist is reachable
   at `http://127.0.0.1:30089/health`, matching this repository's Compose file.
   If needed, find the ID with `sudo midclt call app.query` and use
   `--app YOUR_APP_ID`. For a different port or bind address, pass
   `--health-url http://YOUR_ADDRESS:YOUR_PORT/health`.
3. Run once without `--check` to apply any available update:

   ```sh
   sudo /usr/bin/python3 /mnt/POOL/admin-scripts/truenas-update.py
   ```

4. In **System Settings → Advanced → Cron Jobs**, add a job:

   - Description: `Update Watchlist`
   - Command: `/usr/bin/python3 /mnt/POOL/admin-scripts/truenas-update.py`
   - Run as user: `root`
   - Schedule: every 10 minutes (custom minute `*/10`, other fields `*`)
   - Enabled: yes
   - Hide standard output: yes
   - Hide standard error: no

   Include the same `--app` / `--health-url` options here if you used them above.
   Use **Run Now** once and confirm Watchlist opens normally. Configure TrueNAS
   notification/email delivery if you want cron failures delivered to you.

After a push to `main`, GitHub must finish tests and publish `latest`. The next
scheduled check then deploys it, with a brief interruption while the app restarts.
The updater does no builds on the laptop and doesn't restart an unchanged or
stopped app. It only updates images belonging to the selected app; if your custom
YAML contains additional services, their changed images can trigger redeployment
of that app too.

## Verification and limitations

This script targets **25.04.2.6**. It reads local image metadata using public
TrueNAS methods and checks public GHCR manifests directly with Python's standard
HTTP client. It compares the manifest index and platform digests with the locally
installed repository digest, then uses `app.pull_images` to deploy through
TrueNAS. No private TrueNAS registry-check methods are used. Temporary connection
failures are retried; a failed check never triggers deployment.

Only tagged, publicly readable `ghcr.io` images are supported. If the app includes
other registries, private images, or digest-pinned references, the check fails
without deploying. No saved TrueNAS registry credentials are read by this script.

Runs are locked to avoid overlapping updater jobs. A successful update must also
return `{"ok":true}` from Watchlist's health endpoint within two minutes. Failure
is reported on standard error with a nonzero exit status. Health failure does
not automatically roll back the image or database. Keep normal dataset backups;
an older container may be incompatible with a newer database schema.

The local tests use mocked TrueNAS calls. Installation and a live update on the
NAS still need verification during the one-time setup.

References:

- https://api.truenas.com/v25.04/api_methods_app.pull_images.html

Run the updater tests locally with:

```sh
python3 -m unittest discover -s deploy -p 'test_*.py'
```

## Replacing an earlier updater

Copy the revised `truenas-update.py` from your Mac to the same NAS path, then
rerun it with `--check`. For Justin's installed path:

```sh
# On the Mac (replace TRUENAS_IP):
scp /Users/justin/code/watchlist/deploy/truenas-update.py justin@TRUENAS_IP:/mnt/ssd/users/justin/truenas-update.py

# In the NAS SSH session:
sudo /usr/bin/python3 /mnt/ssd/users/justin/truenas-update.py --check
```

If a root cron job uses this path, protect the script and parent directory from
non-administrative writes. Existing cron commands do not need changing when the
replacement script is copied to their existing path.
