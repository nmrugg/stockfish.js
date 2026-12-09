#!/usr/bin/env node
/// Invariant fuzz for chessgame.js. No engine needed:
///  - perft(1) === legal_uci().length
///  - make/unmake restores the exact FEN and counters
///  - san_of(uci) parses back to the same uci, and uci_of(san) round-trips
///  - our own king is never left in check after our own move
/// Usage: node examples/js/chessgame-fuzz.test.js [games] [plies_per_game]
"use strict";
var ChessGame = require("./chessgame.js");

var games = Number(process.argv[2] || 40);
var plies_per_game = Number(process.argv[3] || 60);
var fails = 0, positions = 0;

function fail(msg) { fails += 1; console.log("  FAIL " + msg); }

for (var g = 0; g < games; g += 1)
{
    var game = new ChessGame();
    for (var p = 0; p < plies_per_game; p += 1)
    {
        var before_fen = game.fen();
        var legal = game.legal_uci();
        positions += 1;

        if (legal.length !== game.perft(1)) {
            fail(before_fen + ": legal_uci " + legal.length + " != perft(1) " + game.perft(1));
        }

        if (game.game_over()) {
            break;
        }

        var pick = legal[Math.floor(Math.random() * legal.length)];
        var san = game.san_of(pick);
        if (san === null) {
            fail(before_fen + ": no SAN for legal move " + pick);
            break;
        }
        if (game.uci_of(san) !== pick) {
            fail(before_fen + ": SAN '" + san + "' parsed back to " + game.uci_of(san) + " not " + pick);
        }

        game.make_uci(pick);

        /// After our move it is the opponent's turn; only THEY may be in check.
        if (game.in_check(game.turn() === ChessGame.WHITE ? ChessGame.BLACK : ChessGame.WHITE)) {
            fail(before_fen + " + " + pick + ": left our own king in check");
        }

        game.undo();
        if (game.fen() !== before_fen) {
            fail(before_fen + ": undo gave " + game.fen());
        }
        game.make_uci(pick);
    }
}

console.log("self-fuzz: " + games + " games, " + positions + " positions, " + fails + " failures");
process.exit(fails ? 1 : 0);
