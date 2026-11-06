#!/usr/bin/env node
/// Cross-checks chessgame.js against (a) perft reference values and (b) the engine's
/// own `go perft`, which is the repo's ground truth.
/// The reference values below were read off an official-stockfish/master native build
/// (not from memory) so both oracles in this file agree.
/// Usage: node examples/js/chessgame.test.js [engine-path]
"use strict";

var ChessGame = require("./chessgame.js");
var {spawn} = require("child_process");
var path = require("path");

var POS = [
    ["startpos", ChessGame.START_FEN, [20, 400, 8902, 197281]],
    ["kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", [48, 2039, 97862, 4085603]],
    ["ep+pins", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", [14, 191, 2812, 43238]],
    ["promotions", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", [6, 264, 9467, 422333]],
    ["wide", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", [44, 1486, 62379, 2103487]],
    ["midgame", "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", [46, 2079, 89890, 3894594]],
    ["castling", "4k3/8/8/8/8/8/8/4K2R w K - 0 1", [15, 66, 1197, 7059]],
    ["no-castle", "4k3/8/8/8/8/8/8/4K2R b K - 0 1", [5, 75, 459, 8290]]
];

var fails = 0;
function check(label, got, want)
{
    if (got !== want) {
        fails += 1;
        console.log("  FAIL " + label + "\n         got  " + got + "\n         want " + want);
    }
}

console.log("1) perft vs reference values");
var i, d, g, t0;
for (i = 0; i < POS.length; i += 1) {
    g = new ChessGame(POS[i][1]);
    t0 = Date.now();
    for (d = 1; d <= POS[i][2].length; d += 1) {
        check(POS[i][0] + " depth " + d, g.perft(d), POS[i][2][d - 1]);
    }
    console.log("   " + POS[i][0].padEnd(12) + " depth 1-" + POS[i][2].length +
        " [" + (Date.now() - t0) + " ms]");
}

console.log("2) SAN generation and parsing");
function san_case(fen, uci, want)
{
    /// Guard against a malformed FEN in the test itself (a wrong expectation is
    /// one thing; a wrong position silently tests nothing).
    if (String(fen).split("/").length !== 8) {
        fails += 1;
        console.log("  FAIL malformed FEN in test: " + fen);
        return;
    }
    var a = new ChessGame(fen);
    check("san " + uci, a.san_of(uci), want);
    var b = new ChessGame(fen);
    check("parse " + want, b.uci_of(want), uci);
}
san_case(ChessGame.START_FEN, "e2e4", "e4");
san_case(ChessGame.START_FEN, "g1f3", "Nf3");
san_case(ChessGame.START_FEN, "e2e3", "e3");
san_case("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", "e1g1", "O-O");
san_case("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", "e1c1", "O-O-O");
san_case("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", "b4f4", "Rxf4+");
san_case("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", "a5a4", "Ka4");
san_case("rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 6", "e5d6", "exd6");
san_case("rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 6", "e5e6", "e6");
san_case("4k3/P7/8/8/8/8/8/4K3 w - - 0 1", "a7a8q", "a8=Q+");
san_case("4k3/P7/8/8/8/8/8/4K3 w - - 0 1", "a7a8n", "a8=N");
san_case("8/8/8/3N1N2/8/8/8/2k1K3 w - - 0 1", "d5e3", "Nde3");
san_case("4k3/8/8/8/8/8/8/N1N1K3 w - - 0 1", "a1b3", "Nab3");
san_case("4k3/8/8/8/R7/8/R7/4K3 w - - 0 1", "a2a3", "R2a3");
san_case("7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "f7g7", "Qg7#");
san_case("7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "f7f8", "Qf8#");
san_case("r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3", "g8f6", "Nf6");
san_case("8/8/8/8/8/8/8/4k1K1 b - - 0 1", "e1d1", "Kd1");

console.log("3) FEN round trip");
for (i = 0; i < POS.length; i += 1) {
    check("fen " + POS[i][0], new ChessGame(POS[i][1]).fen(), POS[i][1]);
}

console.log("3b) invalid FENs rejected locally (the engine would kill its own worker)");
check("nine pawns", !!new ChessGame().set_fen("rnbqkbnr/pppppppp/8/8/4p3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2"), true);
check("no kings", !!new ChessGame().set_fen("8/8/8/8/8/8/8/8 w - - 0 1"), true);
check("two white kings", !!new ChessGame().set_fen("4k1K1/8/8/8/8/8/8/4K3 w - - 0 1"), true);
check("pawn on eighth rank", !!new ChessGame().set_fen("4k1P1/8/8/8/8/8/8/4K3 w - - 0 1"), true);
check("too few ranks", !!new ChessGame().set_fen("4k3/8/8 w - - 0 1"), true);
check("valid FEN accepted", new ChessGame().set_fen(ChessGame.START_FEN), null);

console.log("3c) checkers and position_data (the shape demo.js expects)")
var chk = new ChessGame("4k3/8/8/8/8/8/8/4K2R b K - 0 1");
chk.make_uci("e8d8");
var chk2 = new ChessGame("k7/R7/8/8/8/8/8/4K3 b - - 0 1");
check("checker squares", JSON.stringify(chk2.checkers()), JSON.stringify(["a7"]));
check("no checkers", JSON.stringify(new ChessGame(ChessGame.START_FEN).checkers()), JSON.stringify([]));
check("scholar's mate checker", JSON.stringify(new ChessGame("r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 5 4").checkers()),
    JSON.stringify([]));

var pd = new ChessGame(ChessGame.START_FEN).position_data();
check("position_data san count", pd.san.length, 20);
check("position_data uci count", pd.uci.length, 20);
check("position_data turn", pd.fen.turn, "w");
check("position_data castling", pd.fen.castling_ability, "KQkq");
check("position_data key stable", new ChessGame(ChessGame.START_FEN).position_data().key === pd.key, true);

console.log("4) game termination (each reason named correctly)");
var fool = new ChessGame();
["f2f3", "e7e5", "g2g4", "d8h4"].forEach(function (m) { fool.make_uci(m); });
check("checkmate", JSON.stringify(fool.game_over()), JSON.stringify({result: "0-1", reason: "checkmate"}));
check("stalemate", JSON.stringify(new ChessGame("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1").game_over()),
    JSON.stringify({result: "1/2-1/2", reason: "stalemate"}));
check("insufficient material", JSON.stringify(new ChessGame("4k3/8/8/8/8/8/8/4K3 w - - 0 1").game_over()),
    JSON.stringify({result: "1/2-1/2", reason: "insufficient material"}));
check("K+B vs K", JSON.stringify(new ChessGame("4k3/8/8/8/8/8/8/2B1K3 w - - 0 1").game_over()),
    JSON.stringify({result: "1/2-1/2", reason: "insufficient material"}));
/// Flag-fall rule: the side that did NOT flag needs mating material or it is a draw.
check("bare king cannot mate", new ChessGame("4k3/8/8/8/8/8/8/4K3 w - - 0 1").has_material(ChessGame.WHITE), false);
check("K+N cannot mate", new ChessGame("4k3/8/8/8/8/8/8/4KN2 w - - 0 1").has_material(ChessGame.WHITE), false);
check("K+B cannot mate", new ChessGame("4k3/8/8/8/8/8/8/4KB2 w - - 0 1").has_material(ChessGame.WHITE), false);
check("two same-colour bishops cannot mate", new ChessGame("4k3/8/8/2B1B3/8/8/4K3/8 w - - 0 1").has_material(ChessGame.WHITE), false);
check("a pawn can mate", new ChessGame("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1").has_material(ChessGame.WHITE), true);
check("opposite-colour bishops can mate", new ChessGame("4k3/8/8/8/3B4/8/4K1B1/8 w - - 0 1").has_material(ChessGame.WHITE), true);
check("fifty-move rule", JSON.stringify(new ChessGame("4k3/8/8/8/8/8/4R3/4K2R w - - 100 90").game_over()),
    JSON.stringify({result: "1/2-1/2", reason: "fifty-move rule"}));
/// A dead position with no legal moves is insufficient material, NOT stalemate.
check("dead position beats stalemate", JSON.stringify(new ChessGame("7k/5KB1/8/8/8/8/8/8 b - - 0 1").game_over()),
    JSON.stringify({result: "1/2-1/2", reason: "insufficient material"}));
var rep = new ChessGame();
["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8"].forEach(function (m) { rep.make_uci(m); });
check("threefold", JSON.stringify(rep.game_over()), JSON.stringify({result: "1/2-1/2", reason: "threefold repetition"}));

console.log("5) undo restores position");
var u = new ChessGame();
u.make_uci("e2e4");
var after_e4 = u.fen();
u.make_uci("e7e5");
u.make_uci("g1f3");
u.undo();
u.undo();
check("undo to after e4", u.fen(), after_e4);
u.undo();
check("undo to start", u.fen(), ChessGame.START_FEN);
var ep = new ChessGame("rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 6");
ep.make_uci("e5d6");
ep.undo();
check("undo ep restores pawn", ep.fen(), "rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 6");
var cas = new ChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
cas.make_uci("e1g1");
cas.undo();
check("undo castling restores rook", cas.fen(), "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
var pr = new ChessGame("4k3/P7/8/8/8/8/8/4K3 w - - 0 1");
pr.make_uci("a7a8q");
pr.undo();
check("undo promotion restores pawn", pr.fen(), "4k3/P7/8/8/8/8/8/4K3 w - - 0 1");

console.log("6) two boards at once stay independent");
var b1 = new ChessGame(),
    b2 = new ChessGame();
b1.make_uci("e2e4");
b2.make_uci("d2d4");
b1.undo();
b2.undo();
check("board 1 undo", b1.fen(), ChessGame.START_FEN);
check("board 2 undo", b2.fen(), ChessGame.START_FEN);

// ---------------------------------------------------------------
// Engine cross-check: does our move generator agree with Stockfish?
// ---------------------------------------------------------------
var enginePath = path.resolve(process.argv[2] || "src/stockfish-19-lite-single.js");

(async function ()
{
    console.log("7) perft vs the engine (" + path.basename(enginePath) + ")");
    var child = spawn(process.execPath, [enginePath], {stdio: ["pipe", "pipe", "pipe"]});
    var lines = [], cursor = 0;
    child.stdout.on("data", function (d)
    {
        d.toString().split("\n").forEach(function (l) { lines.push(l); });
    });
    child.stderr.on("data", function () {});
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    async function wait(re)
    {
        var t0 = Date.now();
        while (Date.now() - t0 < 120000) {
            for (var k = cursor; k < lines.length; k += 1) {
                if (re.test(lines[k])) {
                    cursor = k + 1;
                    return lines[k];
                }
            }
            await sleep(20);
        }
        throw new Error("timeout waiting for " + re + " ; last lines: " + JSON.stringify(lines.slice(-8)));
    }
    function send(s) { child.stdin.write(s + "\n"); }
    
    send("uci");
    await wait(/^uciok$/);
    send("isready");
    await wait(/^readyok$/);
    
    /// The port still prints "Checkers:" from `d`; that is what demo.js read
    /// for its check arrows, so our own calculation has to agree with it.
    var CHECK_CASES = [
        ["f2f4 e7e5 g1f3 d8h4", ["h4"]],
        ["e2e4 e7e5 d1h5 g8f6 h5f7", ["f7"]]
    ];
    
    for (i = 0; i < CHECK_CASES.length; i += 1)
    {
        var moves_list = CHECK_CASES[i][0].split(/\s+/);
        
        send("position startpos moves " + CHECK_CASES[i][0]);
        await sleep(150);
        send("d");
        
        /// The port prints "Checkers:" only when there are any, and it comes
        /// after the always-present Key: line, so anchor on Key: and then look
        /// at what follows. Absence means no checkers.
        await wait(/^Key:/);
        await sleep(200);
        
        var theirs = [];
        for (d = cursor; d < lines.length && d < cursor + 8; d += 1) {
            if (/^Checkers:/.test(lines[d])) {
                theirs = lines[d].replace(/^Checkers:/, "").trim().split(/\s+/).filter(function (x) { return x; });
                cursor = d + 1;
                break;
            }
        }
        
        /// No Checkers line inside the `d` block: skip past the rest of it.
        if (!theirs.length) {
            for (d = cursor; d < lines.length && d < cursor + 8; d += 1) {
                if (lines[d].trim() === "") {
                    cursor = d + 1;
                    break;
                }
            }
        }
        
        var walk = new ChessGame();
        for (d = 0; d < moves_list.length; d += 1) {
            if (!walk.make_uci(moves_list[d])) {
                console.log("  test setup: illegal move " + moves_list[d]);
                break;
            }
        }
        
        check("checkers agree (" + CHECK_CASES[i][0] + ")",
            JSON.stringify(walk.checkers().slice().sort()), JSON.stringify(theirs.slice().sort()));
    }
    
    for (i = 0; i < POS.length; i += 1)
    {
        var fen = POS[i][1];
        for (d = 1; d <= 4; d += 1)
        {
            send("position fen " + fen);
            send("go perft " + d);
            var line = await wait(/^Nodes searched:/);
            var engineNodes = Number(line.split(":")[1].trim());
            check(POS[i][0] + " engine perft " + d, new ChessGame(fen).perft(d), engineNodes);
        }
        console.log("   " + POS[i][0].padEnd(12) + " agrees with engine through depth 4");
    }
    
    send("quit");
    await new Promise(function (r) { setTimeout(r, 300); });
    child.kill();
    
    var bench = [5, 6];
    bench.forEach(function (depth)
    {
        var gg = new ChessGame(), s = Date.now(), n = gg.perft(depth);
        console.log("   bench: perft(" + depth + ") = " + n + " nodes in " + (Date.now() - s) + " ms");
    });
    
    console.log(fails ? "\n" + fails + " FAILURES" : "\nALL PASS");
    process.exit(fails ? 1 : 0);
}()).catch(function (e)
{
    console.error("engine cross-check failed: " + e.message);
    process.exit(1);
});
