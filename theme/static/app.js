// The chess app's own script, on the framework's client library (dd.js).
//
// The model decides every move; this script only shows things the viewer
// would otherwise work out by eye, from the rows the board already shows:
// on picking up a piece, the squares its own rules let it go to (a dot) or
// capture on (a ring), and for a king the squares the other side attacks
// (red); after every redraw, whether a king is in check — and checkmate or
// stalemate, when the side to move has no move left. A king is not
// dropped on a red square: the drop is cancelled before anything is posted.
// The clocks are not this script's: they are the framework's countdowns
// (pages/game.yaml), of which it says only how the time is written. The one thing
// this script posts is a verdict (report below), a claim the server decides
// on: it ends a game on a claim of checkmate the position bears out, on a
// stalemate both boards report, or on its own clock — never on this
// script's word.
//
// What it stands on, all the framework's (nothing here reads the views'
// markup, fetches the record or keeps a token):
//   - the pieces: the board view's rows, typed (row.value);
//   - the game's record: the page's "game" view, a table that is never drawn
//     (draw: none) and follows the game by push like the rest of the page;
//   - the verdict: dd.api, which carries the viewer's token.
// What the board
// has to say — check, checkmate, stalemate — is written into the board's own
// status line, the framework's, above the grid beside what was moved where;
// Resign's second question is the form's (collapsed).
(function () {
  "use strict";
  if (!window.dd || !dd.version) return; // the layout links dd.js before this script

  // The game's record as the server holds it — turn, status, the clocks, the
  // en passant square — read again whenever the page's views are redrawn.
  var game = null, gameId = null;
  function readGame() {
    var v = dd.view("game"), r = v && v.rows()[0];
    game = r ? r.values : null;
    gameId = r ? r.id : null;
    return game;
  }

  var FILES = "abcdefgh";
  function sq(f, r) { return f >= 1 && f <= 8 && r >= 1 && r <= 8 ? FILES[f - 1] + r : null; }
  function fileOf(s) { return FILES.indexOf(s[0]) + 1; }
  function rankOf(s) { return +s[1]; }
  function other(c) { return c === "white" ? "black" : "white"; }

  // position reads the board's rows, each piece's values as the server holds them
  // (kind is carried by the view for this script): {square: {colour, kind, square}}.
  function position(view) {
    var pos = {};
    view.rows().forEach(function (r) {
      var s = r.value("square");
      if (s) pos[s] = { colour: r.value("colour"), kind: r.value("kind"), square: s };
    });
    return pos;
  }

  var DIRS = { rook: [[1, 0], [-1, 0], [0, 1], [0, -1]], bishop: [[1, 1], [1, -1], [-1, 1], [-1, -1]] };
  DIRS.queen = DIRS.rook.concat(DIRS.bishop);
  DIRS.king = DIRS.queen;
  var KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];

  // attacks: the squares a piece attacks, stopping at the first piece in a line.
  function attacks(pc, pos) {
    var out = [], f = fileOf(pc.square), r = rankOf(pc.square);
    if (pc.kind === "pawn") {
      var d = pc.colour === "white" ? 1 : -1;
      [sq(f - 1, r + d), sq(f + 1, r + d)].forEach(function (s) { if (s) out.push(s); });
      return out;
    }
    if (pc.kind === "knight") {
      KNIGHT.forEach(function (m) { var s = sq(f + m[0], r + m[1]); if (s) out.push(s); });
      return out;
    }
    var slides = pc.kind !== "king";
    DIRS[pc.kind].forEach(function (m) {
      for (var i = 1; ; i++) {
        var s = sq(f + m[0] * i, r + m[1] * i);
        if (!s) break;
        out.push(s);
        if (pos[s] || !slides) break;
      }
    });
    return out;
  }
  // attacked: every square the pieces of a colour attack; `without` is a
  // square treated as empty (the king being moved, so lines through it count).
  function attacked(colour, pos, without) {
    var set = {}, p = pos;
    if (without) { p = {}; Object.keys(pos).forEach(function (s) { if (s !== without) p[s] = pos[s]; }); }
    Object.keys(p).forEach(function (s) {
      if (p[s].colour !== colour) return;
      attacks(p[s], p).forEach(function (t) { set[t] = true; });
    });
    return set;
  }
  // epSquare: the square a pawn's two-square step just skipped (the game's
  // record says), where an enemy pawn beside it may capture en passant.
  function epSquare() { return game && game.ep_file && game.ep_rank ? sq(game.ep_file, game.ep_rank) : null; }
  // moves: where a piece may go by its own rules — captures included, own
  // pieces excluded; pawns push one (two from the start rank) and capture
  // diagonally, en passant too. No castling: the hints leave it to the model.
  function moves(pc, pos) {
    var out = [];
    if (pc.kind === "pawn") {
      var f = fileOf(pc.square), r = rankOf(pc.square), d = pc.colour === "white" ? 1 : -1, start = pc.colour === "white" ? 2 : 7;
      var one = sq(f, r + d), two = sq(f, r + 2 * d);
      if (one && !pos[one]) {
        out.push(one);
        if (r === start && two && !pos[two]) out.push(two);
      }
      attacks(pc, pos).forEach(function (s) { if ((pos[s] && pos[s].colour !== pc.colour) || s === epSquare()) out.push(s); });
      return out;
    }
    attacks(pc, pos).forEach(function (s) { if (!pos[s] || pos[s].colour !== pc.colour) out.push(s); });
    return out;
  }
  function kingOf(colour, pos) {
    var k = null;
    Object.keys(pos).forEach(function (s) { if (pos[s].kind === "king" && pos[s].colour === colour) k = s; });
    return k;
  }
  // after: the position once a piece has moved from one square to another
  // (whatever stood there is taken; a pawn's diagonal move onto an empty
  // square takes the pawn beside its old square, en passant).
  function after(pos, from, to) {
    var next = {};
    Object.keys(pos).forEach(function (s) { if (s !== from && s !== to) next[s] = pos[s]; });
    var pc = pos[from];
    if (pc.kind === "pawn" && fileOf(from) !== fileOf(to) && !pos[to]) delete next[FILES[fileOf(to) - 1] + rankOf(from)];
    next[to] = { colour: pc.colour, kind: pc.kind, square: to };
    return next;
  }
  // hasLegalMove: some move of the colour leaves its own king unattacked —
  // the same rule the model applies to every move. None, in check: mate;
  // none, not in check: stalemate.
  function hasLegalMove(colour, pos) {
    var squares = Object.keys(pos);
    for (var i = 0; i < squares.length; i++) {
      var pc = pos[squares[i]];
      if (pc.colour !== colour) continue;
      var tos = moves(pc, pos);
      for (var j = 0; j < tos.length; j++) {
        var next = after(pos, pc.square, tos[j]);
        var k = kingOf(colour, next);
        if (k && !attacked(other(colour), next)[k]) return true;
      }
    }
    return false;
  }

  // The clocks are the framework's (two fields of the game drawn as: countdown,
  // counted down by the server's clock); the one thing said of them here is how
  // the time is written: tenths of a second in the last ten.
  if (dd.component && dd.component.part) {
    dd.component.part("countdown", "text", function (ms, o, base) {
      return ms > 0 && ms < 10000 && o.state !== "ended" ? "0:0" + (Math.floor(ms / 100) / 10).toFixed(1) : base(ms, o);
    });
  }

  dd.ready(function () {
    var board = dd.view("board");
    if (!board) return;
    readGame();

    // The note — check, checkmate, stalemate, a king kept off a square — is a
    // part of the board's status line (the framework's .grid-status, which
    // says what was moved where). The line's text is the framework's and is
    // written again at every move, so the note is put back whenever the line
    // changes; a line with nothing but the note is shown for the note, and
    // hidden again with it.
    var note = document.createElement("strong"), watched = null;
    note.className = "chess-note";
    function place() {
      var bar = board.el.querySelector(".grid-status");
      if (!bar) return false;
      if (bar !== watched && window.MutationObserver) {
        watched = bar;
        new MutationObserver(function () { if (note.parentNode !== bar) place(); }).observe(bar, { childList: true });
      }
      if (note.textContent) {
        if (note.parentNode !== bar) bar.appendChild(note);
        bar.hidden = false;
      } else {
        if (note.parentNode) note.parentNode.removeChild(note);
        if (!bar.textContent) bar.hidden = true;
      }
      return true;
    }

    function clear() {
      board.cells().forEach(function (c) { c.el.classList.remove("legal", "capture", "unsafe", "from"); });
    }
    function say(text, over) {
      note.textContent = text;
      note.classList.toggle("game-over", !!over);
      // The board's script may not have made the line yet when the page opens;
      // and it makes none for a viewer who may move nothing (a spectator), so
      // the note is given a line of its own there.
      if (!place()) setTimeout(function () {
        if (place() || !board.grid) return;
        var bar = document.createElement("p");
        bar.className = "grid-status";
        bar.setAttribute("role", "status");
        bar.hidden = true;
        board.el.insertBefore(bar, board.grid());
        if (board.mark) board.mark(bar);
        place();
      }, 200);
    }
    // report sends the board's verdict to the server, once, from a player's
    // browser (one that may move something): a game played from one browser
    // ends on it, a remote game once both players' boards agree — or on the
    // winner's report alone when the server finds the position bears it out
    // (the losing king in check with no square to go to). The verdict is the
    // viewer's own: the server fills in who says it.
    var reported = false;
    function report(result, endedBy) {
      if (reported || !board.canMove() || !game || game.status !== "playing") return;
      reported = true;
      dd.api.post("verdicts", { game_id: gameId, result: result, ended_by: endedBy })
        .catch(function (e) { console.error("verdict", e); });
    }
    // checks: a king on a square the other side attacks — and, for the side
    // to move, whether any move is left: none in check is checkmate, none
    // otherwise stalemate. The model does not search for these; the board
    // says so here and claims it in a verdict, which the server checks. The
    // redraw resets cell classes, so this runs after every change.
    function checks() {
      var pos = position(board), said = [], over = false, turn = game ? game.turn : null;
      ["white", "black"].forEach(function (colour) {
        var k = kingOf(colour, pos), name = colour === "white" ? "White" : "Black";
        var inCheck = !!k && !!attacked(other(colour), pos)[k];
        if (inCheck) {
          var c = board.cell(k);
          if (c) c.el.classList.add("in-check");
        }
        if (colour === turn && k && !hasLegalMove(colour, pos)) {
          said.push(inCheck ? "Checkmate — " + (colour === "white" ? "Black" : "White") + " wins." : "Stalemate — a draw.");
          over = true;
          report(inCheck ? (colour === "white" ? "black_wins" : "white_wins") : "draw", inCheck ? "checkmate" : "stalemate");
        } else if (inCheck) {
          said.push(name + " is in check.");
        }
      });
      say(said.join(" "), over);
    }
    // The page was redrawn (a move here, or one pushed): the record again,
    // then what the board shows. The board and the record arrive in one
    // redraw, in either order, so both lead here.
    function changed() { readGame(); clear(); checks(); }
    board.on("change", changed);
    document.addEventListener("dd:view-changed", function (e) { if (e.detail && e.detail.view === "game") changed(); });

    var danger = {}; // while a king is lifted: the squares it must not go to
    // lift: a piece picked up — by dragging it, or by clicking it — shows
    // where it may go.
    function lift(row, cellEl) {
      clear();
      danger = {};
      var pos = position(board), pc = pos[row.value("square")];
      if (!pc) return null;
      if (cellEl) cellEl.classList.add("from");
      if (pc.kind === "king") danger = attacked(other(pc.colour), pos, pc.square);
      moves(pc, pos).forEach(function (s) {
        var c = board.cell(s);
        if (!c) return;
        c.el.classList.add(pos[s] || s === epSquare() ? "capture" : "legal");
        if (danger[s]) c.el.classList.add("unsafe");
      });
      return pc;
    }
    board.on("dragstart", function (ev) { picked = null; lift(ev.row, ev.cell.el); });
    // A king onto an attacked square: no drop cursor, and the drop is refused
    // here, so nothing is posted.
    board.on("dragover", function (ev) { if (danger[ev.cell.key]) ev.cancel(); });
    board.on("drop", function (ev) {
      if (!danger[ev.cell.key]) return;
      ev.cancel();
      say("The king can't move to " + ev.cell.key + ": that square is attacked.");
      setTimeout(checks, 2500);
    });
    board.on("dragend", function () { clear(); danger = {}; });

    // Click to move, beside the drag: a click on one of the viewer's pieces
    // picks it (again: puts it down; another piece of its colour: that one
    // instead), and a click on any other square — empty, or a piece of the
    // other colour — tries to move it there, exactly as a drop does: the
    // model decides, and the board's status line says why when it refuses.
    var picked = null; // {id, colour, square}
    function drop() { picked = null; clear(); danger = {}; }
    board.el.addEventListener("click", function (e) {
      if (!board.canMove() || board.busy || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var cellEl = e.target.closest ? e.target.closest("[data-cell]") : null;
      if (!cellEl || !board.el.contains(cellEl)) return;
      var itemEl = e.target.closest("[data-dd-record]"), row = itemEl ? board.row(itemEl) : null;
      if (itemEl) e.preventDefault(); // a piece is a link to this page: a click is a pick, not a visit
      var key = cellEl.getAttribute("data-cell");
      if (picked && key === picked.square) { drop(); return; }
      if (row && row.draggable && (!picked || row.value("colour") === picked.colour)) {
        var pc = lift(row, cellEl);
        picked = pc ? { id: row.id, colour: pc.colour, square: pc.square } : null;
        return;
      }
      if (!picked) return;
      var mover = board.row(picked.id), unsafe = danger[key];
      drop();
      if (!mover) return;
      if (unsafe) {
        say("The king can't move to " + key + ": that square is attacked.");
        setTimeout(checks, 2500);
        return;
      }
      board.move(mover, key).catch(function () {});
    });
    board.on("change", function () { picked = null; });

    // The draw button and Resign are forms, and a form is never live by
    // itself: when a verdict is pushed (the other side offers a draw, or
    // takes the offer back) or the game ends, the page is asked for them
    // again — Offer Draw gives way to Accept Draw and back, and both go with
    // the game.
    var buttons = ["offer", "accept", "resign"], status = game ? game.status : null;
    document.addEventListener("dd:push", function (e) {
      var n = e.detail || {};
      readGame();
      var ended = game && game.status !== status;
      status = game ? game.status : status;
      if (n.class === "Verdict" || ended) dd.refresh(buttons);
    });

    checks();
  });
})();
