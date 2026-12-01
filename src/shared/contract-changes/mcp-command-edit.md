Settings can edit what an existing local MCP connection runs.
`inf:integrations:configure` also accepts a command patch holding `runs` and, for Settings drafts, the `expected` revision. Rows in integration replies and pushes carry an opaque `runsRevision` if their command can be edited. A configure response can carry a `refreshPending` receipt naming only the saved row and its revision when the command saved but the full integrations list could not refresh. In that response the list is empty and does not replace the caller’s current view.
A newer home omits the flag for views that do not list this change; a newer view draws no command editor with an older home.

`inf:integrations:rule` accepts the displayed `runsRevision` as its fourth argument. A new grant for an editable local connection requires that revision; an older view can still remove a grant.
