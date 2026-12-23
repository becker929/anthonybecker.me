# Honeycluster

The game is called Honeycluster. Its engine and repo are called Isoshards Mini:
https://github.com/becker929/isoshards-mini. `/honeycluster/` here is a copy of the parts a browser needs.
Never edit that copy: change the game in its repo, then run

    demos/_src/honeycluster/copy.sh <path to a checkout of isoshards-mini>

It copies the committed version (`HEAD`), sets the title and link-preview tags, and notes the commit in `SOURCE`.
`card.jpg` is a picture of a staged base from the game, and is kept as it is.

## Games people played
The copy tells the page to send its games to `/api/honeycluster/games` (`src/honeycluster.js`): the seed and every
order, a random id for that one game, and nothing about the player. The menu has a switch. They are kept in the D1
database `honeycluster-games`. To fetch them and replay each one in the simulator:

    demos/_src/honeycluster/games.sh <path to a checkout of isoshards-mini> [--orders] [--now]
