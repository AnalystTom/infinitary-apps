# Approving devices crossing in a move

A home moving its first mate's Secrets to a computer whose hello lists this change also carries the approving devices of its Secrets, and its own approval key where it has one (docs/devices.md, "Approving devices in a move").
They travel in the sealed file the move writes, `devices/standby-secrets.json`, as an optional `approvers` field sealed for the move's lock alone; no request, push, order or field of the contract changes.
A computer from before never receives them and its first mate there starts with no approving devices, as after a restore, and the Ready list says so.
