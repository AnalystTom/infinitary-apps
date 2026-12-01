Settings can edit what an existing local MCP connection runs.
`inf:integrations:configure` also accepts a command patch holding `runs` and, for Settings drafts, the `expected` revision. Rows in integration replies and pushes carry an opaque `runsRevision` if their command can be edited. A configure response can carry `refreshPending: true` when the command saved but the full integrations list could not refresh.
A newer home omits the flag for views that do not list this change; a newer view draws no command editor with an older home.
