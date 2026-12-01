# Browser slot free

`inf:work:browser-event` takes a new event kind, `slot-free`, with the wake's once-name: a task browser stopped on a computer that runs work while that task's crewmate waited for room under the limit, which wakes the crewmate once from the home.
A computer that runs work sends `slot-free` only to a home that lists this change, so an older home hears nothing and its crewmate is not woken, as before.
