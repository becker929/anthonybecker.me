# Isoshards Mini

The game's own repo is https://github.com/becker929/isoshards-mini. `/isoshards-mini/` here is a copy of the
parts a browser needs. Never edit that copy: change the game in its repo, then run

    demos/_src/isoshards-mini/copy.sh <path to a checkout of isoshards-mini>

It copies the committed version (`HEAD`), adds the link-preview tags, and notes the commit in `SOURCE`.
`card.jpg` is a picture of a staged base from the game, and is kept as it is.
