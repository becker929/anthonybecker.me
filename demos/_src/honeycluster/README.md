# Honeycluster

The game is called Honeycluster. Its engine and repo are called Isoshards Mini:
https://github.com/becker929/isoshards-mini. `/honeycluster/` here is a copy of the parts a browser needs.
Never edit that copy: change the game in its repo, then run

    demos/_src/honeycluster/copy.sh <path to a checkout of isoshards-mini>

It copies the committed version (`HEAD`), sets the title and link-preview tags, and notes the commit in `SOURCE`.
`card.jpg` is a picture of a staged base from the game, and is kept as it is.
