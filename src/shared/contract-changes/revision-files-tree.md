# A committed revision names its files' tree id

The answer to `inf:working-copy:revision` adds the optional `filesTree`: the git tree id at the commit that was read.
The home stores it with the version a review read, so a later version with the same files keeps that review and the proof it accepted, even where the home's own folder lacks the reviewed commit.
A computer from before sends no `filesTree`, and the home carries nothing to a later version by its files unless its own folder holds both commits.
A home from before ignores the field.
