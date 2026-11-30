# Secrets answers where no use can be allowed

INF-7715's approved plan, the captain's pick "Keep it for your sign-ins; turn off the crew's part and say why": on a computer that keeps Secrets but cannot confirm the captain, with no phone or Mac set up to approve secret uses, no crewmate's use can be allowed, so asking only for a card that offers Not now was a dead end.
What Secrets answers the crew and the first mate now says so before any card.
The crew's `check` answers the new typed problem `confirmation` for a run only the captain's card could allow, with words saying nothing was asked and to report that the work needs the secret; a run a saved decision already allows still answers `allow`.
`inject` of such a run answers `unavailable` with the same reason and raises no card.
An ask to keep a secret, the first mate's `ask_secret` among them, and a bring answer `unavailable` with words to say so in a report, and raise no card.
A computer that runs work hears `unavailable` for such a run's check, which an older one there already reads.

Each rule has one home: the words are host answers in `src/core/secrets/commandWords.ts`, read when asked, and the crewmate's line at task start and every tool description are unchanged.
The fixed context does not grow; only answers to those calls carry the new words.
