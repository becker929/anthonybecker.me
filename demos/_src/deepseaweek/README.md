# Deep Sea Week

`/deepseaweek/` is a copy of a game that is built somewhere else, with the owner's game kit. Nothing in
that folder is edited here.

To update it:

1. In the game's own folder, `kit ship --public` makes the public copy: the page, and the files that do
   not belong in this repo: one big art file and the sounds.
2. The game's `publish.sh` uploads those files to R2 (`anthonybecker-audio`, under `audio/deepseaweek/`)
   and replaces `/deepseaweek/` in a checkout of this repo.
3. Branch, pull request, merge. Merging deploys it.
4. `kit ship --public --live` checks that the public address serves that build.

Each of those files has a name that changes whenever the file does, and the page names the ones it wants,
so an old page never reads a new file. Old files can be deleted from R2 once the new page is live.

It is not in the demos list. Its saves are in the browser. No game played here is recorded.
