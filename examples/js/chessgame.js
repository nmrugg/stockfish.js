/* exported ChessGame */
/// Chess rules for the examples. Demo support code, not a library.
///
/// 0x88 board: Int8Array(128), sq = rank * 16 + file, a1 = 0, h8 = 119.
/// The 8-square gutter makes the off-board test a single (sq & 0x88).
/// Moves are packed into Int32 the way engines do it.
///
/// The perft/legality path is allocation-free: moves go into a per-ply slice of
/// one big Int32Array, undo state lives in parallel Int32Arrays, and king
/// squares are tracked incrementally so the legality test never scans the board.
var ChessGame = (function ()
{
    "use strict";
    
    var EMPTY = 0,
        PAWN = 1,
        KNIGHT = 2,
        BISHOP = 3,
        ROOK = 4,
        QUEEN = 5,
        KING = 6,
        WHITE = 8,
        BLACK = 16,
        
        WK = 1, WQ = 2, BK = 4, BQ = 8,
        
        F_CASTLE = 1,
        F_EP = 2,
        F_DOUBLE = 4,
        
        KNIGHT_OFFSETS = [33, 31, 18, 14, -14, -18, -31, -33],
        DIAG_OFFSETS = [17, 15, -15, -17],
        ORTH_OFFSETS = [16, -16, 1, -1],
        ALL_OFFSETS = DIAG_OFFSETS.concat(ORTH_OFFSETS),
        
        PIECE_CHARS = ["", "P", "N", "B", "R", "Q", "K"],
        CHAR_PIECE = {p: PAWN, n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING},
        
        START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        
        /// Per-instance scratch (two boards can be live at once, so nothing here is
        /// shared between games). Sized once at construction; the hot path never allocates.
        MAX_PLY = 512,
        MOVES_PER_PLY = 384;
    
    function type_of(p) { return p & 7; }
    function color_of(p) { return p & 24; }
    function cidx(c) { return c >> 4; }              /// WHITE -> 0, BLACK -> 1
    function rank_of(sq) { return sq >> 4; }
    function file_of(sq) { return sq & 15; }
    function sq_name(sq) { return "abcdefgh"[sq & 15] + (1 + (sq >> 4)); }
    function name_sq(str) { return "abcdefgh".indexOf(str[0]) + 16 * (parseInt(str[1], 10) - 1); }
    
    /// The 64 real squares, so the piece loop never touches the gutter.
/// Plain arrays: measured identical to Int8Array here, and they keep the
/// board a plain grid of small ints without pretending we need a byte buffer.
    var ON_BOARD = (function ()
    {
        var a = [],
            i;
        for (i = 0; i < 128; i += 1) {
            if ((i & 0x88) === 0) {
                a.push(i);
            }
        }
        return a;
    }());
    
    function pack(from, to, piece, captured, promo, flags)
    {
        return from | (to << 7) | (piece << 14) | (captured << 19) | (promo << 24) | (flags << 27);
    }
    var m_from = function (m) { return m & 0x7F; },
        m_to = function (m) { return (m >>> 7) & 0x7F; },
        m_piece = function (m) { return (m >>> 14) & 31; },
        m_capt = function (m) { return (m >>> 19) & 31; },
        m_promo = function (m) { return (m >>> 24) & 7; },
        m_flags = function (m) { return (m >>> 27) & 7; };
    
    // ---------------------------------------------------------------
    
    function ChessGame(fen)
    {
        var board = new Array(128).fill(0),
            k_sq = [-1, -1],                  /// king square per color index
            move_buf = new Array(MAX_PLY * MOVES_PER_PLY).fill(0),
            u_m = new Array(MAX_PLY).fill(0),
            u_ep = new Array(MAX_PLY).fill(0),
            u_castle = new Array(MAX_PLY).fill(0),
            u_half = new Array(MAX_PLY).fill(0),
            u_full = new Array(MAX_PLY).fill(0),
            u_wk = new Array(MAX_PLY).fill(0),
            u_wb = new Array(MAX_PLY).fill(0),
            u_keyed = new Array(MAX_PLY).fill(0),
            side = WHITE,
            castling = 0,
            ep = -1,
            half_moves = 0,
            full_moves = 1,
            ply = 0,
            keys = [],
            legal_cache = null;
        
        function opposite(c) { return c === WHITE ? BLACK : WHITE; }
        
        function key()
        {
            /// Exact position identity for repetition tracking. No hashing, no collisions.
            var s = "",
                i;
            for (i = 0; i < 128; i += 1) {
                if ((i & 0x88) === 0) {
                    s += String.fromCharCode(65 + board[i]);
                }
            }
            return s + "|" + side + "|" + castling + "|" + ep;
        }
        
        function set_fen(fen_str)
        {
            var parts = String(fen_str).trim().split(/\s+/),
                rank = 7,
                file = 0,
                i,
                ch,
                val;
            
            board.fill(0);
            k_sq[0] = k_sq[1] = -1;
            
            if (!parts[0]) {
                return "Empty FEN";
            }
            
            for (i = 0; i < parts[0].length; i += 1) {
                ch = parts[0][i];
                if (ch === "/") {
                    rank -= 1;
                    file = 0;
                } else if (ch >= "1" && ch <= "8") {
                    file += Number(ch);
                } else {
                    val = CHAR_PIECE[ch.toLowerCase()];
                    if (!val) {
                        return "Invalid FEN piece: " + ch;
                    }
                    if (rank < 0 || file > 7) {
                        return "Invalid FEN board";
                    }
                    val |= (ch === ch.toLowerCase() ? BLACK : WHITE);
                    board[rank * 16 + file] = val;
                    if (type_of(val) === KING) {
                        k_sq[cidx(val)] = rank * 16 + file;
                    }
                    file += 1;
                }
            }
            
            side = (parts[1] === "b") ? BLACK : WHITE;
            
            castling = 0;
            if (parts[2] && parts[2] !== "-") {
                if (parts[2].indexOf("K") > -1) { castling |= WK; }
                if (parts[2].indexOf("Q") > -1) { castling |= WQ; }
                if (parts[2].indexOf("k") > -1) { castling |= BK; }
                if (parts[2].indexOf("q") > -1) { castling |= BQ; }
            }
            
            ep = (parts[3] && parts[3] !== "-") ? name_sq(parts[3]) : -1;
            half_moves = Number(parts[4] || 0) || 0;
            full_moves = Number(parts[5] || 1) || 1;
            ply = 0;
            
            /// Reject nonsense before the engine does: an invalid FEN makes the
            /// wasm build terminate the worker, so a bad paste would otherwise
            /// silently kill the page's engine.
            var kings = [0, 0],
                pawns = [0, 0],
                total = 0,
                sq,
                piece,
                which;
            
            for (sq = 0; sq < 128; sq += 1) {
                if ((sq & 0x88) !== 0) {
                    continue;
                }
                
                piece = board[sq];
                
                if (!piece) {
                    continue;
                }
                
                total += 1;
                which = cidx(piece);
                
                if ((piece & 7) === KING) {
                    kings[which] += 1;
                } else if ((piece & 7) === PAWN) {
                    pawns[which] += 1;
                    
                    if (rank_of(sq) === 0 || rank_of(sq) === 7) {
                        return "Pawn on the first or eighth rank";
                    }
                }
            }
            
            if (kings[0] !== 1 || kings[1] !== 1) {
                return "Each side needs exactly one king";
            }
            
            if (pawns[0] > 8 || pawns[1] > 8) {
                return "A side cannot have more than 8 pawns";
            }
            
            if (total > 32) {
                return "Too many pieces";
            }
            
            if (ep !== -1 && (ep & 0x88) !== 0) {
                return "Invalid en passant square";
            }
            
            keys = [key()];
            legal_cache = null;
            return null;
        }
        
        function to_fen()
        {
            var out = [],
                r,
                f,
                empty,
                p,
                castle_str = "";
            
            for (r = 7; r >= 0; r -= 1) {
                empty = 0;
                for (f = 0; f < 8; f += 1) {
                    p = board[r * 16 + f];
                    if (!p) {
                        empty += 1;
                    } else {
                        if (empty) {
                            out.push(empty);
                            empty = 0;
                        }
                        out.push((p & BLACK) ? PIECE_CHARS[p & 7].toLowerCase() : PIECE_CHARS[p & 7]);
                    }
                }
                if (empty) {
                    out.push(empty);
                }
                if (r) {
                    out.push("/");
                }
            }
            
            if (castling & WK) { castle_str += "K"; }
            if (castling & WQ) { castle_str += "Q"; }
            if (castling & BK) { castle_str += "k"; }
            if (castling & BQ) { castle_str += "q"; }
            
            return out.join("") + " " + (side === WHITE ? "w" : "b") + " " + (castle_str || "-") +
                " " + (ep === -1 ? "-" : sq_name(ep)) + " " + half_moves + " " + full_moves;
        }
        
        function attacked(sq, by)
        {
            var B = board,
                i,
                off,
                from,
                t;
            
            if ((sq & 0x88) !== 0) {
                return false;
            }
            
            /// Pawns: a white pawn attacks "upwards", so look downwards for it.
            var p1 = (by === WHITE) ? -15 : 15,
                p2 = (by === WHITE) ? -17 : 17;
            from = sq + p1;
            if ((from & 0x88) === 0 && B[from] === (PAWN | by)) {
                return true;
            }
            from = sq + p2;
            if ((from & 0x88) === 0 && B[from] === (PAWN | by)) {
                return true;
            }
            
            for (i = 0; i < 8; i += 1) {
                from = sq + KNIGHT_OFFSETS[i];
                if ((from & 0x88) === 0 && B[from] === (KNIGHT | by)) {
                    return true;
                }
            }
            
            for (i = 0; i < 8; i += 1) {
                from = sq + ALL_OFFSETS[i];
                if ((from & 0x88) === 0 && B[from] === (KING | by)) {
                    return true;
                }
            }
            
            for (i = 0; i < 4; i += 1) {
                off = DIAG_OFFSETS[i];
                from = sq + off;
                while ((from & 0x88) === 0) {
                    t = B[from];
                    if (t) {
                        if ((t & 24) === by && ((t & 7) === BISHOP || (t & 7) === QUEEN)) {
                            return true;
                        }
                        break;
                    }
                    from += off;
                }
            }
            
            for (i = 0; i < 4; i += 1) {
                off = ORTH_OFFSETS[i];
                from = sq + off;
                while ((from & 0x88) === 0) {
                    t = B[from];
                    if (t) {
                        if ((t & 24) === by && ((t & 7) === ROOK || (t & 7) === QUEEN)) {
                            return true;
                        }
                        break;
                    }
                    from += off;
                }
            }
            
            return false;
        }
        
        function in_check(color)
        {
            color = color === undefined ? side : color;
            var ks = k_sq[cidx(color)];
            return ks !== -1 && attacked(ks, opposite(color));
        }
        
        /// Writes pseudo-legal moves into move_buf at `base`; returns the count.
        function gen_pseudo(base)
        {
            var count = 0,
                from,
                to,
                piece,
                ptype,
                color = side,
                enemy = opposite(color),
                i,
                j,
                off,
                t,
                fwd,
                c1,
                c2,
                promo_rank,
                start_rank,
                rays,
                k;
            
            for (k = 0; k < 64; k += 1) {
                from = ON_BOARD[k];
                piece = board[from];
                if (!piece || (piece & 24) !== color) {
                    continue;
                }
                ptype = piece & 7;
                
                if (ptype === PAWN) {
                    if (color === WHITE) {
                        fwd = 16;
                        c1 = 15;
                        c2 = 17;
                        promo_rank = 0x70;
                        start_rank = 0x10;
                    } else {
                        fwd = -16;
                        c1 = -15;
                        c2 = -17;
                        promo_rank = 0x00;
                        start_rank = 0x60;
                    }
                    
                    to = from + fwd;
                    if (!board[to]) {
                        if ((to & 0xF0) === promo_rank) {
                            for (i = QUEEN; i >= KNIGHT; i -= 1) {
                                move_buf[base + count++] = pack(from, to, piece, 0, i, 0);
                            }
                        } else {
                            move_buf[base + count++] = pack(from, to, piece, 0, 0, 0);
                            to = from + 2 * fwd;
                            if ((from & 0xF0) === start_rank && !board[to]) {
                                move_buf[base + count++] = pack(from, to, piece, 0, 0, F_DOUBLE);
                            }
                        }
                    }
                    
                    for (i = 0; i < 2; i += 1) {
                        off = i ? c2 : c1;
                        to = from + off;
                        if ((to & 0x88) !== 0) {
                            continue;
                        }
                        t = board[to];
                        if (t) {
                            if ((t & 24) === enemy) {
                                if ((to & 0xF0) === promo_rank) {
                                    for (j = QUEEN; j >= KNIGHT; j -= 1) {
                                        move_buf[base + count++] = pack(from, to, piece, t, j, 0);
                                    }
                                } else {
                                    move_buf[base + count++] = pack(from, to, piece, t, 0, 0);
                                }
                            }
                        } else if (to === ep) {
                            move_buf[base + count++] = pack(from, to, piece, PAWN | enemy, 0, F_EP);
                        }
                    }
                } else if (ptype === KNIGHT || ptype === KING) {
                    for (i = 0; i < 8; i += 1) {
                        to = from + (ptype === KNIGHT ? KNIGHT_OFFSETS[i] : ALL_OFFSETS[i]);
                        if ((to & 0x88) !== 0) {
                            continue;
                        }
                        t = board[to];
                        if (!t || (t & 24) === enemy) {
                            move_buf[base + count++] = pack(from, to, piece, t, 0, 0);
                        }
                    }
                } else {
                    rays = ptype === BISHOP ? DIAG_OFFSETS : (ptype === ROOK ? ORTH_OFFSETS : ALL_OFFSETS);
                    for (i = 0; i < rays.length; i += 1) {
                        off = rays[i];
                        to = from + off;
                        while ((to & 0x88) === 0) {
                            t = board[to];
                            if (!t) {
                                move_buf[base + count++] = pack(from, to, piece, 0, 0, 0);
                            } else {
                                if ((t & 24) === enemy) {
                                    move_buf[base + count++] = pack(from, to, piece, t, 0, 0);
                                }
                                break;
                            }
                            to += off;
                        }
                    }
                }
            }
            
            if (color === WHITE && k_sq[0] === 4 && board[4] === (KING | WHITE)) {
                if ((castling & WK) && !board[5] && !board[6] && board[7] === (ROOK | WHITE) &&
                        !attacked(4, BLACK) && !attacked(5, BLACK) && !attacked(6, BLACK)) {
                    move_buf[base + count++] = pack(4, 6, KING | WHITE, 0, 0, F_CASTLE);
                }
                if ((castling & WQ) && !board[1] && !board[2] && !board[3] && board[0] === (ROOK | WHITE) &&
                        !attacked(4, BLACK) && !attacked(3, BLACK) && !attacked(2, BLACK)) {
                    move_buf[base + count++] = pack(4, 2, KING | WHITE, 0, 0, F_CASTLE);
                }
            } else if (color === BLACK && k_sq[1] === 116 && board[116] === (KING | BLACK)) {
                if ((castling & BK) && !board[117] && !board[118] && board[119] === (ROOK | BLACK) &&
                        !attacked(116, WHITE) && !attacked(117, WHITE) && !attacked(118, WHITE)) {
                    move_buf[base + count++] = pack(116, 118, KING | BLACK, 0, 0, F_CASTLE);
                }
                if ((castling & BQ) && !board[113] && !board[114] && !board[115] && board[112] === (ROOK | BLACK) &&
                        !attacked(116, WHITE) && !attacked(115, WHITE) && !attacked(114, WHITE)) {
                    move_buf[base + count++] = pack(116, 114, KING | BLACK, 0, 0, F_CASTLE);
                }
            }
            
            if (count > MOVES_PER_PLY) {
                /// Tripwire: we would have written past this ply's slice.
                throw new Error("too many pseudo-legal moves: " + count);
            }
            
            return count;
        }
        
        function make_move(m, track)
        {
            var from = m_from(m),
                to = m_to(m),
                piece = m_piece(m),
                captured = m_capt(m),
                promo = m_promo(m),
                flags = m_flags(m),
                ki = cidx(side);
            
            u_m[ply] = m;
            u_ep[ply] = ep;
            u_castle[ply] = castling;
            u_half[ply] = half_moves;
            u_full[ply] = full_moves;
            u_wk[ply] = k_sq[0];
            u_wb[ply] = k_sq[1];
            u_keyed[ply] = track ? 1 : 0;
            ply += 1;
            
            board[from] = EMPTY;
            board[to] = promo ? (promo | side) : piece;
            
            if (type_of(piece) === KING) {
                k_sq[ki] = to;
            }
            
            if (flags & F_EP) {
                /// The captured pawn sits on the rank behind the ep target.
                board[to + (side === WHITE ? -16 : 16)] = EMPTY;
            } else if (flags & F_CASTLE) {
                if (to > from) {
                    board[to - 1] = board[from + 3];
                    board[from + 3] = EMPTY;
                } else {
                    board[to + 1] = board[from - 4];
                    board[from - 4] = EMPTY;
                }
            }
            
            if (castling) {
                if (type_of(piece) === KING) {
                    castling &= side === WHITE ? ~(WK | WQ) : ~(BK | BQ);
                }
                /// Per-rook, not per-side: moving the h1 rook must not cost queenside rights.
                if (from === 0 || to === 0) { castling &= ~WQ; }
                if (from === 7 || to === 7) { castling &= ~WK; }
                if (from === 112 || to === 112) { castling &= ~BQ; }
                if (from === 119 || to === 119) { castling &= ~BK; }
            }
            
            if (flags & F_DOUBLE) {
                var eps = from + (side === WHITE ? 16 : -16),
                    enemy_pawn = PAWN | opposite(side);
                /// Match Stockfish: only advertise ep when an enemy pawn beside the
                /// pawn's DESTINATION can take; otherwise the engine calls our
                /// FEN an illegal position and refuses to search it.
                ep = (board[to - 1] === enemy_pawn || board[to + 1] === enemy_pawn) ? eps : -1;
            } else {
                ep = -1;
            }
            
            if (piece === PAWN || captured) {
                half_moves = 0;
            } else {
                half_moves += 1;
            }
            
            if (side === BLACK) {
                full_moves += 1;
            }
            side = opposite(side);
            legal_cache = null;
            
            if (track) {
                keys.push(key());
            }
        }
        
        function unmake_move()
        {
            ply -= 1;
            
            var m = u_m[ply],
                from = m_from(m),
                to = m_to(m),
                piece = m_piece(m),
                captured = m_capt(m),
                flags = m_flags(m);
            
            side = opposite(side);
            
            board[to] = captured;
            board[from] = piece;
            
            if (flags & F_EP) {
                board[to] = EMPTY;
                board[to + (side === WHITE ? -16 : 16)] = captured;
            } else if (flags & F_CASTLE) {
                board[to] = EMPTY;
                if (to > from) {
                    board[from + 3] = board[to - 1];
                    board[to - 1] = EMPTY;
                } else {
                    board[from - 4] = board[to + 1];
                    board[to + 1] = EMPTY;
                }
            }
            
            ep = u_ep[ply];
            castling = u_castle[ply];
            half_moves = u_half[ply];
            full_moves = u_full[ply];
            k_sq[0] = u_wk[ply];
            k_sq[1] = u_wb[ply];
            legal_cache = null;
            
            if (u_keyed[ply]) {
                keys.pop();
            }
        }
        
        /// One definition of legality. Call with the move ALREADY applied.
        function king_safe(color)
        {
            var ks = k_sq[cidx(color)];
            return ks !== -1 && !attacked(ks, opposite(color));
        }
        
        /// Squares holding a piece pinned to our king, stored per PLY so a recursive
        /// subtree cannot clobber the parent node's data. Recomputed once per node, so
        /// the per-move legality test can usually be skipped entirely.
        var pin_buf = new Array(MAX_PLY * 9).fill(0),
            pin_n = new Array(MAX_PLY).fill(0);
        
        function compute_pins(color)
        {
            var pb = ply * 9,
                ks = k_sq[cidx(color)],
                opp = opposite(color),
                i,
                step,
                from,
                first,
                second,
                p,
                diag;
            
            pin_n[ply] = 0;
            
            if (ks === -1) {
                return;
            }
            
            for (i = 0; i < 8; i += 1) {
                step = ALL_OFFSETS[i];
                diag = (step === 17 || step === 15 || step === -15 || step === -17);
                /// First piece on the ray (the pin, if any, is the SECOND one).
                from = ks + step;
                while ((from & 0x88) === 0 && !board[from]) {
                    from += step;
                }
                if ((from & 0x88) !== 0) {
                    continue;
                }
                first = board[from];
                if ((first & 24) !== color) {
                    continue;
                }
                second = from + step;
                while ((second & 0x88) === 0 && !board[second]) {
                    second += step;
                }
                if ((second & 0x88) !== 0) {
                    continue;
                }
                p = board[second];
                if (!p || (p & 24) !== opp) {
                    continue;
                }
                if (diag ? ((p & 7) === BISHOP || (p & 7) === QUEEN) : ((p & 7) === ROOK || (p & 7) === QUEEN)) {
                    pin_buf[pb + pin_n[ply]++] = from;
                }
            }
        }
        
        function is_pinned(sq)
        {
            var pb = ply * 9,
                n = pin_n[ply],
                i;
            for (i = 0; i < n; i += 1) {
                if (pin_buf[pb + i] === sq) {
                    return true;
                }
            }
            return false;
        }
        
        /// A move cannot expose our king unless it moves the king, captures en
        /// passant (which removes a pawn that was shielding a line), or moves a
        /// pinned piece. Everything else is legal without any attack scan.
        function auto_legal(m, in_chk)
        {
            if (in_chk) {
                return false;
            }
            var piece = m_piece(m);
            if ((piece & 7) === KING || (m_flags(m) & F_EP)) {
                return false;
            }
            return !is_pinned(m_from(m));
        }
        
        function legal_moves()
        {
            if (legal_cache) {
                return legal_cache;
            }
            
            var base = ply * MOVES_PER_PLY,
                count = gen_pseudo(base),
                out = [],
                mover = side,
                in_chk = in_check(side),
                fast,
                i,
                m;
            
            if (!in_chk) {
                compute_pins(mover);
            }
            
            for (i = 0; i < count; i += 1) {
                m = move_buf[base + i];
                fast = auto_legal(m, in_chk);
                make_move(m, false);
                if (fast || king_safe(mover)) {
                    out.push(m);
                }
                unmake_move();
            }
            
            legal_cache = out;
            return out;
        }
        
        function perft(depth)
        {
            if (!depth) {
                return 1;
            }
            var base = ply * MOVES_PER_PLY,
                count = gen_pseudo(base),
                total = 0,
                mover = side,
                in_chk = in_check(side),
                fast,
                m,
                i;
            if (!in_chk) {
                compute_pins(mover);
            }
            for (i = 0; i < count; i += 1) {
                m = move_buf[base + i];
                fast = auto_legal(m, in_chk);
                make_move(m, false);
                if (fast || king_safe(mover)) {
                    total += perft(depth - 1);
                }
                unmake_move();
            }
            return total;
        }
        
        // -----------------------------------------------------------
        // SAN
        // -----------------------------------------------------------
        
        function to_san(m)
        {
            var piece = m_piece(m),
                ptype = type_of(piece),
                from = m_from(m),
                to = m_to(m),
                flags = m_flags(m),
                promo = m_promo(m),
                out = "",
                others,
                conflicts = [],
                i,
                other,
                file_amb,
                rank_amb;
            
            if (flags & F_CASTLE) {
                out = (to > from) ? "O-O" : "O-O-O";
            } else if (ptype === PAWN) {
                if (m_capt(m)) {
                    out = "abcdefgh"[file_of(from)] + "x" + sq_name(to);
                } else {
                    out = sq_name(to);
                }
                if (promo) {
                    out += "=" + PIECE_CHARS[promo];
                }
            } else {
                others = legal_moves();
                for (i = 0; i < others.length; i += 1) {
                    other = others[i];
                    if (other !== m && m_to(other) === to && type_of(m_piece(other)) === ptype &&
                            color_of(m_piece(other)) === color_of(piece)) {
                        conflicts.push(other);
                    }
                }
                
                out = PIECE_CHARS[ptype];
                
                if (conflicts.length) {
                    file_amb = rank_amb = false;
                    for (i = 0; i < conflicts.length; i += 1) {
                        if (file_of(m_from(conflicts[i])) === file_of(from)) { file_amb = true; }
                        if (rank_of(m_from(conflicts[i])) === rank_of(from)) { rank_amb = true; }
                    }
                    if (!file_amb) {
                        out += "abcdefgh"[file_of(from)];
                    } else if (!rank_amb) {
                        out += String(1 + rank_of(from));
                    } else {
                        out += sq_name(from);
                    }
                }
                
                if (m_capt(m)) {
                    out += "x";
                }
                out += sq_name(to);
            }
            
            make_move(m, false);
            var opp = side,
                opp_king = k_sq[cidx(opp)],
                check = opp_king !== -1 && attacked(opp_king, opposite(opp)),
                has_moves = legal_moves().length > 0;
            unmake_move();
            
            if (check) {
                out += has_moves ? "+" : "#";
            }
            
            return out;
        }
        
        function from_san(san)
        {
            var moves = legal_moves(),
                clean = String(san).replace(/[+#!?]/g, "").replace(/\s/g, "").
                    replace(/^0-0-0$/, "O-O-O").replace(/^0-0$/, "O-O").
                    replace(/:/g, "-").replace(/([a-h][1-8])e\.?p\.?$/i, "$1"),
                rest,
                promo = 0,
                piece_char,
                ptype,
                dest,
                disamb,
                i,
                m,
                cand = [];
            
            if (!clean) {
                return -1;
            }
            
            if (clean === "O-O" || clean === "O-O-O") {
                for (i = 0; i < moves.length; i += 1) {
                    if (m_flags(moves[i]) & F_CASTLE) {
                        if ((clean === "O-O") === (m_to(moves[i]) > m_from(moves[i]))) {
                            cand.push(moves[i]);
                        }
                    }
                }
                return cand.length === 1 ? cand[0] : -1;
            }
            
            rest = clean;
            if (rest.length >= 2 && rest[rest.length - 2] === "=") {
                promo = CHAR_PIECE[rest[rest.length - 1].toLowerCase()];
                rest = rest.slice(0, -2);
            }
            
            piece_char = "NBRQK".indexOf(rest[0]);
            if (piece_char > -1) {
                ptype = piece_char + 2;
                rest = rest.slice(1);
            } else {
                ptype = PAWN;
            }
            
            rest = rest.replace(/x/g, "");
            if (rest.length < 2) {
                return -1;
            }
            dest = name_sq(rest.slice(-2));
            disamb = rest.slice(0, -2);
            
            for (i = 0; i < moves.length; i += 1) {
                m = moves[i];
                if (m_to(m) !== dest || type_of(m_piece(m)) !== ptype) {
                    continue;
                }
                if ((promo || 0) !== m_promo(m)) {
                    continue;
                }
                if (disamb) {
                    if (/^[a-h]$/.test(disamb)) {
                        if (file_of(m_from(m)) !== "abcdefgh".indexOf(disamb)) { continue; }
                    } else if (/^[1-8]$/.test(disamb)) {
                        if (rank_of(m_from(m)) !== Number(disamb) - 1) { continue; }
                    } else if (/^[a-h][1-8]$/.test(disamb)) {
                        if (m_from(m) !== name_sq(disamb)) { continue; }
                    } else {
                        continue;
                    }
                }
                cand.push(m);
            }
            
            return cand.length === 1 ? cand[0] : -1;
        }
        
        function to_uci(m)
        {
            return sq_name(m_from(m)) + sq_name(m_to(m)) +
                (m_promo(m) ? PIECE_CHARS[m_promo(m)].toLowerCase() : "");
        }
        
        function from_uci(str)
        {
            var moves = legal_moves(),
                want = String(str).trim().toLowerCase(),
                i;
            for (i = 0; i < moves.length; i += 1) {
                if (to_uci(moves[i]) === want) {
                    return moves[i];
                }
            }
            return -1;
        }
        
        // -----------------------------------------------------------
        // Status
        // -----------------------------------------------------------
        
        function insufficient_material()
        {
            var minors = 0,
                bishops = 0,
                bishop_color = -1,
                i,
                p,
                t;
            for (i = 0; i < 128; i += 1) {
                if ((i & 0x88) !== 0) {
                    continue;
                }
                p = board[i];
                t = p & 7;
                if (!p || t === KING) {
                    continue;
                }
                if (t === PAWN || t === ROOK || t === QUEEN) {
                    return false;
                }
                minors += 1;
                if (t === BISHOP) {
                    bishops += 1;
                    if (bishop_color === -1) {
                        bishop_color = (rank_of(i) + file_of(i)) % 2;
                    } else if (bishop_color !== (rank_of(i) + file_of(i)) % 2) {
                        return false;
                    }
                }
            }
            return minors === 0 || (bishops === minors);
        }
        
        /// Same test, restricted to one colour: used for the flag-fall rule.
        function insufficient_material_for(color)
        {
            var minors = 0,
                bishops = 0,
                bishop_color = -1,
                i,
                p,
                t;
            
            for (i = 0; i < 128; i += 1) {
                if ((i & 0x88) !== 0) {
                    continue;
                }
                p = board[i];
                if (!p || (p & 24) !== color) {
                    continue;
                }
                t = p & 7;
                if (t === KING) {
                    continue;
                }
                if (t === PAWN || t === ROOK || t === QUEEN) {
                    return false;
                }
                minors += 1;
                if (t === BISHOP) {
                    bishops += 1;
                    if (bishop_color === -1) {
                        bishop_color = (rank_of(i) + file_of(i)) % 2;
                    } else if (bishop_color !== (rank_of(i) + file_of(i)) % 2) {
                        return false;
                    }
                }
            }
            
            if (minors === 0) {
                return true;                                    /// king only
            }
            if (minors === 1 && bishops === 0) {
                return true;                                    /// king + one knight
            }
            return bishops === minors;                          /// only same-colour bishops
        }
        
        function repetition_count()
        {
            var k = key(),
                n = 0,
                i;
            for (i = 0; i < keys.length; i += 1) {
                if (keys[i] === k) {
                    n += 1;
                }
            }
            return n;
        }
        
        /// null while the game continues; otherwise {result, reason}
        function game_over()
        {
            var moves = legal_moves(),
                check = in_check(side);
            
            if (!moves.length) {
                if (check) {
                    return {result: side === WHITE ? "0-1" : "1-0", reason: "checkmate"};
                }
                /// A bare dead position (K+B vs K, no legal moves) is a draw by
                /// insufficient material; "stalemate" is only the right word when
                /// the position could otherwise still matter.
                if (insufficient_material()) {
                    return {result: "1/2-1/2", reason: "insufficient material"};
                }
                return {result: "1/2-1/2", reason: "stalemate"};
            }
            if (insufficient_material()) {
                return {result: "1/2-1/2", reason: "insufficient material"};
            }
            if (half_moves >= 100) {
                return {result: "1/2-1/2", reason: "fifty-move rule"};
            }
            if (repetition_count() >= 3) {
                return {result: "1/2-1/2", reason: "threefold repetition"};
            }
            return null;
        }
        
        // -----------------------------------------------------------
        // Public game API
        // -----------------------------------------------------------
        
        function make_uci(str)
        {
            var m = from_uci(str);
            if (m === -1) {
                return null;
            }
            var san = to_san(m);
            make_move(m, true);
            return {uci: to_uci(m), san: san, move: m};
        }
        
        function make_san(str)
        {
            var m = from_san(str);
            if (m === -1) {
                return null;
            }
            var san = to_san(m);
            make_move(m, true);
            return {uci: to_uci(m), san: san, move: m};
        }
        
        function undo()
        {
            if (!ply) {
                return false;
            }
            unmake_move();
            return true;
        }
        
        /// Does the piece on `from` attack `to`? Used to work out WHICH pieces
        /// are giving check, so the UI can draw the same arrows it used to get
        /// from the engine's old "Checkers:" line.
        function piece_attacks(from, to)
        {
            var p = board[from],
                rank_diff,
                file_diff,
                step,
                sq,
                diag,
                orth;
            
            if (!p || (from & 0x88) !== 0 || (to & 0x88) !== 0) {
                return false;
            }
            
            rank_diff = rank_of(to) - rank_of(from);
            file_diff = file_of(to) - file_of(from);
            
            switch (p & 7) {
            case PAWN:
                return rank_diff === ((p & BLACK) ? -1 : 1) && Math.abs(file_diff) === 1;
            case KNIGHT:
                return (Math.abs(rank_diff) === 2 && Math.abs(file_diff) === 1) ||
                    (Math.abs(rank_diff) === 1 && Math.abs(file_diff) === 2);
            case KING:
                return (Math.abs(rank_diff) <= 1 && Math.abs(file_diff) <= 1) &&
                    (rank_diff !== 0 || file_diff !== 0);
            }
            
            diag = (rank_diff !== 0 && file_diff !== 0 && Math.abs(rank_diff) === Math.abs(file_diff));
            orth = (rank_diff === 0 || file_diff === 0) && (rank_diff !== 0 || file_diff !== 0);
            
            if ((p & 7) === BISHOP && !diag) {
                return false;
            }
            
            if ((p & 7) === ROOK && !orth) {
                return false;
            }
            
            if ((p & 7) === QUEEN && !diag && !orth) {
                return false;
            }
            
            step = Math.sign(rank_diff) * 16 + Math.sign(file_diff);
            sq = from + step;
            
            while (sq !== to) {
                if (board[sq]) {
                    return false;
                }
                
                sq += step;
            }
            
            return true;
        }
        
        /// Squares of the enemy pieces attacking the side to move's king.
        function checkers()
        {
            var ks = k_sq[cidx(side)],
                enemy = opposite(side),
                out = [],
                i;
            
            if (ks === -1) {
                return out;
            }
            
            for (i = 0; i < 128; i += 1) {
                if ((i & 0x88) !== 0 || (board[i] & 24) !== enemy) {
                    continue;
                }
                
                if (piece_attacks(i, ks)) {
                    out.push(sq_name(i));
                }
            }
            
            return out;
        }
        
        /// Shape board.js wants: {uci: [...], san: [...]}, so get_san() stays an index lookup.
        function move_lists()
        {
            var moves = legal_moves(),
                out = {uci: [], san: [], moves: []},
                i;
            for (i = 0; i < moves.length; i += 1) {
                out.uci.push(to_uci(moves[i]));
                out.san.push(to_san(moves[i]));
                out.moves.push(moves[i]);
            }
            return out;
        }
        
        if (set_fen(fen || START_FEN)) {
            throw new Error("Invalid FEN: " + fen);
        }
        
        return {
            set_fen: set_fen,
            fen: to_fen,
            turn: function () { return side; },
            move_lists: move_lists,
            legal_uci: function () { return legal_moves().map(to_uci); },
            make_uci: make_uci,
            make_san: make_san,
            san_of: function (uci) {
                var m = from_uci(uci);
                return m === -1 ? null : to_san(m);
            },
            uci_of: function (san) {
                var m = from_san(san);
                return m === -1 ? null : to_uci(m);
            },
            undo: undo,
            in_check: in_check,
            checkers: checkers,
            
            /// Exactly what demo.js used to scrape out of the engine's old
            /// "d" output, so its legal-move plumbing can stay as written.
            position_data: function ()
            {
                var lists = move_lists(),
                    parts = to_fen().split(" ");
                
                return {
                    san: lists.san,
                    uci: lists.uci,
                    moves: lists.moves,
                    key: key(),
                    checkers: checkers(),
                    fen: {
                        placement: parts[0],
                        turn: parts[1],
                        castling_ability: parts[2],
                        en_passant: parts[3],
                        half_move_clock: parts[4],
                        full_move_counter: parts[5]
                    }
                };
            },
            
            game_over: game_over,
            /// Exposed so the UI can apply the flag-fall rule: a player who runs
            /// out of time against insufficient material draws instead of losing.
            has_material: function (color) { return !insufficient_material_for(color); },
            perft: perft,
            board: board,
            WHITE: WHITE,
            BLACK: BLACK,
            start_fen: START_FEN
        };
    }
    
    ChessGame.START_FEN = START_FEN;
    ChessGame.WHITE = WHITE;
    ChessGame.BLACK = BLACK;
    
    return ChessGame;
}());

if (typeof module !== "undefined" && module.exports) {
    module.exports = ChessGame;
}
