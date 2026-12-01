# Update save limit

An update's save of the crew's work is let go once it passes its limit, and Update now takes the update with no wait.
`inf:update:install` takes an optional `{ now: true }`, Update now; a home without the change refuses that argument, and the view's Update now says the install did not start.
`inf:devices:update` takes an optional `now: true` among its options, Update now on a computer that runs work; a home without the change ignores it and saves that computer's work as before.
`UpdateStatus.work` gains an optional `until`, when the save's limit passes, and `UpdateStatus` an optional `letGo`, naming the tasks still running when its save let the update go; a view without the change shows neither.
`DeviceView.updateWork` gains the same optional `until`, and `DeviceView` an optional `updateLetGo`; a view without the change shows neither.
A card's open effect on Devices gains an optional `updateNow`, the computer Update now updates on arrival; a view without the change opens Devices and updates nothing.
