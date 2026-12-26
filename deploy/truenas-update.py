#!/usr/bin/env python3
"""Watchlist image updater for TrueNAS Community Edition 25.04.2.6.

Run as root on TrueNAS. Uses only Python's standard library and midclt.
"""
import argparse
import fcntl
import json
import subprocess
import sys
import time
import urllib.request
import urllib.parse
import hashlib
import http.client


def call(method, *args, job=False):
    command = ["/usr/bin/midclt", "call"]
    if job:
        command.append("-job")
    command.extend([method, *(json.dumps(arg) for arg in args)])
    result = subprocess.run(command, check=True, capture_output=True, text=True,
                            timeout=1800 if job else 180)
    return json.loads(result.stdout)


def registry_digests(reference):
    """Read a public GHCR tag, including its multi-platform manifest digests."""
    if not reference.startswith("ghcr.io/") or "@" in reference:
        raise RuntimeError(f"Expected a tagged public ghcr.io image: {reference}")
    repository, separator, tag = reference[len("ghcr.io/"):].rpartition(":")
    if not separator:
        repository, tag = reference[len("ghcr.io/"):], "latest"
    query = urllib.parse.urlencode({"service": "ghcr.io", "scope": f"repository:{repository}:pull"})
    with urllib.request.urlopen(f"https://ghcr.io/token?{query}", timeout=30) as response:
        token = json.load(response)["token"]
    request = urllib.request.Request(
        f"https://ghcr.io/v2/{repository}/manifests/{tag}",
        headers={"Authorization": f"Bearer {token}", "Accept": ", ".join([
            "application/vnd.oci.image.index.v1+json",
            "application/vnd.docker.distribution.manifest.list.v2+json",
            "application/vnd.oci.image.manifest.v1+json",
            "application/vnd.docker.distribution.manifest.v2+json",
        ])})
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read()
        digest = response.headers.get("Docker-Content-Digest") or "sha256:" + hashlib.sha256(body).hexdigest()
    manifest = json.loads(body)
    return {digest, *(entry["digest"] for entry in manifest.get("manifests", []))}


def image_changed(tag, image):
    local = {digest.split("@", 1)[1] for digest in image.get("repo_digests", []) if "@" in digest}
    if not local:
        raise RuntimeError(f"No local repository digest for {tag}; refusing to guess")
    # Retry temporary connection failures, but never turn a failed check into
    # an update decision. Each response body is read while its connection is open.
    for attempt in range(3):
        try:
            return local.isdisjoint(registry_digests(tag))
        except (OSError, http.client.HTTPException):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def update(app_name, health_url, dry_run=False):
    app = call("app.get_instance", app_name)
    if app["state"] != "RUNNING":
        print(f"{app_name}: state is {app['state']}; leaving it alone.")
        return
    tags = app["active_workloads"]["images"]
    if not tags:
        raise RuntimeError("Running app reported no images; refusing to update")
    images = call("app.image.query")
    outdated = []
    for tag in tags:
        image = next((image for image in images if tag in image["repo_tags"]), None)
        if image is None:
            raise RuntimeError(f"No local image metadata for {tag}")
        if image_changed(tag, image):
            outdated.append(tag)
    if not outdated:
        print(f"{app_name}: already up to date.")
        return
    print(f"{app_name}: update available: {', '.join(outdated)}", flush=True)
    if dry_run:
        print("Check only: no images pulled and no app restarted.")
        return
    # Recheck in case the user stopped the app during the registry checks.
    if call("app.get_instance", app_name)["state"] != "RUNNING":
        print(f"{app_name}: state changed; leaving it alone.")
        return
    call("app.pull_images", app_name, {"redeploy": True}, job=True)
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(health_url, timeout=5) as response:
                if response.status == 200 and json.load(response).get("ok") is True:
                    print(f"{app_name}: updated and healthy.")
                    return
        except (OSError, ValueError):
            pass
        time.sleep(5)
    raise RuntimeError(f"Update finished but health check failed: {health_url}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", default="watchlist", help="TrueNAS application ID")
    parser.add_argument("--health-url", default="http://127.0.0.1:30089/health")
    parser.add_argument("--check", action="store_true", help="Check without deploying")
    args = parser.parse_args()
    # Lock the script inode: no overlapping scheduled/manual runs of this file.
    with open(__file__, "rb") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("Another updater is running; skipping.")
            return
        update(args.app, args.health_url, args.check)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, KeyError, http.client.HTTPException, subprocess.SubprocessError) as error:
        print(f"Watchlist update failed: {error}", file=sys.stderr)
        if isinstance(error, subprocess.CalledProcessError):
            print(error.stderr, file=sys.stderr)
        sys.exit(1)
