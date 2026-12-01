#!/bin/bash
# wsl-over-ssh.sh - wsl.yml's WSL computer, made on a Windows PC this
# computer reaches over SSH (docs/linux-packages.md, "A WSL computer on a PC
# of your own"): a throwaway WSL 2 Ubuntu 24.04 with systemd, its standard
# user `worker`, and the Ubuntu package installed with apt, which can join a
# home this PC reaches, such as a Mac app on the same private network.
#
# usage: wsl-over-ssh.sh <destination> <command> [argument]
#
#   check           whether WSL 2 runs on the PC, and which version
#   make <folder>   the computer, with the one Ubuntu package in <folder>,
#                   checked against that folder's SHA256SUMS, as a
#                   linux-packages run's artifact holds it
#   hold            holds the computer running for as long as this command
#                   runs: WSL stops a distribution no wsl.exe holds, and the
#                   work's service with it
#   join            the worker joins the home in the link read from standard
#                   input
#   sample          one look at the work; exits 3 once the home removed it
#   fetch <folder>  records the computer, then copies its evidence into
#                   <folder>
#   remove          unregisters the computer and deletes its folder on the PC
#
# <destination> is anything ssh takes; INF_WSL_SSH_CONFIG names an SSH config
# file to read instead of your own, such as one naming the PC's user and key.
#
# Each step on the PC is one plain command line, read the same way by cmd and
# by Windows PowerShell, whichever the PC's SSH server starts. Files cross
# with scp, since Windows PowerShell passes neither standard input nor an exit
# code unchanged. Inside the computer, scripts/wsl-computer.sh runs each phase
# as wsl.yml does, in the PC user's folder, where the PC's copy of the files
# waits. The evidence names the home, so it leaves the computer only as
# `fetch` brings it here, and `remove` deletes it with the computer.
set -euo pipefail

DESTINATION="${1:-}"
COMMAND="${2:-}"
ARGUMENT="${3:-}"
usage() {
  sed -n '8,25p' "$0" >&2
  exit 2
}
[[ -n "$DESTINATION" && -n "$COMMAND" ]] || usage
HERE="$(cd "$(dirname "$0")" && pwd)"
SOURCE="$(dirname "$HERE")"
# The distribution's name, and its folder in the SSH user's own on the PC,
# which both Windows and the distribution reach by this relative name.
DISTRO=infinitary-wsl
FOLDER=infinitary-wsl
SCRIPT=/usr/local/lib/infinitary-wsl/wsl-computer.sh

SSH_OPTIONS=(-o BatchMode=yes)
[[ -n "${INF_WSL_SSH_CONFIG:-}" ]] && SSH_OPTIONS+=(-F "$INF_WSL_SSH_CONFIG")

# The Ubuntu image wsl.yml pins, read from it so both make the same computer.
pin() {
  sed -nE "s/^[[:space:]]*$1:[[:space:]]*([^[:space:]]+).*$/\\1/p" "$SOURCE/.github/workflows/wsl.yml" | head -n 1
}

on_pc() {
  ssh "${SSH_OPTIONS[@]}" "$DESTINATION" "$@"
}

to_pc() {
  scp -q "${SSH_OPTIONS[@]}" "$@" "$DESTINATION:$FOLDER/"
}

# wsl.exe writes its own messages in UTF-16 unless told otherwise, which
# needs the PC's shell; dropping the zero bytes reads them either way.
as_text() {
  tr -d '\000\r'
}

inside() {
  local user="$1"
  shift
  on_pc wsl.exe -d "$DISTRO" -u "$user" -- "$@"
}

case "$COMMAND" in
  check)
    on_pc wsl.exe --version | as_text
    on_pc wsl.exe --status | as_text
    ;;

  make)
    folder="${ARGUMENT:?make needs the folder holding the Ubuntu package and SHA256SUMS}"
    debs=("$folder"/*.deb)
    [[ ${#debs[@]} -eq 1 && -f "${debs[0]}" && -f "$folder/SHA256SUMS" ]] ||
      { echo "$folder must hold one .deb and SHA256SUMS." >&2; exit 1; }
    image_url="$(pin UBUNTU_WSL_IMAGE)"
    image_sum="$(pin UBUNTU_WSL_SHA256)"
    [[ -n "$image_url" && -n "$image_sum" ]] || { echo "wsl.yml pins no Ubuntu image." >&2; exit 1; }
    if on_pc wsl.exe --list --quiet | as_text | grep -qx "$DISTRO"; then
      echo "The PC already has $DISTRO; remove it first." >&2
      exit 1
    fi
    on_pc curl.exe --fail --silent --show-error --location --create-dirs \
      --output "$FOLDER\\ubuntu-wsl.tar.gz" "$image_url"
    sum="$(on_pc certutil -hashfile "$FOLDER\\ubuntu-wsl.tar.gz" SHA256 | as_text | sed -n 2p | tr -d ' ' | tr 'A-F' 'a-f')"
    [[ "$sum" == "$image_sum" ]] || { echo "Ubuntu's WSL image changed: its SHA-256 is $sum." >&2; exit 1; }
    on_pc wsl.exe --import "$DISTRO" "$FOLDER\\disk" "$FOLDER\\ubuntu-wsl.tar.gz" --version 2 | as_text
    on_pc cmd /c del /q "$FOLDER\\ubuntu-wsl.tar.gz"
    to_pc "${debs[0]}" "$folder/SHA256SUMS" "$HERE/wsl-computer.sh"
    inside root install -D -m 0755 "$FOLDER/wsl-computer.sh" "$SCRIPT"
    inside root bash "$SCRIPT" first
    # WSL reads wsl.conf as it starts the distribution, which then starts with systemd.
    on_pc wsl.exe --terminate "$DISTRO" | as_text
    # boot waits for systemd, which a short-lived wsl.exe holds long enough.
    inside root bash "$SCRIPT" boot
    inside root env "INF_WSL_PACKAGES=$FOLDER" bash "$SCRIPT" install
    on_pc cmd /c del /q "$FOLDER\\*.deb" "$FOLDER\\SHA256SUMS" "$FOLDER\\wsl-computer.sh"
    echo "Made $DISTRO. Keep \`$0 $DESTINATION hold\` running while its work runs."
    ;;

  hold)
    inside root sleep infinity
    ;;

  join)
    # The link stays off every command line: it crosses as a file only the
    # PC's user reads, which goes once the worker read it.
    link="$(mktemp)"
    trap 'rm -f "$link"' EXIT
    head -n 1 > "$link"
    [[ -s "$link" ]] || { echo "No link on standard input." >&2; exit 1; }
    scp -q "${SSH_OPTIONS[@]}" "$link" "$DESTINATION:$FOLDER/link"
    code=0
    inside worker env "INF_WSL_LINK_FILE=$FOLDER/link" bash "$SCRIPT" join || code=$?
    on_pc cmd /c del /q "$FOLDER\\link"
    exit "$code"
    ;;

  sample)
    look="$(inside worker bash "$SCRIPT" sample)" || true
    printf '%s\n' "$look"
    # The phase's own exit 3 reaches here only as its words.
    if grep -q 'its home removed it' <<< "$look"; then
      exit 3
    fi
    ;;

  fetch)
    folder="${ARGUMENT:?fetch needs the folder the evidence goes into}"
    inside worker bash "$SCRIPT" record-user > /dev/null || true
    inside root bash "$SCRIPT" record-root > /dev/null || true
    inside root env "INF_WSL_KEPT=$FOLDER/evidence" bash "$SCRIPT" keep
    stage="$(mktemp -d)"
    trap 'rm -rf "$stage"' EXIT
    scp -q -r "${SSH_OPTIONS[@]}" "$DESTINATION:$FOLDER/evidence" "$stage/"
    mkdir -p "$folder"
    cp -R "$stage/evidence/." "$folder/"
    on_pc cmd /c rmdir /s /q "$FOLDER\\evidence"
    echo "evidence: $(find "$folder" -type f | wc -l | tr -d ' ') files in $folder"
    ;;

  remove)
    on_pc wsl.exe --unregister "$DISTRO" | as_text || true
    on_pc cmd /c rmdir /s /q "$FOLDER" || true
    ;;

  *)
    usage
    ;;
esac
