# Chess — a demonstration app for the data-driven framework

A game of chess at https://holmgren.ca/chess, written as data: the model
(`model/*.yaml`) says what a game, a player and a piece are and what a legal move
is; the pages (`pages/*.yaml`) say how they are shown. There is no code in this
repository. The [data-driven framework](https://github.com/timeofmind/data-driven-framework-go)
and its [Caddy handler](https://github.com/timeofmind/data-driven-framework-caddy2)
run it.

The point of the demonstration is the framework's **interactive board**: the component
a calendar is made of (a board whose cells are days) draws a chess board (cells
`a`–`h` × `8`–`1`), and dragging a piece to a square writes the piece's `square` slot —
nothing more. Everything chess-like is in the model:

- a game **starts with** its 32 pieces (`starts_with`), each owned by one of the players;
- the pieces on a piece's square are a relationship **by matching slots** (`has_many` with
  `match`), whose `where` reads the moving piece as `self.*`; so are the pieces on the
  line of its move (`blockers`);
- the class's **checks** say what a legal move is, by counting those: whose turn it is,
  how each kind of piece moves, that the way is clear, what stands on the square;
- **triggers** do what follows an accepted move: the taken piece leaves the board
  (`via: victims`), a pawn on the last rank becomes a queen (`via: me`), the turn passes
  and taking the king ends the game (`via: game_id`).

Two accounts play through a **challenge** (`Challenge`: from, to, remote or in person,
colour, time control): the challenged player is its party and alone answers it; accepting
fires a trigger that creates the game. Remotely each side's pieces belong to its own
account; in person they all belong to white's, so one browser moves both. Black's board
is drawn from black's side (`flip` on the board view). The other side's move reaches your board as it happens: the game page's views say
`live: push`, so the page keeps an event stream open and the server pushes every change
to what they show (checked against the viewer's access) — no polling. The clock is the model's too: the time control chosen when a game starts gives each side its time and
increment, every move is stamped as it reaches the server and its time comes off the mover's
clock, and a move after the mover's time is up is refused. The clocks that tick above the board
are the framework's countdowns (`as: countdown` on two computed fields of the game), counting down to the moment the server says the side to move runs out.

A forgotten password is reset by email: `app.yaml` names the `PasswordReset` class, the
routing sends it to a mail listener (`routing/chess.yaml`: the local exim4, no
authentication) with the `password-reset` template — a `MailTemplate` record if an admin
made one at /mail-templates, else `mail/password-reset.yaml` — and the handler's /forgot
and /reset pages do the rest (`model/30-mail.yaml`).

A game ends on a `Verdict`, and the server decides it: a claim of checkmate from the
winner's board is checked by the model against the position (the losing side to move and
in check, every square beside its king off the board, its own or attacked) and ends the game
on its own; stalemate is a draw the model takes once both players' verdicts agree, or on one
verdict for a game played from one browser; a draw offer is a verdict too, accepted by the
other player making the same. The board's script finds the moment to report by trying every
move the side to move has, but its report is a claim, not the ending. Castling is looked at only when a
king moves two squares, and a side's castle is recorded on the game. The clock ends a game by
itself: a timed trigger on the game (`at`, framework v0.32.0) fires the moment the side to move
runs out by the server's clock, fired by the cluster's leader; the browsers' clocks count down
to that pushed moment and take the server's word. En passant: the game remembers the square a
pawn's two-square step skipped for one move, the pawn beside it may capture onto it, and a
trigger takes the pawn that passed.
The game page's `arrange` lays the desktop out in three columns — details, board under its
clocks, and the PGN, buttons and messages. (A coach — an `llm` listener writing one line on
each move — is switched off for now: `llm/move-comment.yaml` and `Move`'s `ai_` slots remain;
`routing/chess.yaml` says how to bring it back.)
See `docs/how-chess-works.md` for the player's view.

**Nothing of a game is written to a database.** `routing/chess.yaml` keeps games and
pieces in a *memory* listener: every node holds its own copy, fed by the change log
and replicated through the cluster, and rebuilt from the whole log when a node starts.
Only players (and sessions) are in a SQLite database the nodes share.

## Layout

```
app.yaml        the manifest: name, model and page globs, theme, sign-up, nav
model/          the data model (players; games and pieces, with the rules)
routing/        where the data lives: players in SQLite, games and pieces in memory
pages/          one file per page, with its interface views
mail/           default mail templates (password-reset.yaml), replaced by MailTemplate records of the same name
theme/          no templates: the frame is the framework's (app.yaml's `layout`) and the game page's
                columns are its `arrange`. parts/: chess_footer.html; static/: app.css (the board's look), app.js (move and attack
                hints, check and mate — on the framework's client library, dd.js)
Caddyfile       one node of two, mounted below /chess
deploy/         install.sh (runit services chess-n1 and chess-n2), nginx upstream and location
```

## Checks

```sh
make check      # validate the model and pages; load the whole app in the handler
make report     # which pages read and write each class and field
```

The `Makefile` and `deploy/install.sh` name the framework and the handler the app is
checked and built with — bump both together. They are pinned to commits of the two
`main` branches (the handler's commit, and the framework commit its `go.mod` names),
since the pages use the component vocabulary (`component: table`, `board`, `detail`,
`thread`) that came after the last tagged pair; put the tags there once they exist.

## The script, and what it leaves to the framework

`theme/static/app.js` holds only what is chess: where a piece may go, which squares
are attacked, check, mate and stalemate. Everything
else it once did itself is the framework's:

| it needs | it uses |
|---|---|
| the pieces, with what each is | the board view's rows, typed (`row.value("kind")`; the view `carries: [kind]`) |
| the game's record (turn, status, en passant square) | the page's `game` view — a table with `draw: none` and `carries`, kept current by `live: push` — in place of fetching the record and merging pushes into it |
| posting a verdict | `dd.api.post` (the viewer's token, the retry) in place of `fetch` with `/api/v1/me` |
| Resign asking twice | the form's `collapsed: true` |
| Offer Draw / Accept Draw | two forms with a `when` each; the script only asks for them again (`dd.refresh`) when a verdict is pushed |
| the frame, and the game page's three columns | `layout` in `app.yaml`, `arrange` in `pages/game.yaml` |
| the clocks | `as: countdown` on the game's `white_ends_ms` / `black_ends_ms` (the page's `clocks` view); the script only says how the last ten seconds are written |
| check, checkmate and stalemate | the script writes them into the board's own status line |

## Deploy

```sh
sudo deploy/install.sh        # build the handler, install the app, (re)start the service
```

Then add `deploy/nginx-chess.conf`'s upstream to `conf.d/chess-upstream.conf` and its
location to `snippets/chess.conf`, included from the holmgren.ca server block, and reload
nginx. Admin logins go in `/etc/chess/admins`, and the coach's key in `/etc/chess/env`
(`export CHESS_CLAUDE_KEY=…`; the nodes do not start without the variable set) — neither
in this repository.

## UML

The handler draws the model and pages as diagrams at `/chess/uml`.
