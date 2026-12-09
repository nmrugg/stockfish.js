document.addEventListener("DOMContentLoaded", function onload()
{
    "use strict";
    
    var board_el = G.cde("div");
    var board = BOARD(board_el);
    var position_keys;
    var draw_by_rule;
    var evaler;
    var loading_el;
    /// Everything you can tweak lives in one bar above the board.
    var topbar_el = G.cde("div", {c: "topbar"});
    var player1_el = G.cde("div", {c: "ctrlGroup player_white"});
    var player2_el = G.cde("div", {c: "ctrlGroup player_black"});
    var rating_slider;
    var new_game_el;
    var setup_game_el;
    var flip_game_el;
    var piece_tray_el;
    var placing;
    var piece_names = {k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn"};
    var fen_el;
    var time_sel;
    var custom_time_el;
    /// The time control both players use: "" for none, or a "m:ss" string.
    var time_control = "";
    /// Whatever is in the custom box. It survives picking a preset, so the value
    /// you typed is still there when you come back to Custom.
    var custom_time = "";
    var game_info_text;
    var starting_new_game;
    var retry_move_timer;
    var clock_manager;
    var pieces_moved;
    var startpos;
    var debugging = false;
    /// Scriptable from the url: ?engine= ?side= ?level= ?think= ?time= ?fen= ?log=
    var params = new URLSearchParams(window.location.search);
    /// The engine glue resolves its .wasm relative to its own script directory, so
    /// pointing at the .js is all that is needed.
    var engine_js = params.get("engine") || "node_modules/stockfish/bin/stockfish-lite-single.js";
    /// A position to start from, from ?fen=; used once (see start_new_game).
    var setup_fen = "";
    var cur_pos_cmd;
    /// Which move of the game the board is showing (0 = the starting position).
    /// Normally this is the last one; it falls behind while you browse.
    var viewing_ply = 0;
    var game_history;
    /// How deep the evaler searches for the bar and the three lines. It is a
    /// separate engine from the players, so this does not slow anyone's move:
    /// on lite-single with MultiPV 3, depth 20 costs about 1.7s, 24 about 6s.
    var eval_depth = 20;
    var rating_font_style = "Impact,monospace,mono,sans-serif";
    var moves_manager;
    var engine_lines_el;
    var layout = {};
    var default_sd_time = "1:00";
    var time_presets = ["1:00", "3:00", "5:00", "10:00"];
    var showing_loading;
    var clockType;
    
    function error(str)
    {
        str = str || "Unknown error";
        
        alert("An error occured.\n" + str);
        throw new Error(str);
    }
    
    /// A dead worker otherwise just looks like an engine that never starts.
    function engine_failed(err)
    {
        console.error(err);
        alert("The chess engine stopped working.\n" + (err && err.message ? err.message : err) +
            "\n\nTry another engine with ?engine=...");
    }
    
    function load_engine(name)
    {
        /// One engine per AI player, plus the "evaler" (see init and make_type_change).
        /// loadEngine.js owns the worker and the command queue; the only thing added
        /// here is the warm-up search, because the first search of every engine pays
        /// for NNUE init (~2s), which looks like the time control is being ignored.
        var engine = loadEngine(engine_js, {onError: engine_failed});
        
        engine.send("uci");
        engine.send("isready");
        engine.send("go depth 1");
        
        if (debugging) {
            engine.stream = function onstream(line)
            {
                console.log((name || "engine") + ": " + line);
            };
        }
        
        return engine;
    }
    
    /// The panel (clocks, engine lines, move list) needs this much to stay
    /// readable. Below that the board shrinks instead of the moves being
    /// squeezed into slivers.
    var panel_min_width = 250;
    
    function calculate_board_size(w, h)
    {
        var snap,
            room;
        
        w = w || window.innerWidth;
        h = h || window.innerHeight;
        
        if (w > h) {
            w = h
        } else {
            h = w;
        }
        
        w = Math.round(w * .9);
        
        /// On a short window the height is the limit; on a narrow one it is what
        /// is left after the eval bar and the panel.
        room = window.innerWidth - panel_min_width - 90;
        
        if (w > room) {
            w = room;
        }
        
        if (w < 200) {
            w = 200;
        }
        
        /// Setup mode puts a piece tray under the board, and the page does not
        /// scroll, so the board has to give up the room it needs.
        if (piece_tray_el && piece_tray_el.style.display !== "none") {
            w -= piece_tray_el.offsetHeight + 24;
        }
        
        snap = w % board.board_details.files;
        
        w -= snap;
        
        return w;
    }
    
    function resize_board()
    {
        var size = calculate_board_size();
        
        board.size_board(size, size);
    }
    
    function onresize()
    {
        resize_board();
        rating_slider.resize();
        moves_manager.resize();
    }
    
    /// What the engine's removed `d` command used to answer, worked out locally by
    /// chessgame.js. It reads the same "position ..." command that gets sent to the
    /// engines, so the rules, the board, and every engine are driven off one string
    /// and cannot drift apart.
    var rules = ChessGame(),
        preview_rules = ChessGame();
    
    /// Load a "position ..." command into a ChessGame instance.
    function apply_pos(game, pos)
    {
        var cmd = String(typeof pos === "undefined" ? cur_pos_cmd : pos).trim(),
            moves_at,
            setup,
            moves,
            i;
        
        cmd = cmd.replace(/^position\s+/i, "");
        moves_at = cmd.search(/\bmoves\b/i);
        
        if (moves_at === -1) {
            setup = cmd;
            moves = [];
        } else {
            setup = cmd.substr(0, moves_at);
            moves = cmd.substr(moves_at + 5).trim().split(/\s+/);
        }
        
        setup = setup.trim();
        
        if (setup === "" || setup === "startpos") {
            if (game.set_fen(ChessGame.START_FEN)) {
                return false;
            }
        } else if (/^fen(\s|$)/i.test(setup)) {
            /// set_fen() rejects the nonsense FENs that make the wasm build call
            /// terminate_on_critical_error, so a bad position never reaches an engine.
            if (game.set_fen(setup.replace(/^fen\s*/i, ""))) {
                return false;
            }
        } else {
            return false;
        }
        
        for (i = 0; i < moves.length; i += 1) {
            if (!moves[i]) {
                continue;
            }
            if (!game.make_uci(moves[i])) {
                return false;
            }
        }
        
        return true;
    }
    
    function position_from_cmd(pos)
    {
        return apply_pos(rules, pos) ? rules.position_data() : null;
    }
    
    /// Kept as a callback so the callers did not have to change.
    function get_legal_moves(pos, cb)
    {
        cb(position_from_cmd(pos));
    }
    
    function is_insufficient_material(color)
    {
        var i,
            piece_counts = {
                knights: 0,
                bishops: 0,
                light_bishops: 0
            },
            piece_type;
        
        /// Check insufficient material
        /// 1. Only Kings
        /// 2. Kings and one knight
        /// 3. Kings and any number of bishops on either or one side all of which are on the same color
        ///NOTE: Could examine the fen position too, but it would take a little more work to determine bishop color.
        if (board.pieces) {
            for (i = board.pieces.length - 1; i >= 0; i -= 1) {
                /// Make sure the piece is on the board and it is one that we are counting.
                if (!board.pieces[i].captured && (!color || board.pieces[i].color === color)) {
                    piece_type = board.pieces[i].type;
                    if (piece_type === "p" || piece_type === "r" || piece_type === "q") {
                        piece_counts.others = 1;
                        break;
                        /// We found a mating piece. Stop now.
                    } else if (piece_type === "n") {
                        piece_counts.knights += 1;
                        if (piece_counts.knights > 1) {
                            break;
                        }
                    } else if (piece_type === "b") {
                        piece_counts.bishops += 1;
                        if ((board.pieces[i].rank + board.pieces[i].file) % 2) {
                            piece_counts.light_bishops += 1;
                        }
                    }
                }
            }
            return !piece_counts.others && ((!piece_counts.knights && !piece_counts.bishops) || ((piece_counts.knights === 1 && !piece_counts.bishops) ||(!piece_counts.knights && (piece_counts.light_bishops === 0 || (piece_counts.bishops === piece_counts.light_bishops)))))
        }
    }
    
    function is_draw_by_rule(fen, key)
    {
        var i,
            count = 1;
        
        /// Check 50 move rule
        if (fen.half_move_clock > 99) {
            return "50";
        }
        
        /// Check three-fold repition
        if (!key) {
            key = position_keys[position_keys.length - 1];
            ///NOTE: The last move and this one cannot be the same since a different player has moved.
            i = position_keys.length - 2;
        } else {
            i = position_keys.length - 1;
        }
        ///TODO: Delete keys after a capture, pawn movement, or castling abilities change.
        for (; i >= 0; i -= 1) {
            if (key === position_keys[i]) {
                count += 1;
                if (count === 3) {
                    return "3";
                }
            }
        }
        
        if (is_insufficient_material()) {
            return "material";
        }
    }
    
    function pause_game()
    {
        board.wait();
        G.events.trigger("gamePaused");
    }
    
    /// The game-over card. Rematch swaps the sides and keeps the time control,
    /// so you are not stuck playing the same colour over and over.
    function show_game_over(title, detail)
    {
        function close_and(fn)
        {
            return function onclick()
            {
                if (board.close_modular_window) {
                    board.close_modular_window();
                }
                
                fn();
            };
        }
        
        board.create_modular_window({
            content: G.cde("div", [
                G.cde("div", {c: "dialogTitle", t: title}),
                G.cde("div", {c: "dialogDetail", t: detail}),
                G.cde("div", {c: "dialogButtons"}, [
                    G.cde("button", {c: "gameButton", t: "Rematch", title: "Play again with the colours swapped"}, {click: close_and(function ()
                    {
                        swap_sides();
                        start_new();
                    })}),
                    G.cde("button", {c: "gameButton", t: "New Game"}, {click: close_and(function ()
                    {
                        start_new();
                    })}),
                    G.cde("button", {c: "gameButton", t: "Setup", title: "Set up a position"}, {click: close_and(function ()
                    {
                        init_setup();
                    })}),
                ]),
            ]),
            cancelable: true,
            open: true,
        });
    }
    
    function flip_board()
    {
        board.flip();
        order_clocks();
    }
    
    /// The clock of whoever sits at the bottom of the board goes at the bottom of
    /// the move list.
    function order_clocks()
    {
        if (!clock_manager || !clock_manager.els) {
            return;
        }
        
        if (board.is_flipped()) {
            layout.clock_row.appendChild(clock_manager.els.w);
            layout.clock_row.appendChild(clock_manager.els.b);
        } else {
            layout.clock_row.appendChild(clock_manager.els.b);
            layout.clock_row.appendChild(clock_manager.els.w);
        }
    }
    
    /// White at the bottom, unless the human is playing black against the
    /// computer - then the board turns over so you sit behind your own pieces.
    /// Only called when the sides change, so a hand-flip is not fought.
    function apply_orientation()
    {
        board.flip(board.players.b.type === "human" && board.players.w.type === "ai");
        order_clocks();
    }
    
    function swap_sides()
    {
        var w = board.players.w.type,
            b = board.players.b.type;
        
        set_sides(b, w);
        save_settings();
    }
    
    function set_legal_moves(cb)
    {
        get_legal_moves(cur_pos_cmd, function onget(moves)
        {
            if (!moves) {
                error("Invalid position: " + cur_pos_cmd);
            }
            
            position_keys.push(moves.key);
            show_fen(fen_text(moves.fen));
            
            draw_by_rule = is_draw_by_rule(moves.fen);
            
            /// Is the game still on?
            ///TODO: Only AI should automatically claim 50 move rule. (And probably not the lower levels).
            if (moves.uci.length && !draw_by_rule) {
                board.set_legal_moves(moves);
                if (cb) {
                    cb();
                }
            } else {
                board.set_legal_moves(moves);
                if (board.get_mode() === "play") {
                    /// No legal moves decides mate/stalemate, and it outranks a rule-based
                    /// draw (eg., mate delivered on the 100th half-move is a win, not a draw).
                    if (!moves.uci.length && moves.checkers.length) {
                        show_game_over(
                            (board.turn === "b" ? "White" : "Black") + " wins",
                            (board.turn === "b" ? "Black" : "White") + " is checkmated"
                        );
                    } else if (!moves.uci.length && draw_by_rule === "material") {
                        /// A bare dead position (K+B vs K) is a draw by insufficient
                        /// material; "stalemate" is only the right word when the
                        /// position could otherwise still matter.
                        show_game_over("Draw", "insufficient material");
                    } else if (!moves.uci.length) {
                        show_game_over("Draw", "stalemate");
                    } else if (draw_by_rule === "50") {
                        show_game_over("Draw", "by the fifty-move rule");
                    } else if (draw_by_rule === "3") {
                        show_game_over("Draw", "by threefold repetition");
                    } else if (draw_by_rule === "material") {
                        show_game_over("Draw", "insufficient material");
                    }
                    
                    pause_game();
                }
            }
        });
    }
    
    function prep_eval(pos, ply)
    {
        game_history[ply].pos = pos;
        
        setTimeout(eval_stack, 0);
    }
    
    function eval_stack()
    {
        var i;
        
        for (i = game_history.length - 1; i >= 0; i -= 1) {
            if (!game_history[i].evaled) {
                return eval_pos(i);
            }
        }
    }
    
    G.events.attach("evaled", eval_stack);
    
    function eval_pos(ply)
    {
        /// If we are in the middle of an eval, stop it and do the latest one.
        if (evaler.busy) {
            if (evaler.cur_ply === ply) {
                return;
            }
            evaler.stop = true;
            return evaler.send("stop");
        }
        
        evaler.stop = false;
        evaler.busy = true;
        evaler.cur_ply = ply;
        
        evaler.send(game_history[ply].pos);
        
        evaler.send("go depth " + eval_depth, function ongo(str)
        {
            var matches = str.match(/^bestmove\s(\S+)(?:\sponder\s(\S+))?/);
            
            if (game_history[ply] && !evaler.stop) {
                if (matches) {
                    game_history[ply].eval_best_move = matches[1];
                    game_history[ply].eval_ponder = matches[2];
                }
                
                game_history[ply].evaled = true;
            }
            evaler.busy = false;
            G.events.trigger("evaled", {ply: ply});
        }, function stream(str)
        {
            /// Each field gets its own anchored match. One greedy regex would
            /// happily read "seldepth 19" as the depth.
            var depth_m = /\bdepth (\d+)\b/.exec(str),
                score_m = /\bscore (cp|mate) (-?\d+)\b/.exec(str),
                pv_m = /\bpv (\S.*)/.exec(str),
                which = /\bmultipv (\d+)\b/.exec(str),
                line,
                score,
                type,
                depth,
                pv,
                data;
            
            /// Are we still supposed to be evaling?
            ///NOTE: When a new game starts, the game_history array will be empty.
            if (game_history[ply]) {
                if (depth_m && score_m) {
                    depth = Number(depth_m[1]);
                    type = score_m[1];
                    score = Number(score_m[2]);
                    pv = pv_m ? pv_m[1].trim().split(/\s+/) : [];
                    which = which ? Number(which[1]) : 1;
                    
                    /// Convert the relative score to an absolute score.
                    if (game_history[ply].turn === "b") {
                        score *= -1;
                    }
                    
                    line = {score: score, type: type, depth: depth, pv: pv, turn: game_history[ply].turn};
                    (game_history[ply].eval_lines = game_history[ply].eval_lines || [])[which - 1] = line;
                    
                    if (which > 1) {
                        /// The bar and the move list only follow the best line.
                        return;
                    }
                    
                    game_history[ply].eval_score = score;
                    game_history[ply].eval_type = type;
                    game_history[ply].eval_depth = depth;
                    game_history[ply].eval_pv = pv;
                    
                    data = line;
                } else if (!which && /score mate 0\b/.test(str)) {
                    game_history[ply].eval_score = 0;
                    game_history[ply].eval_type = "mate";
                    game_history[ply].eval_depth = 0;
                    data = {score: 0, type: "mate", depth: 0, pv: [], turn: game_history[ply].turn};
                }
            }
            
            if (data) {
                data.ply = ply;
                data.turn = game_history[ply].turn;
                G.events.trigger("eval", data);
                G.events.trigger("eval_lines", {ply: ply, lines: game_history[ply].eval_lines});
            }
        });
    }
    
    function onengine_move(str)
    {
        var res = str.match(/^bestmove\s(\S+)(?:\sponder\s(\S+))?/),
            player = board.players[board.turn],
            uci,
            ponder,
            pos,
            legal_moves = board.get_legal_moves(),
            san;
        
        if (board.get_mode() !== "play") {
            return;
        }
        
        if (viewing_ply !== game_history.length - 1) {
            /// The engine moved on while the board was showing an earlier position;
            /// put the real position back before the move goes down.
            go_to_ply(game_history.length - 1);
        }
        
        if (!res) {
            error("Can't get move: " + str);
        }
        
        if (!board.is_legal_move(res[1])) {
            console.log("!!!!!!!!!!!!!!!!!!!!!!!!");
            console.log("ILLEGAL MOVE: " + res[1]);
            console.log("!!!!!!!!!!!!!!!!!!!!!!!!");
            
            if (!legal_moves || !legal_moves.uci) {
                error("Cannot find a legal move");
            }
            /// Just use the first legal move
            uci = legal_moves.uci[0];
            ponder = "";
        } else {
            uci = res[1];
            ponder = res[2];
        }
        
        ///TODO: Allow ponder.
        player.engine.ponder_move = ponder;
        
        board.move(uci);
        set_cur_pos_cmd();
        
        san = board.get_san(uci)
        
        /// Clear legal moves to indicate that we are between moves. (This is used by the clock manager to determine if it should look call the flag.)
        board.set_legal_moves({});
        
        /// Wait until we set legal moves. It's only fair.
        clock_manager.stop_timer();
        set_legal_moves(function onset()
        {
            tell_engine_to_move();
            if (board.get_mode() === "play") {
                clock_manager.start_timer();
            }
        });
        
        G.events.trigger("move", {uci: uci, ponder: ponder, san: san});
    }
    
    function onthinking(str)
    {
        if (debugging) {
            console.log("thinking: " + str);
        }
    }
    
    function set_cur_pos_cmd()
    {
        var cmd = "position " + startpos,
            ply = 0;
        
        if (board.moves && board.moves.length) {
            ply = board.moves.length;
            cmd += " moves " + board.moves.join(" ");
        }
        
        cur_pos_cmd = cmd;
    }
    
    function start_fen()
    {
        return startpos === "startpos" ? ChessGame.START_FEN : startpos.replace(/^fen\s+/i, "");
    }
    
    function move_onclick(ply)
    {
        return function onclick()
        {
            go_to_ply(ply);
        };
    }
    
    /// Show the position after `ply` moves without changing the game.
    function go_to_ply(ply)
    {
        var game,
            moves = [],
            i;
        
        if (!game_history) {
            return;
        }
        
        if (ply < 0) {
            ply = 0;
        }
        if (ply > game_history.length - 1) {
            ply = game_history.length - 1;
        }
        
        if (ply === viewing_ply) {
            return;
        }
        
        game = ChessGame(start_fen());
        
        for (i = 1; i <= ply; i += 1) {
            moves.push(game_history[i].move);
            game.make_uci(game_history[i].move);
        }
        
        /// set_board() also closes any open window (the game-over message) and
        /// rebuilds the pieces, so rewinding a finished game is the whole of it.
        if (clockType === "sd") {
            clock_manager.set_time("w", "sd", {time: game_history[ply].clock.w});
            clock_manager.set_time("b", "sd", {time: game_history[ply].clock.b});
        }
        board.set_board(game.fen());
        board.moves = moves;
        set_cur_pos_cmd();
        board.set_legal_moves(game.position_data());
        
        viewing_ply = ply;
        moves_manager.set_highlighted(ply);
        show_fen(game.fen());
        
        /// Rewinding a finished game resumes it; the next move replaces the rest
        /// of the line (see on_human_move).
        if (ply < game_history.length - 1 && board.get_mode() !== "play") {
            draw_by_rule = null;
            hide_loading();
        }
        
        /// Put that position's evaluation on the bar, if we ever got one.
        if (game_history[ply].eval_lines) {
            G.events.trigger("eval_lines", {ply: ply, lines: game_history[ply].eval_lines});
        }
        
        if (typeof game_history[ply].eval_score === "number") {
            G.events.trigger("eval", {
                ply: ply,
                score: game_history[ply].eval_score,
                type: game_history[ply].eval_type,
                depth: game_history[ply].eval_depth,
                pv: game_history[ply].eval_pv,
                turn: game_history[ply].turn,
            });
        }
    }
    
    /// Throw away everything after `ply` moves, so a move made while looking back
    /// replaces the old line instead of starting a variation.
    function cut_line(ply)
    {
        var i;
        
        game_history.length = ply + 1;
        position_keys.length = ply + 1;
        draw_by_rule = null;
        
        moves_manager.reset_moves();
        
        for (i = 1; i <= ply; i += 1) {
            moves_manager.add_move({
                color: game_history[i].color,
                san: game_history[i].san,
                time: game_history[i].move_time,
                ply: i - 1,
                id: i,
                onclick: move_onclick(i),
            });
        }
    }
    
    function use_depth(player)
    {
        /// On a timed game, if the player has more than 20 secs per depth, then limit to that depth.
        /// We don't want to always force an ai to use a depth because it may take too long when time is low.
        return player.engine.depth && (!player.has_time || (player.time > player.engine.depth * 20000));
    }
    
    function tell_engine_to_move()
    {
        ///NOTE: Without time, it thinks really fast. So, we give it a something to make it move reasonably quickly.
        ///      This time is also tweaked based on the level.
        var default_time = 1200 * 60, /// 1 minute
            wtime,
            btime,
            depth,
            player = board.players[board.turn];
        
        if (board.get_mode() !== "play") {
            return;
        }
        
        function tweak_default_time(player)
        {
            var level;
            
            if (player.type === "ai") {
                level = player.engine.level;
            } else {
                level = 20;
            }
            return default_time + (default_time * (level / 20));
        }
        
        if (player.type === "ai") {
            /// Pause the game if the computer is not ready.
            ///TODO: Unpause when changed to human.
            if (!player.engine.loaded || !player.engine.ready) {
                show_loading();
                return retry_move_timer = setInterval(function onretry()
                {
                    if (player.engine.loaded && player.engine.ready) {
                        hide_loading();
                        clearInterval(retry_move_timer);
                        tell_engine_to_move();
                    }
                }, 100);
            }
            
            if (board.players.w.has_time) {
                wtime = board.players.w.time;
            } else {
                wtime = tweak_default_time(board.players.w);
                
            }
            if (board.players.b.has_time) {
                btime = board.players.b.time;
            } else {
                btime = tweak_default_time(board.players.b);
            }
            
            if (use_depth(player)) {
                depth = player.engine.depth;
            }
            
            player.engine.send(cur_pos_cmd);
            player.engine.send("go " + (typeof depth !== "undefined" ? "depth " + depth : "") + " wtime " + wtime + " btime " + btime , onengine_move, onthinking);
            return true;
        }
    }
    
    function on_human_move(uci, san)
    {
        if (viewing_ply < game_history.length - 1) {
            /// The board is showing an earlier position: this move replaces the
            /// rest of the line. (board.moves already has it; track_move put it
            /// there, and it is exactly one move longer than the view.)
            cut_line(viewing_ply);
        }
        
        set_cur_pos_cmd();
        
        ///NOTE: We need to get legal moves (even for AI) because we need to know if a move is castling or not.
        set_legal_moves(tell_engine_to_move);
        
        G.events.trigger("move", {uci: uci, san: san});
    }
    
    function all_ready(cb)
    {
        function ready_black()
        {
            if (board.players.b.type === "ai") {
                board.players.b.engine.send("isready", cb);
            } else {
                cb();
            }
        }
        
        evaler.send("isready", function evaler_ready()
        {
            if (board.players.w.type === "ai") {
                board.players.w.engine.send("isready", ready_black);
            } else {
                ready_black();
            }
        });
    }
    
    function all_flushed(cb)
    {
        function wait()
        {
            setTimeout(function retry()
            {
                all_flushed(cb);
            }, 100);
        }
        
        if (evaler.get_queue_len()) {
            return wait();
        }
        
        if (board.players.w.type === "ai" && board.players.w.engine.get_queue_len()) {
            return wait();
        }
        
        if (board.players.b.type === "ai" && board.players.b.engine.get_queue_len()) {
            return wait();
        }
        
        all_ready(cb);
    }
    
    function stop_game()
    {
        /// Prevent possible future moves.
        clearInterval(retry_move_timer);
        
        ///TODO: Need a better loading thing for each indivually.
        if (board.players.w.type === "ai") {
            board.players.w.engine.stop_moves();
        }
        if (board.players.b.type === "ai") {
            board.players.b.engine.stop_moves();
        }
    }
    
    function init_setup()
    {
        pause_game();
        new_game_el.textContent = "Start Game";
        setup_game_el.disabled = true;
        hide_loading(true);
        board.enable_setup();
        G.events.trigger("initSetup");
    }
    
    /// Setup mode: pick a piece from the tray, click a square to put it there.
    /// Dragging a piece off the board still removes it, as it always did.
    function make_piece_tray()
    {
        piece_tray_el = G.cde("div", {c: "pieceTray"});
        
        ["w", "b"].forEach(function oneach(color)
        {
            var row = G.cde("div", {c: "trayRow"});
            
            row.appendChild(G.cde("span", {c: "trayLabel", t: color === "w" ? "White" : "Black"}));
            
            ["k", "q", "r", "b", "n", "p"].forEach(function oneach(type)
            {
                var el = G.cde("div", {
                    c: "trayPiece",
                    title: (color === "w" ? "White " : "Black ") + piece_names[type],
                });
                
                el.style.backgroundImage = "url(\"" + encodeURI(board.pieces_path + board.theme + "/" + color + type + ".svg") + "\")";
                el.addEventListener("click", function ()
                {
                    set_placing({color: color, type: type}, el);
                });
                
                row.appendChild(el);
            });
            
            piece_tray_el.appendChild(row);
        });
        
        var eraser = G.cde("div", {c: "trayPiece trayErase", title: "Take a piece off a square"});
        eraser.textContent = "\u00d7";
        eraser.addEventListener("click", function ()
        {
            set_placing({erase: true}, eraser);
        });
        piece_tray_el.appendChild(eraser);
        
        layout.board_cell.appendChild(piece_tray_el);
        
        G.events.attach("board_mode_change", function (e)
        {
            piece_tray_el.style.display = e.mode === "setup" ? "flex" : "none";
            
            if (e.mode !== "setup") {
                clear_placing();
            }
            
            /// The tray only fits if the board makes room for it.
            onresize();
        });
        
        board.el.addEventListener("click", function (e)
        {
            var square, occupant;
            
            if (!placing || board.get_mode() !== "setup") {
                return;
            }
            
            square = board.square_at(e);
            
            if (!square) {
                return;
            }
            
            occupant = board.get_piece(square.rank, square.file);
            
            if (occupant) {
                board.remove_piece(occupant);
            }
            
            if (!placing.erase) {
                board.add_piece({
                    color: placing.color,
                    rank: square.rank,
                    file: square.file,
                    type: placing.type,
                });
            }
            
            /// Keep the FEN box honest while you build a position.
            show_fen(board.get_fen(true) + " - - 0 1");
        });
        
        piece_tray_el.style.display = "none";
    }
    
    function set_placing(item, el)
    {
        /// Clicking the same tray piece again puts it back.
        if (placing && placing.el === el) {
            clear_placing();
            return;
        }
        
        clear_placing();
        
        placing = item;
        placing.el = el;
        el.classList.add("placing");
        board.el.classList.add("placing");
    }
    
    function clear_placing()
    {
        if (placing && placing.el) {
            placing.el.classList.remove("placing");
        }
        
        placing = null;
        board.el.classList.remove("placing");
    }
    
    function check_startpos(cb)
    {
        /// The default position is always right.
        if (startpos === "startpos") {
            return setTimeout(function ()
            {
                cb(true);
            }, 0);
        }
        
        check_fen(startpos, cb);
    }
    
    function check_fen(fen, cb)
    {
        function return_val(is_valid)
        {
            setTimeout(function ()
            {
                cb(is_valid);
            }, 0);
        }
        
        /// A simple check to see if the FEN makes sense.
        if (!/^\s*fen\s+[^\/\s]*\/[^\/\s]*\/[^\/\s]*\/[^\/\s]*\/[^\/\s]*\/[^\/\s]*\/[^\/\s]*\/[^\/\s]*/i.test(fen)) {
            return return_val(false);
        }
        
        /// chessgame.js has already rejected anything without exactly one king per
        /// side, pawns on the back rank, too many pieces, and so on.
        get_legal_moves("position " + fen, function onget(data)
        {
            if (!data || !data.uci.length) {
                /// The starting side needs a valid move.
                return return_val(false);
            }
            
            get_legal_moves("position fen " + data.fen.placement + " " + (data.fen.turn === "w" ? "b" : "w"), function onget(data)
            {
                /// There must not be anyone already checking the opponent's king.
                return return_val(!!data && !data.checkers.length);
            });
        });
    }
    
    function start_new()
    {
        game_info_text.textContent = "";
        start_new_game();
    }
    
    function start_new_game()
    {
        var dont_reset = board.get_mode() === "setup",
            stop_new_game;
        
        show_loading();
        
        new_game_el.textContent = "New Game";
        setup_game_el.disabled = false;
        
        if (starting_new_game) {
            return;
        }
        
        starting_new_game = true;
        
        /// Stop loading a new game if the user clicks on setup.
        G.events.attach("initSetup", function ()
        {
            stop_new_game = true;
        }, true);
        
        stop_game();
        
        game_history = [];
        
        evaler.send("stop");
        evaler.send("ucinewgame");
        
        if (board.players.w.type === "ai") {
            board.players.w.engine.send("ucinewgame");
        }
        if (board.players.b.type === "ai") {
            board.players.b.engine.send("ucinewgame");
        }
        
        all_flushed(function start_game()
        {
            if (stop_new_game) {
                return starting_new_game = false;
            }
            
            if (setup_fen) {
                /// From ?fen=; already validated, so it keeps all six fields.
                board.set_board(setup_fen);
                startpos = "fen " + setup_fen;
                setup_fen = "";
            } else if (dont_reset) {
                ///TEMP: There needs to be a way to set turn, castling, and moves (maybe also a PGN and FEN importer).
                startpos = board.get_fen() + " w - - 0 1";
                board.turn = "w";
                board.set_board(startpos);
                startpos = "fen " + startpos;
                ///TODO: Get move count.
                /*
                if (move_count > 0) {
                    board.messy = true;
                }
                */
            } else {
                board.set_board();
                startpos = "startpos";
            }
            
            check_startpos(function oncheck(is_valid)
            {
                if (stop_new_game) {
                    return starting_new_game = false;
                }
                
                if (!is_valid) {
                    starting_new_game = false;
                    pause_game();
                    hide_loading(true);
                    alert("Position is invalid");
                    return;
                }
                
                position_keys = [];
                draw_by_rule = null;
                viewing_ply = 0;
                pieces_moved = false;
                
                set_cur_pos_cmd();
                set_legal_moves(function onset()
                {
                    if (stop_new_game) {
                        return starting_new_game = false;
                    }
                    
                    game_history = [{
                        turn: board.turn,
                        pos: "position " + startpos,
                        clock: {w: board.players.w.time, b: board.players.b.time},
                    }];
                    
                    /// A FEN that says "move 20" should list its moves from 20.
                    moves_manager.set_move_offset(Number(start_fen().split(" ")[5]) - 1);
                    
                    prep_eval(game_history[0].pos, 0);
                    
                    clock_manager.reset_clocks();
                    starting_new_game = false;
                    hide_loading();
                    tell_engine_to_move();
                    G.events.trigger("newGameBegins");
                });
            });
        });
    }
    //setInterval(start_new_game, 30000);
    
    function change_selected(el, value)
    {
        var i;
        
        for (i = el.options.length - 1; i >= 0; i -= 1) {
            /// Option values are always strings, and the levels come in as numbers.
            if (el.options[i].value === String(value)) {
                el.selectedIndex = i;
                break;
            }
        }
    }
    
    function get_other_player(player)
    {
        return board.players[player.color === "w" ? "b" : "w"];
    }
    
    function make_type_change(player)
    {
        function set_type(type)
        {
            var other_player,
                this_engine,
                tmp_engine;
            
            if (type === "human" || type === "ai") {
                change_selected(player.els.type, type);
                
                if (type !== player.type) {
                    player.type = type;
                    if (player.type === "ai") {
                        if (!player.engine) {
                            other_player = get_other_player(player);
                            if (other_player.type === "human" && other_player.engine) {
                                player.engine = other_player.engine;
                                delete other_player.engine;
                            } else {
                                player.engine = load_engine();
                                /// Keep the correct engine, even if it gets switched.
                                this_engine = player.engine;
                                ///NOTE: This shows that it's loaded so that we know that it can move.
                                player.engine.send("uci", function onload()
                                {
                                    /// Make sure it's all ready too.
                                    ///NOTE: We need to link directly to the engine because it could get switched while loading.
                                    this_engine.send("isready");
                                });
                            }
                        }
                        
                        /// Set the AI level if not already.
                        player.set_level(player.level);
                        
                        if (board.get_mode() === "play") {
                            set_cur_pos_cmd();
                            tell_engine_to_move();
                        }
                        player.els.level.style.display = "inline-block";
                    } else { /// Human
                        if (player.engine) {
                            player.engine.stop_moves();
                        }
                        player.els.level.style.display = "none";
                        other_player = get_other_player(player);
                        
                        /// Do we have an engine we don't need now and the other player needs one?
                        if (player.engine && other_player.type === "ai" && !other_player.engine.ready && player.engine.started < other_player.engine.started) {
                            /// Switch engines.
                            tmp_engine = player.engine;
                            player.engine = other_player.engine;
                            other_player.engine = tmp_engine;
                            
                            /// Reset levels.
                            player.set_level(player.level);
                            other_player.set_level(other_player.level);
                        }
                    }
                }
            }
        }
        
        function onchange()
        {
            set_type(this.value);
            apply_orientation();
            save_settings();
        }
        
        player.set_type = set_type;
        
        return onchange;
    }
    
    function make_set_level(player)
    {
        function set_level(level)
        {
            var depth,
                err_prob,
                max_err;
            
            if (level < 0) {
                level = 0;
            }
            if (level > 20) {
                level = 20;
            }
            
            /// Nothing to change.
            if (level === player.engine.level) {
                return false;
            }
            
            /// Change thinking depth allowance.
            if (level < 2) {
                depth = "1";
            } else if (level < 4) {
                depth = "2";
            } else if (level < 6) {
                depth = "3";
            } else if (level < 8) {
                depth = "4";
            }
            
            player.level = level;
            player.engine.level = level;
            player.engine.depth = depth;
            
            change_selected(player.els.level, level);
            
            if (player.engine) {
                player.engine.send("setoption name Skill Level value " + level);
                
                ///NOTE: Stockfish level 20 does not make errors (intentially), so these numbers have no effect on level 20.
                /// Level 0 starts at 1
                err_prob = Math.round((level * 6.35) + 1);
                /// Level 0 starts at 5
                max_err = Math.round((level * -0.25) + 5);
                
                player.engine.err_prob = err_prob;
                player.engine.max_err  = max_err;
                
                player.engine.send("setoption name Skill Level Maximum Error value " + max_err);
                player.engine.send("setoption name Skill Level Probability value " + err_prob);
                
                ///NOTE: Could clear the hash to make the player more like it's brand new.
                /// player.engine.send("setoption name Clear Hash");
            }
        }
        
        function onchange()
        {
            set_level(parseFloat(this.value));
            save_settings();
        }
        
        player.set_level = set_level;
        
        return onchange;
    }
    
    function time_from_str(str)
    {
        var split,
            mil = 0,
            sec = 0,
            min = 0,
            hour = 0,
            day = 0;
        
        if (typeof str === "number") {
            return str;
        } else if (typeof str === "string") {
            split = str.split(":");
            
            if (split.length === 1) {
                sec = split[0];
            } else if (split.length === 2) {
                min = split[0];
                sec = split[1];
            } else if (split.length === 3) {
                hour = split[0];
                min  = split[1];
                sec  = split[2];
            } else if (split.length > 3) {
                day  = split[0];
                hour = split[1];
                min  = split[2];
                sec  = split[3];
            }
            split = sec.split(".");
            if (split.length === 2) {
                sec = split[0];
                mil = split[1];
                if (mil.length === 1) {
                    mil *= 100;
                } else if (mil.length === 2) {
                    mil *= 10;
                } else {
                    /// It can't be greater than 999 (i.e., longer than 3 digits).
                    mil = mil.substr(0, 3);
                }
            } else {
                sec = String(Math.round(sec));
            }
            
            return Number(mil) + (sec * 1000) + (min * 1000 * 60) + (hour * 1000 * 60 * 60) + (day * 1000 * 60 * 60 * 24);
        }
    }
    
    function make_set_time_type(player)
    {
        function set_time_type(type)
        {
            if (type !== "none" && type !== "sd") {
                type = "none";
            }
            
            if (player.time_type !== type) {
                player.time_type = type;
                
                if (type === "sd") {
                    /// The caller sets the amount; there is no per-player box any more.
                    player.set_sd_time(time_control || default_sd_time);
                } else {
                    player.time = "";
                    player.start_time = "";
                    clock_manager.clear(player.color);
                }
                /// This is faster than comparing a string.
                player.has_time = type !== "none";
            }
            
            /// The moves box may need to be resized too.
            if (moves_manager) {
                moves_manager.resize();
            }
        }
        
        function onchange()
        {
            set_time_type(this.value);
        }
        
        player.set_time_type = set_time_type;
        
        return onchange;
    }
    
    function make_set_sd_time(player)
    {
        function set_sd_time(time)
        {
            clock_manager.set_time(player.color, "sd", {time: time});
        }
        
        function onchange()
        {
            set_sd_time(this.value);
        }
        
        player.set_sd_time = set_sd_time;
        
        return onchange;
    }
    
    function add_player_els(el, player)
    {
        var level_el = G.cde("select", null, {all_on_changes: make_set_level(player)}, [
            G.cde("option", {t:  0, value:  0, selected: player.level ===  0}),
            G.cde("option", {t:  1, value:  1, selected: player.level ===  1}),
            G.cde("option", {t:  2, value:  2, selected: player.level ===  2}),
            G.cde("option", {t:  3, value:  3, selected: player.level ===  3}),
            G.cde("option", {t:  4, value:  4, selected: player.level ===  4}),
            G.cde("option", {t:  5, value:  5, selected: player.level ===  5}),
            G.cde("option", {t:  6, value:  6, selected: player.level ===  6}),
            G.cde("option", {t:  7, value:  7, selected: player.level ===  7}),
            G.cde("option", {t:  8, value:  8, selected: player.level ===  8}),
            G.cde("option", {t:  9, value:  9, selected: player.level ===  9}),
            G.cde("option", {t: 10, value: 10, selected: player.level === 10}),
            G.cde("option", {t: 11, value: 11, selected: player.level === 11}),
            G.cde("option", {t: 12, value: 12, selected: player.level === 12}),
            G.cde("option", {t: 13, value: 13, selected: player.level === 13}),
            G.cde("option", {t: 14, value: 14, selected: player.level === 14}),
            G.cde("option", {t: 15, value: 15, selected: player.level === 15}),
            G.cde("option", {t: 16, value: 16, selected: player.level === 16}),
            G.cde("option", {t: 17, value: 17, selected: player.level === 17}),
            G.cde("option", {t: 18, value: 18, selected: player.level === 18}),
            G.cde("option", {t: 19, value: 19, selected: player.level === 19}),
            G.cde("option", {t: 20, value: 20, selected: player.level === 20}),
        ]);
        
        var type_el = G.cde("select", null, {all_on_changes: make_type_change(player)}, [
            G.cde("option", {t: "Human", value: "human", selected: player.type === "human"}),
            G.cde("option", {t: "Computer", value: "ai", selected: player.type === "ai"}),
        ]);
        
        /// The time control lives by the buttons and applies to both players, so
        /// these two only exist to give the player their setters.
        make_set_time_type(player);
        make_set_sd_time(player);
        
        el.appendChild(G.cde("span", {c: "ctrlLabel", t: player.color === "w" ? "White" : "Black"}));
        el.appendChild(type_el);
        el.appendChild(level_el);
        
        player.els = {
            type: type_el,
            level: level_el,
        };
    }
    
    function create_players()
    {
        board.players.w.level = 20;
        board.players.b.level = 20;
        
        add_player_els(player1_el, board.players.w);
        add_player_els(player2_el, board.players.b);
        
        board.players.w.set_type("human");
        board.players.b.set_type("ai");
        
        board.players.w.set_time_type("none");
        board.players.b.set_time_type("none");
    }
    
    function fen_text(fen)
    {
        return [
            fen.placement,
            fen.turn,
            fen.castling_ability,
            fen.en_passant,
            fen.half_move_clock,
            fen.full_move_counter,
        ].join(" ");
    }
    
    function show_fen(fen)
    {
        if (fen_el) {
            fen_el.value = fen;
        }
    }
    
    /// Put the time select and the custom box back to where they stand.
    function show_time_control(force_custom)
    {
        if (!time_sel) {
            return;
        }
        
        if (!time_control) {
            time_sel.value = "";
            custom_time_el.style.display = "none";
            return;
        }
        
        custom_time_el.value = custom_time || time_control || default_sd_time;
        
        if (!force_custom && time_presets.indexOf(time_control) > -1) {
            time_sel.value = time_control;
            custom_time_el.style.display = "none";
        } else {
            time_sel.value = "custom";
            custom_time_el.style.display = "inline-block";
        }
    }
    
    /// One time control for both players. Kingdom's clock only knows sudden
    /// death, so "custom" is just another amount of time.
    function set_time_control(value, from_box)
    {
        var time = String(from_box ? custom_time_el.value : value).trim();
        
        /// "" means no clock, which is not an invalid time.
        if (time && !time_from_str(time)) {
            alert("Invalid time: " + time);
            time_control = time_control || default_sd_time;
            show_time_control(from_box);
            return;
        }
        
        time_control = time;
        
        /// Keep the box showing the last custom amount even while a preset is in
        /// use, so switching back to Custom does not lose it.
        if (from_box || (time && time_presets.indexOf(time) === -1)) {
            custom_time = time;
        }
        
        /// Picking "Custom..." should open the box even if the time happens to
        /// match a preset.
        show_time_control(from_box);
        
        ["w", "b"].forEach(function oneach(color)
        {
            if (time) {
                board.players[color].set_time_type("sd");
                board.players[color].set_sd_time(time);
            } else {
                board.players[color].set_time_type("none");
            }
        });
        
        save_settings();
    }
    
    function create_center()
    {
        new_game_el = G.cde("button", {c: "gameButton", t: "New Game"}, {click: function () {start_new()}});
        setup_game_el = G.cde("button", {c: "gameButton", t: "Setup Game"}, {click: function () {init_setup()}});
        flip_game_el = G.cde("button", {c: "gameButton flipButton", t: "Flip", title: "Turn the board over"}, {click: flip_board});
        game_info_text = G.cde("span", {c: "gameInfoText"});
        
        time_sel = G.cde("select", {
            c: "gameSelect",
            title: "Time control",
            onchange: function ()
            {
                set_time_control(time_sel.value, time_sel.value === "custom");
            },
        }, [
            G.cde("option", {value: "", t: "No time limit"}),
            G.cde("option", {value: "1:00", t: "Bullet 1 min", selected: "selected"}),
            G.cde("option", {value: "3:00", t: "Blitz 3 min"}),
            G.cde("option", {value: "5:00", t: "Blitz 5 min"}),
            G.cde("option", {value: "10:00", t: "Rapid 10 min"}),
            G.cde("option", {value: "custom", t: "Custom..."}),
        ]);
        
        custom_time_el = G.cde("input", {
            c: "customTime",
            type: "text",
            size: 6,
            title: "Minutes:seconds",
            value: default_sd_time,
            oninput: function ()
            {
                var value = custom_time_el.value.trim();
                
                /// Remember it as you type, so reloading before you blur the box
                /// does not lose it. Half-typed times ("2:") are skipped until
                /// they parse. The clocks are not touched until you commit.
                if (time_from_str(value)) {
                    time_control = value;
                    save_settings();
                }
            },
            onchange: function ()
            {
                set_time_control(custom_time_el.value, true);
            },
        });
        
        fen_el = G.cde("input", {
            c: "fenInput",
            type: "text",
            size: 46,
            title: "Position (FEN). Edit it and press Enter to start a game from there.",
            autocorrect: "off",
            autocapitalize: "none",
            spellcheck: false,
            onchange: function ()
            {
                var value = fen_el.value.trim();
                
                if (!value) {
                    /// They are clearing it to retype it; that is not a position.
                    return;
                }
                
                try {
                    /// Normalize it, and reject it before an engine ever sees it.
                    setup_fen = ChessGame(value).fen();
                } catch (e) {
                    alert("Invalid FEN: " + value);
                    show_fen();
                    return;
                }
                
                start_new();
            },
        });
        
        topbar_el.appendChild(G.cde("documentFragment", [
            new_game_el,
            setup_game_el,
            flip_game_el,
            player1_el,
            player2_el,
            G.cde("span", {c: "ctrlLabel", t: "Time"}),
            time_sel,
            custom_time_el,
            G.cde("span", {c: "ctrlLabel", t: "FEN"}),
            fen_el,
            game_info_text,
        ]));
        
        /// Bullet by default.
        time_control = default_sd_time;
        set_time_control(time_control, false);
    }
    
    /// The engine's pv is UCI; show it as SAN with move numbers, and keep the
    /// FEN after each move so hovering one can preview it.
    function pv_to_san(pos, pv)
    {
        var san = [],
            fens = [],
            i,
            made,
            white_to_move,
            move_no;
        
        if (!apply_pos(preview_rules, pos)) {
            return {san: san, fens: fens};
        }
        
        move_no = Number(preview_rules.fen().split(" ")[5]);
        
        for (i = 0; i < pv.length && i < 12; i += 1) {
            white_to_move = preview_rules.turn() === ChessGame.WHITE;
            made = preview_rules.make_uci(pv[i]);
            if (!made) {
                break;
            }
            if (white_to_move) {
                san.push(move_no + ". " + made.san);
            } else if (i === 0) {
                /// Black's first move still needs its number: "1... d5 2. Nf3".
                san.push(move_no + "... " + made.san);
            } else {
                san.push(made.san);
            }
            fens.push(preview_rules.fen());
            if (preview_rules.turn() === ChessGame.WHITE) {
                move_no += 1;
            }
        }
        
        return {san: san, fens: fens};
    }
    
    var preview_el,
        preview_board,
        preview_hide_timer,
        preview_show_timer;
    
    function hide_preview()
    {
        clearTimeout(preview_show_timer);
        
        /// A short grace period. Moving from one pv move to the next passes
        /// through the gap between them, and hiding instantly makes the popup
        /// strobe.
        preview_hide_timer = setTimeout(function ()
        {
            if (preview_el) {
                preview_el.style.display = "none";
            }
        }, 200);
    }
    
    function paint_preview(fen, anchor)
    {
        var box = anchor.getBoundingClientRect(),
            size = 160;
        
        if (!preview_board) {
            preview_el = G.cde("div", {c: "enginePreview"});
            document.body.appendChild(preview_el);
            /// A second board must not take over the window's keys and mouse.
            preview_board = BOARD(G.cde("div"), {no_window_listeners: true});
            preview_board.size_board(size, size);
            preview_el.appendChild(preview_board.el);
        }
        
        preview_board.set_board(fen);
        
        preview_el.style.left = Math.max(4, Math.min(window.innerWidth - size - 4, box.left + (box.width / 2) - (size / 2))) + "px";
        preview_el.style.top = Math.max(4, box.top - size - 8) + "px";
        preview_el.style.display = "block";
    }
    
    function show_preview(fen, anchor)
    {
        clearTimeout(preview_hide_timer);
        
        /// Once it is up, sliding along the line updates it straight away; coming
        /// up from nothing waits a beat, so brushing past does not flash a board.
        if (preview_el && preview_el.style.display === "block") {
            paint_preview(fen, anchor);
        } else {
            preview_show_timer = setTimeout(function ()
            {
                paint_preview(fen, anchor);
            }, 150);
        }
    }
    
    function make_engine_lines(el)
    {
        var rows = [],
            i;
        
        /// The CSS keeps this wrapper out of its column's width calculation;
        /// without that the nowrap pv text decides how wide the column is, and
        /// the whole page jumps as the search fills the lines in.
        engine_lines_el = G.cde("div", {c: "engineLines"});
        el.insertBefore(engine_lines_el, el.firstChild);
        
        for (i = 0; i < 3; i += 1) {
            rows[i] = {
                score: G.cde("span", {c: "engineScore", t: "\u00a0"}),
                pv: G.cde("span", {c: "enginePV"}),
            };
            rows[i].el = G.cde("div", {c: "engineLine"}, [rows[i].score, rows[i].pv]);
            engine_lines_el.appendChild(rows[i].el);
        }
        
        function format_score(line)
        {
            var res;
            
            if (line.type === "cp") {
                res = (line.score / 100).toFixed(2);
                if (line.score > 0) {
                    res = "+" + res;
                }
            } else if (line.score === 0) {
                res = line.turn === "w" ? "0-1" : "1-0";
            } else {
                res = "#" + line.score;
            }
            
            return res;
        }
        
        G.events.attach("eval_lines", function oneval(e)
        {
            var shown;
            
            if (e.ply !== viewing_ply || !game_history[e.ply]) {
                return;
            }
            
            rows.forEach(function oneach(row, i)
            {
                var line = (e.lines || [])[i];
                
                /// The rows always take up their space; hiding them makes the
                /// whole page jump as the search gets going.
                row.pv.innerHTML = "";
                row.score.textContent = line ? format_score(line) : "\u00a0";
                
                if (!line) {
                    return;
                }
                
                shown = pv_to_san(game_history[e.ply].pos, line.pv);
                
                shown.san.forEach(function oneach(text, n)
                {
                    var move_el = G.cde("span", {c: "enginePVMove", t: text});
                    
                    move_el.addEventListener("mouseenter", function ()
                    {
                        show_preview(shown.fens[n], move_el);
                    });
                    move_el.addEventListener("mouseleave", hide_preview);
                    
                    row.pv.appendChild(move_el);
                    row.pv.appendChild(document.createTextNode(" "));
                });
            });
        });
    }
    
    function make_clocks()
    {
        var last_time,
            tick_timer,
            clock_els = {
                w: G.cde("div", {c: "clock clock_white clock_left"}),
                b: G.cde("div", {c: "clock clock_black clock_right"}),
            },
            clock_manager = {},
            timer_on;
        
        function tick(color)
        {
            var now = Date.now(),
                diff,
                player = board.players[color || board.turn],
                legal_moves;
            
            diff = now - last_time;
            last_time = now;
            
            if (player.has_time) {
                player.time -= diff;
                update_clock(player.color);
                /// Has someone's time run out?
                if (player.time < 0) {
                    legal_moves = board.get_legal_moves();
                    /// Also, make sure that the system has time to check to see if the game has already ended (either by checkmake or stalemate) by checking for legal moves.
                    if (legal_moves && legal_moves.uci && legal_moves.uci.length && board.get_mode() === "play") {
                        /// Stop player from moving.
                        stop_game();
                        /// Disable board play.
                        pause_game();
                        
                        /// A player who flags while the opponent has insufficient mating
                        /// material does not lose: it is a draw, not a win on time.
                        if (is_insufficient_material(player.color === "w" ? "b" : "w")) {
                            show_game_over("Draw", (player.color === "w" ? "White" : "Black") + " ran out of time, but neither side can mate");
                        } else {
                            show_game_over((player.color === "w" ? "Black" : "White") + " wins", (player.color === "w" ? "White" : "Black") + " ran out of time");
                        }
                    }
                }
            }
        }
        
        function start_timer()
        {
            var speed = 34;
            
            if (G.mobile) {
                speed = 234;
            }
            
            /// Don't start the timer if the game has not yet begun.
            if (board.messy && !timer_on) {
                last_time = Date.now();
                tick_timer = setInterval(tick, speed);
                timer_on = true;
            }
        }
        
        function stop_timer()
        {
            clearInterval(tick_timer);
            timer_on = false;
        }
        
        function format_time(time, allow_neg)
        {
            var sign = "",
                res,
                sec,
                min,
                hour,
                day;
            
            time = parseFloat(time);
            
            if (time < 0) {
                if (allow_neg) {
                    sign = "-";
                    time = Math.abs(time);
                } else {
                    time = 0;
                }
            }
            
            if (time < 10000) { /// Less than 10 sec
                res = (time / 1000).toFixed(3); /// Show decimal
            } else if (time < 60000) { /// Less than 1 minute
                /// Always floor since we don't want to round to 60.
                res = "0:" + Math.floor(time / 1000);
            } else if (time < 3600000) { /// Less than 1 hour
                /// Always floor since we don't want to round to 60.
                sec = Math.floor((time % 60000) / 1000);
                min = Math.floor(time / 60000);
                if (sec < 10) {
                    sec = "0" + sec;
                }
                res = min + ":" + sec;
            } else if (time < 86400000) { /// Less than 1 day
                /// Always floor since we don't want to round to 60.
                sec  = Math.floor((time % 60000) / 1000);
                hour = Math.floor(time / 60000);
                min  = Math.floor(hour % 60);
                hour = (hour - min) / 60;
                
                if (sec < 10) {
                    sec = "0" + sec;
                }
                if (min < 10) {
                    min = "0" + min;
                }
                
                res = hour + ":" + min + ":" + sec;
                
            } else { /// Days
                ///NOTE: NaN is always falsey, so it will come here. We check this here so that we don't need to waste time checking eariler.
                if (isNaN(time)) {
                    return "Error";
                }
                /// Always floor since we don't want to round to 60.
                sec  = Math.floor((time % 60000) / 1000);
                hour = Math.floor(time / 60000);
                min  = Math.floor(hour % 60);
                hour = (hour - min) / 60;
                day = Math.floor(hour / 24);
                hour = hour % 24;
                
                if (sec < 10) {
                    sec = "0" + sec;
                }
                if (min < 10) {
                    min = "0" + min;
                }
                if (hour < 10) {
                    hour = "0" + hour;
                }
                
                res = day + ":" + hour + ":" + min + ":" + sec;
            }
            
            return sign + res;
        }
        
        function update_clock(color)
        {
            clock_els[color].textContent = format_time(board.players[color].time);
        }
        
        function reset_clock(color)
        {
            var player = board.players[color];
            delete player.last_move_time;
            if (player.has_time) {
                player.time = player.start_time;
                player.move_start_time = player.start_time;
                clock_manager.update_clock(player.color)
            }
        }
        
        function set_start_time(player, time)
        {
            player.start_time = time;
            player.move_start_time = time;
        }
        
        function set_sd_time(color, time)
        {
            var time_val,
                using_el,
                player = board.players[color];
            
            if (typeof time === "undefined") {
                time = time_control || default_sd_time;
            }
            
            time_val = time_from_str(time);
            
            if (time_val && time_val !== player.start_time) {
                player.time = time_val;
                set_start_time(player, time_val);
                update_clock(color);
            }
        }
        
        function set_time(color, type, options)
        {
            options = options || {};
            
            clockType = type;
            if (type === "sd") {
                set_sd_time(color, options.time);
            } else if (type === "none") {
                
            }
        }
        
        clock_manager.reset_clocks = function ()
        {
            reset_clock("w");
            reset_clock("b");
        };
        
        G.events.attach("board_turn_switch", function onswitch(e)
        {
            var player;
            if (timer_on) {
                tick(e.last_turn);
                player = board.players[e.last_turn];
                player.last_move_time = player.move_start_time - player.time;
                player.move_start_time = player.time;
            }
        });
        
        clock_manager.els = clock_els;
        
        order_clocks();
        
        G.events.attach("gameUnpaused", start_timer);
        G.events.attach("firstMove", start_timer);
        G.events.attach("gamePaused", stop_timer);
        
        clock_manager.clock_els = clock_els;
        
        clock_manager.update_clock = update_clock;
        
        clock_manager.clear = function clear(color)
        {
            if (clock_els[color]) {
                clock_els[color].textContent = "--";
                delete board.players[color].move_start_time;
            }
        };
        
        clock_manager.start_timer = start_timer;
        clock_manager.stop_timer = stop_timer;
        
        clock_manager.set_time = set_time;
        
        return clock_manager;
    };
    
    function make_rating_slider()
    {
        var container = G.cde("div", {c: "ratingContainer"});
        var slider_el = G.cde("div", {c: "ratingSlider"});
        var canvas = G.cde("canvas", {c: "ratingCanvas"});
        var obj = {max: 1000, min: -1000, value: 0};
        var ctx = canvas.getContext("2d");
        
        function calculate_slope()
        {
            /// m = change in y-value (y2 - y1)
            ///     change in x-value (x2 - x1)
            obj.m = (100 - 0) / (obj.min - obj.max);
        }
        
        /// Find the largest font size at which text fits inside max_w x max_h.
        /// Uses canvas measureText (no DOM element). Starts each text at a size
        /// proportional to its character count (max_w / text.length), then scales
        /// by the ratio of the measured width to max_w once, so every tick mark
        /// gets the same size regardless of length.
        function fit_font_size(text, max_w, max_h)
        {
            var size = Math.floor(max_w / text.length);
            ctx.font = size + "px " + rating_font_style;
            var w = ctx.measureText(text).width;
            if (w > max_w) {
                size = Math.floor(size * max_w / w);
            }
            return size;
        }
        
        function draw_marks()
        {
            var height = canvas.height,
                width = canvas.width,
                qrt_width,
                pos,
                median,
                line_y,
                text;
            
            median = height / 2;
            /// Draw median.
            ctx.beginPath();
            ctx.lineWidth = height / 150;
            ctx.strokeStyle = "rgba(200,0,0,.9)";
            ctx.moveTo(0, median);
            ctx.lineTo(width, median);
            ctx.stroke();
            
            ctx.beginPath();
            ctx.lineWidth = height / 500;
            ctx.fillStyle = ctx.strokeStyle = "rgba(128,128,128,.6)";
            ctx.textAlign = "center";
            qrt_width = width / 4;
            
            var fontSize = fit_font_size("8", width / 2, height / 2);
            
            for (pos = ((obj.min + 1) - (obj.min + 1) % 100); pos < obj.max; pos += 100) {
                if (pos !== 0) {
                    text = String(pos / 100);
                    ctx.font = fontSize + "px " + rating_font_style;
                    line_y = median - ((pos / obj.max) * median);
                    ctx.moveTo(0, line_y);
                    ctx.lineTo(qrt_width, line_y);
                    ctx.moveTo(width - qrt_width, line_y);
                    ctx.lineTo(width, line_y);
                    ctx.fillText(text, width / 2 - 1, line_y + qrt_width / 2);
                }
            }
            
            ctx.stroke();
        }
        
        calculate_slope();
        
        obj.resize = function ()
        {
            container.style.width = (board.el.clientWidth / 16) + "px";
            container.style.height = board.el.clientHeight + "px";
            ///NOTE: clientWidth/clientHeight gets the width without the board.
            canvas.width = container.clientWidth;
            canvas.height = container.clientHeight;
            
            draw_marks();
        };
        
        obj.set_eval = function (value)
        {
            obj.value = Number(value);
            /// The slider is white's share, anchored to the bottom of the bar, so
            /// white grows up from the bottom and black takes what is left on top.
            /// obj.m is negative (it maps score to black's share), hence the minus.
            slider_el.style.height = (50 - (obj.m * Math.max(Math.min(obj.value, obj.max), obj.min))) + "%";
        };
        
        /// Set default.
        obj.set_eval(obj.value);
        
        container.appendChild(canvas);
        
        container.appendChild(slider_el);
        
        layout.center_cells[0].appendChild(container);
    
        G.events.attach("eval", function oneval(e)
        {
            if (debugging) {
                console.log(e)
            }
            
            /// Is this eval for the position being shown?
            if (e.ply === viewing_ply) {
                if (e.type === "cp") {
                    obj.set_eval(e.score);
                } else if (e.type === "mate") {
                    if (e.score === 0) {
                        obj.set_eval(e.turn === "w" ? -obj.max : obj.max);
                    } else {
                        obj.set_eval(e.score > 0 ? obj.max : -obj.max);
                    }
                }
            }
            
            moves_manager.update_eval(e);
        });
        
        return obj;
    };
    
    function clean_san(san)
    {
        /// \u2011 is a non-breaking hyphen (useful for O-O-O).
        return san.replace(/-/g, "\u2011");
    }
    
    function hide_loading(do_not_start)
    {
        if (typeof board.close_modular_window === "function") {
            board.close_modular_window();
        }
        showing_loading = false;
        
        if (!do_not_start) {
            board.play();
            G.events.trigger("gameUnpaused");
        }
    }
    
    function show_loading()
    {
        if (typeof board.close_modular_window === "function") {
            board.close_modular_window();
        }
        if (!showing_loading) {
            showing_loading = true;
            board.create_modular_window({
                content: G.cde("div", {t: "Loading...", c: "loading"}),
                cancelable: false,
                open: true,
                dont_change_mode: true,
            });
            
            pause_game();
        }
    }
    
    function create_table()
    {
        layout.table = G.cde("div", {c: "table"});
        
        /// Two columns: the board hugs its own width, the panel takes the rest.
        layout.board_cell = G.cde("div", {c: "td board_cell"});
        layout.panel_cell = G.cde("div", {c: "td panel_cell"});
        layout.row = G.cde("div", {c: "tr"}, [layout.board_cell, layout.panel_cell]);
        layout.table.appendChild(layout.row);
        
        layout.center_cells = [
            G.cde("div", {c: "td center_td"}),
            G.cde("div", {c: "td center_td"}),
        ];
        layout.center_cells[0].align = "right";
        layout.center_cells[1].align = "left";
        layout.center_row   = G.cde("div", {c: "tr center_tr"}, layout.center_cells);
        layout.center_table = G.cde("div", {c: "table center_table"}, [layout.center_row]);
        layout.board_cell.appendChild(layout.center_table);
        
        /// Clocks go under the move list, at the end nearest the bottom of the
        /// board (see order_clocks).
        layout.panel_inner = G.cde("div", {c: "panelInner"});
        layout.moves_slot = G.cde("div", {c: "movesSlot"});
        layout.clock_row = G.cde("div", {c: "clockRow"});
        layout.panel_inner.appendChild(layout.moves_slot);
        layout.panel_inner.appendChild(layout.clock_row);
        layout.panel_cell.appendChild(layout.panel_inner);
    }
    
    /// The url knobs, applied once the players exist.
    /// Who plays. Ordered so an already-loaded engine is handed over rather than
    /// a second one being started.
    function set_sides(w_type, b_type)
    {
        if (w_type === "ai" && b_type === "ai") {
            board.players.w.set_type("ai");
        } else if (w_type === "ai") {
            board.players.b.set_type("human");
            board.players.w.set_type("ai");
        } else if (b_type === "ai") {
            board.players.b.set_type("ai");
            board.players.w.set_type("human");
        } else {
            board.players.b.set_type("human");
            board.players.w.set_type("human");
        }
        
        apply_orientation();
    }
    
    /// The time control, who plays, and the strength carry over to the next
    /// load. URL parameters still win (they are applied after this).
    var settings_key = "kingdom.settings",
        applying_url = false,
        saved_settings = (function load_settings()
        {
            try {
                return JSON.parse(window.localStorage.getItem(settings_key)) || {};
            } catch (e) {
                /// Private mode, or no storage at all.
                return {};
            }
        }());
    
    function save_settings()
    {
        /// A url parameter is a one-off tweak; it should not overwrite what the
        /// person chose in the UI.
        if (applying_url) {
            return;
        }
        
        try {
            window.localStorage.setItem(settings_key, JSON.stringify({
                time: time_control,
                custom: custom_time,
                w: {type: board.players.w.type, level: board.players.w.level},
                b: {type: board.players.b.type, level: board.players.b.level},
            }));
        } catch (e) {}
    }
    
    function apply_saved_settings()
    {
        var w = saved_settings.w,
            b = saved_settings.b;
        
        if (w && b && w.type && b.type) {
            set_sides(w.type, b.type);
        }
        
        ["w", "b"].forEach(function oneach(color)
        {
            var level = saved_settings[color] && saved_settings[color].level;
            
            if (typeof level !== "number") {
                return;
            }
            
            if (board.players[color].engine) {
                board.players[color].set_level(level);
            } else {
                board.players[color].level = level;
            }
        });
        
        if (typeof saved_settings.custom === "string") {
            custom_time = saved_settings.custom;
        }
        
        if (typeof saved_settings.time === "string") {
            set_time_control(saved_settings.time, false);
        }
    }
    
    function apply_url_options()
    {
        var side = params.get("side"),
            level = params.get("level"),
            think = params.get("think"),
            time = params.get("time"),
            fen = params.get("fen");
        
        if (side === "b") {
            set_sides("ai", "human");
        } else if (side === "both") {
            set_sides("ai", "ai");
        } else if (side === "w") {
            set_sides("human", "ai");
        }
        
        if (level) {
            level = parseFloat(level);
            
            ["w", "b"].forEach(function oneach(color)
            {
                if (board.players[color].engine) {
                    board.players[color].set_level(level);
                } else {
                    board.players[color].level = level;
                }
            });
        }
        
        /// Force a search depth. Left alone, the engine picks its own from the
        /// clock. A depth cap and a clock fight each other (kingdom only uses the
        /// depth while there is time to spare), so think= also takes the clock off.
        if (think) {
            set_time_control("");
            
            ["w", "b"].forEach(function oneach(color)
            {
                if (board.players[color].engine) {
                    board.players[color].engine.depth = think;
                }
            });
        }
        
        if (time) {
            set_time_control(time, false);
        }
        
        /// How deep the evaler searches for the bar and the three lines.
        if (params.get("eval")) {
            eval_depth = parseInt(params.get("eval"), 10) || eval_depth;
        }
        
        if (fen) {
            try {
                /// Normalize it to a full six-field FEN before an engine sees it.
                setup_fen = ChessGame(fen).fen();
            } catch (e) {
                alert("Invalid FEN: " + fen);
                return;
            }
            board.set_board(setup_fen);
        }
    }
    
    function init()
    {
        if (typeof Worker === "undefined") {
            return alert("Sorry, Kingdom does not support this browser.");
        }
        
        debugging = !!params.get("log");
        
        create_table();
        
        document.body.appendChild(topbar_el);
        document.body.appendChild(layout.table);
        
        layout.board_cell.align = "center";
        layout.center_cells[1].appendChild(board_el);
        
        clock_manager = make_clocks();
        
        rating_slider = make_rating_slider();
        
        window.addEventListener("resize", onresize);
        
        show_loading();
        
        create_players();
        
        create_center();
        
        make_piece_tray();
        
        apply_saved_settings();
        
        /// Url knobs are a one-off: they must not overwrite the saved settings.
        applying_url = true;
        try {
            apply_url_options();
        } finally {
            applying_url = false;
        }
        
        apply_orientation();
        
        /// Before the move list, so the lines sit on top of it.
        make_engine_lines(layout.panel_inner);
        
        moves_manager = make_moves_el(layout.moves_slot, layout.moves_slot);
        
        order_clocks();
        
        onresize();
        
        board.onmove = on_human_move;
        
        /// load_engine() already queued uci/isready/warm-up, so this isready goes
        /// on the end of that queue and answers once the evaler is really ready.
        evaler = load_engine("evaler");
        evaler.send("setoption name MultiPV value 3");
        
        evaler.send("isready", function onready()
        {
            if (board.get_mode() === "wait") {
                start_new();
            }
        });
    }
    
    window.addEventListener("keydown", function catch_key(e)
    {
        var target = e.target || {};
        
        if (e.keyCode === 113) { /// F2
            start_new();
        } else if (!e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && target.tagName !== "INPUT") {
            /// Board.js only uses the arrows while a modifier is held.
            if (e.keyCode === 37) { /// Left
                e.preventDefault();
                go_to_ply(viewing_ply - 1);
            } else if (e.keyCode === 39) { /// Right
                e.preventDefault();
                go_to_ply(viewing_ply + 1);
            } else if (e.keyCode === 90) { /// Z
                flip_board();
            }
        }
    });
    
    G.events.attach("move", function onmove(e)
    {
        var ply = game_history.length,
            color;
        
        if (!pieces_moved) {
            G.events.trigger("firstMove");
            pieces_moved = true;
        }
        
        /// player.last_move_time
        ///NOTE: board.turn has already switched.
        color = board.turn === "b" ? "w" : "b";
        game_history[ply] = {
            move: e.uci,
            san: e.san,
            ponder: e.ponder,
            turn: board.turn,
            pos: cur_pos_cmd,
            color: color,
            clock: {w: board.players.w.time, b: board.players.b.time},
        };
        
        if (board.players[color].has_time) {
            game_history[ply].move_time = board.players[color].last_move_time;
        }
        prep_eval(cur_pos_cmd, ply);
        moves_manager.add_move({color: color, san: e.san, time: game_history[ply].move_time, ply: ply - 1, id: ply, onclick: move_onclick(ply), scoll_to_bottom: true});
        viewing_ply = ply;
        moves_manager.set_highlighted(ply);
    });
    
    G.events.attach("newGameBegins", function onmove(e)
    {
        moves_manager.reset_moves();
    });
    
    init();
}, {once: true});

var G = (function ()
{
    "use strict";
    
    var G = {}

    G.cde = function create_dom_el(type, properties, events, children)
    {
        var el = (!type || type === "documentFragment") ? document.createDocumentFragment() : document.createElement(type),
            prop_sub = {
                c: "className",
                t: "textContent",
            };
        
        /// Make properties and events optional.
        if (Array.isArray(properties) && !events && !children) {
            children = properties;
            properties = undefined;
            events = undefined;
        } else if (Array.isArray(events) && !children) {
            children = events;
            events = undefined;
        }
        
        if (properties && typeof properties === "object" && !Array.isArray(properties)) {
            Object.keys(properties).forEach(function (prop)
            {
                var prop_name = prop_sub[prop] || prop;
                try {
                    if (prop === "nofollow" || prop === "noreferrer" || prop === "colspan" || prop === "list" || prop === "for" || prop.indexOf(":") > -1) {
                        el.setAttribute(prop_name, properties[prop]);
                    } else {
                        el[prop_name] = properties[prop];
                    }
                } catch (e) {
                    console.log(prop);
                    console.log(e);
                }
            });
        }
        
        if (events && typeof events === "object" && !Array.isArray(events)) {
            Object.keys(events).forEach(function (prop)
            {
                /// A psuedo event
                if (prop === "all_on_changes") {
                    el.addEventListener("change", events[prop]);
                    el.addEventListener("keypress", events[prop]);
                    el.addEventListener("keyup", events[prop]);
                } else {
                    el.addEventListener(prop, events[prop]);
                }
            });
        }
        
        if (Array.isArray(children)) {
            children.forEach(function (child)
            {
                if (typeof child === "object") {
                    el.appendChild(child);
                } else {
                    el.appendChild(document.createTextNode(child));
                }
            });
        }
        
        return el;
    };
        
    ///NOTE: Even though this doesn't need to be client-side only, Node already has an event system.
    G.events = (function ()
    {
        var func_list = {};
        
        return {
            /**
                * Add one or more events to the event cue.
                *
                * @example G.event.attach("contentAddedAbove", function (e) {});
                * @example G.event.attach("contentAddedAbove", function (e) {}, true);
                * @example G.event.attach(["contentAddedAbove", "contentRemovedAbove"], function (e) {});
                * @example G.event.attach(["contentAddedAbove", "contentRemovedAbove"], function (e) {}, true);
                * @example G.event.attach(["contentAddedAbove", "contentRemovedAbove"], function (e) {}, [true, false]);
                * @param   name (string || array)             The name of the event or an array of names of events.
                * @param   func (function)                    The function to call when the event it triggered.
                * @param   once (boolean || array) (optional) Whether or not to detach this function after being executed once. If "name" is an array, then "once" can also be an array of booleans.
                * @return  NULL
                * @note    If func(e) calls e.stopPropagation(), it will stop further event propagation.
                * @todo    Determine the value of adding a run_once property that removes function after the first run.
                */
            attach: function attach(name, func, once)
            {
                var arr_len,
                    i;
                
                /// Should the function be attached to multiple events?
                if (name instanceof Array) {
                    arr_len = name.length;
                    for (i = 0; i < arr_len; i += 1) {
                        /// If "once" is an array, then use the elements of the array.
                        /// If "once" is not an array, then just send the "once" variable each time.
                        this.attach(name[i], func, once instanceof Array ? once[i] : once);
                    }
                } else {
                    if (typeof func === "function") {
                        /// Has a function been previously attached to this event? If not, create a function to handle them.
                        if (!func_list[name]) {
                            func_list[name] = [];
                        }
                        /// Since we may remove events while calling them, it's easiest to store the array in reverse.
                        func_list[name].unshift({
                            func: func,
                            once: once
                        });
                    }
                }
            },
            /**
                * Remove an event from the event cue.
                *
                * @example G.event.detach("contentAddedAbove", function (e) {});
                * @example G.event.detach(["contentAddedAbove", "contentRemovedAbove"], function (e) {}, [true, false]);
                * @example G.event.detach(["contentAddedAbove", "contentRemovedAbove"], function (e) {}, true);
                * @param   name (string || array)             The name of the event or an array of names of events.
                * @param   func (function)                    The function that was attached to the specified event.
                * @param   once (boolean || array) (optional) Whether or not to detach this function after being executed once. If "name" is an array, then "once" can also be an array of booleans.
                */
            detach: function detach(name, func, once)
            {
                var i;
                
                /// Are there multiple events to remove?
                if (name instanceof Array) {
                    for (i = name.length - 1; i >= 0; i -= 1) {
                        /// If "once" is an array, then use the elements of the array.
                        /// If "once" is not an array, then just send the "once" variable each time.
                        this.detach(name[i], func, once instanceof Array ? once[i] : once);
                    }
                } else if (func_list[name]) {
                    for (i = func_list[name].length - 1; i >= 0; i -= 1) {
                        ///NOTE: Both func and once must match.
                        if (func_list[name][i].func === func && func_list[name][i].once === once) {
                            func_list[name].slice(i, 1);
                            /// Since only one event should be removed at a time, we can end now.
                            return;
                        }
                    }
                }
            },
            /**
                * Trigger the functions attached to an event.
                *
                * @param  name (string) The name of the event to trigger.
                * @param  e    (object) The event object sent to the called functions.
                * @return NULL
                */
            trigger: function trigger(name, e)
            {
                var i,
                    stop_propagation;
                
                /// Does this event have any functions attached to it?
                if (func_list[name]) {
                    if (!e || typeof e !== "object" || Array.isArray(e)) {
                        /// If the event object was not specificed, it needs to be created in order to attach stopPropagation() to it.
                        e = {};
                    }
                    
                    /// If an attached function runs this function, it will stop calling other functions.
                    e.stopPropagation = function ()
                    {
                        stop_propagation = true;
                    };
                    
                    /// Execute the functions in reverse order so that we can remove them without throwing the order off.
                    for (i = func_list[name].length - 1; i >= 0; i -= 1) {
                        ///NOTE: It would be a good idea to use a try/catch to prevent errors in events from preventing the code that called the
                        ///      event from firing.  However, there would need to be some sort of error handling. Sending a message back to the
                        ///      server would be a good feature.
                        /// Check to make sure the function actually exists.
                        if (func_list[name][i]) {
                            func_list[name][i].func(e);
                        }
                        
                        /// Is this function only supposed to be executed once?
                        if (!func_list[name][i] || func_list[name][i].once) {
                            func_list[name].slice(i, 1);
                        }
                        
                        /// Was e.stopPropagation() called?
                        if (stop_propagation) {
                            break;
                        }
                    }
                }
            }
        };
    }());
    
    return G;
}());
