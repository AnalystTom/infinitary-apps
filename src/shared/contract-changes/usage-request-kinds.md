A usage reading on `turn_end` and `tool_end` gains the optional `request`: the Pi request's kind (`turn`, `summary` or `warm`), and on a turn the pause since the conversation's previous request and whether it read the conversation again after that pause.
Observe's session detail gains the optional `requests`: the session's records by request kind, its re-reads after a pause by what woke the task, and the newest re-reads.
A home without this change ignores `request` on a computer's events, as a reader of optional fields does, and records the usage without it.
A computer without this change sends usage without `request`, so its home records those requests unmarked.
A view without this change ignores `requests`, and a home without it sends a detail without one.
