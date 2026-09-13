#!/usr/bin/env bash
set -euo pipefail

month=${1:-$(date -u +%Y-%m)}
if [[ ! $month =~ ^[0-9]{4}-[0-9]{2}$ ]]; then
  echo "usage: scripts/ci-minutes.sh [YYYY-MM]" >&2
  exit 2
fi

cd "$(git rev-parse --show-toplevel)"
repo=$(git remote get-url origin | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')

gh api --paginate "repos/$repo/actions/runs?created=>=$month-01&per_page=100" \
  --jq ".workflow_runs[] | select(.created_at | startswith(\"$month\")) | \"\(.id)\t\(.name)\"" |
while IFS=$'\t' read -r run workflow; do
  gh api --paginate "repos/$repo/actions/runs/$run/jobs?per_page=100" --jq \
    ".jobs[] | select(.conclusion != \"skipped\" and .started_at != null and .completed_at != null)
     | [\"$workflow\", .name, (.labels | join(\",\")),
        ((.completed_at | fromdateiso8601) - (.started_at | fromdateiso8601))] | @tsv"
done |
awk -F'\t' -v month="$month" -v linux_price=0.006 -v macos_price=0.062 -v included_minutes=2000 '
  function rounded_up_minutes(seconds,    minutes) {
    minutes = int((seconds + 59) / 60)
    return minutes < 1 ? 1 : minutes
  }
  {
    minutes = rounded_up_minutes($4)
    labels = tolower($3)
    price = labels ~ /self-hosted/ ? 0 : (labels ~ /macos/ ? macos_price : linux_price)
    key = $1 " / " $2
    jobs[key]++
    runner_minutes[key] += minutes
    linux_minutes[key] += minutes * price / linux_price
    total += minutes * price / linux_price
  }
  END {
    printf "%-45s %5s %14s %13s\n", "workflow / job", "jobs", "runner minutes", "linux minutes"
    for (k in jobs) printf "%-45s %5d %14d %13.0f\n", k, jobs[k], runner_minutes[k], linux_minutes[k]
    printf "\n%s: %.0f of %d included Linux minutes used\n", month, total, included_minutes
  }'
