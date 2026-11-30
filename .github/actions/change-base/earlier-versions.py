"""Name the commits on stdin that were once a batch version of this repository.

A batch branch, infinitary-batch/<id>, moves on: the app combines it again
onto a newer main, the batch's checks push a regenerated commit on top, or it
merges with new hashes and is deleted. A branch built on an earlier version
then holds a commit no batch branch points at any more. GitHub keeps the
record of each version: every push to a batch branch's pull request starts a
batch-pull-request.yml run on that version. So a commit counts as an earlier
batch version only when such a run names it as its head, from a branch of
this repository itself whose name starts with infinitary-batch/; a fork's
branch of that name never counts.

Reads the candidate commits, one full id per line, from stdin, and prints
those GitHub recorded as batch versions. Any failure to read prints a warning
and nothing else, so the branch check runs every step.
"""

import datetime
import json
import os
import sys
import urllib.parse
import urllib.request

PREFIX = "infinitary-batch/"
# Ten pages of 100 runs bound the reads; a branch whose batch version is
# older than that runs every step.
PAGES = 10


def runs(since):
    api = os.environ.get("GITHUB_API_URL", "https://api.github.com")
    repository = os.environ["GITHUB_REPOSITORY"]
    token = os.environ.get("BATCH_RUNS_TOKEN", "")
    for page in range(1, PAGES + 1):
        query = urllib.parse.urlencode(
            {
                "event": "pull_request",
                "created": f">={since}",
                "exclude_pull_requests": "true",
                "per_page": "100",
                "page": str(page),
            }
        )
        request = urllib.request.Request(
            f"{api}/repos/{repository}/actions/workflows/batch-pull-request.yml/runs?{query}",
            headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"},
        )
        if token:
            request.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(request, timeout=30) as answer:
            listed = json.load(answer)["workflow_runs"]
        yield from listed
        if len(listed) < 100:
            return


def main():
    # A batch version holding the commit the branch left main at was pushed
    # after that commit's date; a day earlier allows for clock skew.
    left = datetime.date.fromisoformat(sys.argv[1])
    since = (left - datetime.timedelta(days=1)).isoformat()
    repository = os.environ["GITHUB_REPOSITORY"]
    candidates = {line.strip() for line in sys.stdin if line.strip()}
    if not candidates:
        return
    try:
        versions = {
            run["head_sha"]
            for run in runs(since)
            if (run.get("head_branch") or "").startswith(PREFIX)
            and (run.get("head_repository") or {}).get("full_name") == repository
        }
    except Exception as error:  # noqa: BLE001 - any failure runs every step
        print(
            f"::warning title=Batch versions unread::Could not read the batch runs ({error}), "
            "so this check treats the branch as built on no earlier batch version.",
            file=sys.stderr,
        )
        return
    for commit in sorted(candidates & versions):
        print(commit)


main()
