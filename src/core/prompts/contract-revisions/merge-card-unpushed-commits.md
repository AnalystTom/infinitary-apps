# A merge card refuses its Merge while the branch holds unpushed commits

INF-7438 reproduced a merge card whose Merge merged the pushed version while the task's branch held six newer commits nobody had pushed: the captain asked for changes under the card, the crewmate committed them without pushing, and the card came back with its Merge at the older version.
The app now reads, after each crewmate turn, which commits the task's working copy holds past the version where the project lives (`TaskDelivery.unpushed`), and a merge card at that version takes its Merge off and refuses the click until those commits are pushed.

What the first mate is now told:

- The `merge-card-behind` wake has a new case, `unpushed`: the card's version, that the task's branch holds newer commits up to the named version that were never pushed, that a merge would leave them out so the app took the Merge button off, and to revise the card under the same id once those commits are pushed and ready.
  The crewmate's copy of the wake tells it to push them and call show_merge_card when that version is ready.

Homes: the wake alone. No prompt or tool sentence is added, removed or altered, so no served sentence is marked.
The host reads only typed git facts (the working copy's checked-out tip and the commits between it and the pushed version); whether that version is ready to merge stays the crewmate's judgment.

The wake is sent only when a card falls behind this way, so the first mate's fixed context does not grow.
