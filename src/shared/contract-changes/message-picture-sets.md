# A message takes a whole set of pictures

`inf:converse`'s `images`, `inf:cards:reply`'s `images`, a card button's `images` on `inf:cards:act` and `inf:cards:note-done`, and `inf:task:steer`'s `images` may hold more than four pictures, up to 25 MB together and each still 5 MB at most (`MESSAGE_PICTURES_MAX_BYTES`, `src/shared/pictureSets.ts`).
The first four ride with the words; a crewmate gets the rest as copies in its task's hand-over folder, each named by its path.
An older home refuses a request with more than four pictures, so a view hands more than four only to a home that lists this change (`homeTakesPictureSets`), and keeps four otherwise.
The phone keeps four per message until it offers the larger set.
