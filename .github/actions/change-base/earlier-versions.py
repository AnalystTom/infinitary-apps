"""Name the commits on stdin that were once a batch version of this repository.

A batch branch, infinitary-batch/<id>, moves on: the app combines it again
onto a newer main, the batch's checks push a regenerated commit on top, or it
merges with new hashes and is deleted. A branch built on an earlier version
then holds a commit no batch branch points at any more. GitHub keeps the
record of each version: every push to a batch branch's pull request starts a
batch-pull-request.yml run on that version. So a commit counts as an earlier
batch version only when such a run names it as its head, from a branch of
this repository itself whose name starts with infinitary-batch/, and that
run's batch job was admitted: its `if` also requires the pull request to
target the default branch, so a run whose job skipped, or that never reached
its job, is no batch version. A fork's branch of that name never counts.

Reads the candidate commits, one full id per line, from stdin, and prints
those GitHub recorded as batch versions. Any failure to read, or a search
past its deadline, prints a warning and nothing else, so the branch check
runs every step.
"""

import datetime
import json
import os
import sys
import time
import urllib.parse
import urllib.request

PREFIX = "infinitary-batch/"
# The batch job's name in batch-pull-request.yml; a called workflow's jobs
# are listed under it as "Merge batch · Batch checks / <job>".
BATCH_JOB = "Merge batch · Batch checks"
# Ten pages of 100 runs bound the reads; a branch whose batch version is
# older than that runs every step.
PAGES = 10
# Every job of the branch check waits on this step, and the approved addition
# adds no time, so the whole search ends within this many seconds.
DEADLINE_SECONDS = 20


def reader(deadline):
    api = os.environ.get("GITHUB_API_URL", "https://api.github.com")
    repository = os.environ["GITHUB_REPOSITORY"]
    token = os.environ.get("BATCH_RUNS_TOKEN", "")

    def read(path, query):
        left = deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError(f"no answer within {DEADLINE_SECONDS} seconds")
        request = urllib.request.Request(
            f"{api}/repos/{repository}/{path}?{urllib.parse.urlencode(query)}",
            headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"},
        )
        if token:
            request.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(request, timeout=left) as answer:
            return json.load(answer)

    return read


def runs(read, since):
    for page in range(1, PAGES + 1):
        listed = read(
            "actions/workflows/batch-pull-request.yml/runs",
            {
                "event": "pull_request",
                "created": f">={since}",
                "exclude_pull_requests": "true",
                "per_page": "100",
                "page": str(page),
            },
        )["workflow_runs"]
        yield from listed
        if len(listed) < 100:
            return


def admitted(read, run):
    jobs = read(f"actions/runs/{run['id']}/jobs", {"filter": "all", "per_page": "100"})["jobs"]
    return any(
        (job.get("name") or "").startswith(BATCH_JOB) and job.get("conclusion") != "skipped"
        for job in jobs
    )


def main():
    # A batch version holding the commit the branch left main at was pushed
    # after that commit's date; a day earlier allows for clock skew.
    left = datetime.date.fromisoformat(sys.argv[1])
    since = (left - datetime.timedelta(days=1)).isoformat()
    repository = os.environ["GITHUB_REPOSITORY"]
    candidates = {line.strip() for line in sys.stdin if line.strip()}
    if not candidates:
        return
    read = reader(time.monotonic() + DEADLINE_SECONDS)
    try:
        named = [
            run
            for run in runs(read, since)
            if run.get("head_sha") in candidates
            and (run.get("head_branch") or "").startswith(PREFIX)
            and (run.get("head_repository") or {}).get("full_name") == repository
        ]
        versions = set()
        for run in named:
            if run["head_sha"] not in versions and admitted(read, run):
                versions.add(run["head_sha"])
    except Exception as error:  # noqa: BLE001 - any failure runs every step
        print(
            f"::warning title=Batch versions unread::Could not read the batch runs ({error}), "
            "so this check treats the branch as built on no earlier batch version.",
            file=sys.stderr,
        )
        return
    for commit in sorted(versions):
        print(commit)


main()
