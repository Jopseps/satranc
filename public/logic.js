// Pure game logic, no DOM and no engine, so node --test covers it.
// A score is always from White's view: { cp }, { mate } or { over: "1-0" | "0-1" | "1/2-1/2" }.
import { Chess } from "./vendor/chess.js";

// random: chance of playing any legal move. Stockfish at its weakest still beats beginners.
export const LEVELS = {
    1: { name: "Kolay", skill: 0, depth: 1, random: .4 },
    2: { name: "Kolay", skill: 0, depth: 1, random: .2 },
    3: { name: "Orta", skill: 0, depth: 2, random: .1 },
    4: { name: "Orta", skill: 3, depth: 3, random: 0 },
    5: { name: "Zor", skill: 6, depth: 5, random: 0 },
    6: { name: "Zor", skill: 9, depth: 7, random: 0 },
    7: { name: "Çok zor", skill: 12, depth: 9, random: 0 },
    8: { name: "Çok zor", skill: 15, depth: 11, random: 0 },
    9: { name: "Usta", skill: 18, depth: 14, random: 0 },
    10: { name: "Usta", skill: 20, depth: 20, random: 0 },
};

// Score in a UCI info line, or null. turn is the side to move in the searched position.
export function parseScore(line, turn){
    const match = /^info .*\bscore (cp|mate) (-?\d+)(?! (?:lower|upper)bound)\b/.exec(line);
    if(!match) return null;
    const value = Number(match[2]);
    return { [match[1]]: turn === "w" || value === 0 ? value : -value };
}

export function finalScore(game){
    if(!game.isCheckmate()) return { over: "1/2-1/2" };
    return { over: game.turn() === "w" ? "0-1" : "1-0" };
}

// How the game ended on the board: { winner, reason }, or null while it goes on.
export function boardResult(game){
    if(!game.isGameOver()) return null;
    if(game.isCheckmate()) return { winner: game.turn() === "w" ? "b" : "w", reason: "mate" };
    const reason = game.isStalemate() ? "stalemate" : game.isInsufficientMaterial() ? "material" : game.isThreefoldRepetition() ? "repetition" : "fifty";
    return { winner: null, reason };
}

// A lone king, bishop or knight can't win on time.
export function canMate(board, color){
    const pieces = board.board().flat().filter(piece => piece?.color === color && piece.type !== "k");
    return pieces.length > 1 || (pieces.length === 1 && !"bn".includes(pieces[0].type));
}

// White's winning chance, 0-100 (Lichess formula).
export function winPercent(score){
    if(score.over) return { "1-0": 100, "0-1": 0, "1/2-1/2": 50 }[score.over];
    if(score.mate !== undefined) return score.mate > 0 ? 100 : 0;
    const cp = Math.max(-1000, Math.min(1000, score.cp));
    return 100 / (1 + Math.exp(-0.00368208 * cp));
}

// FNV-1a of the board, the side to move and the castling rights: the same position by another move order counts too.
export function positionHash(fen){
    let hash = 0x811c9dc5;
    for(const char of fen.split(" ").slice(0, 3).join(" ")) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
    return hash >>> 0;
}

// How many moves from the start are known opening moves. fens[0] is the position before the first one.
export function bookLength(fens, book){
    const left = fens.findIndex(fen => !book.has(positionHash(fen)));
    return Math.max(0, (left < 0 ? fens.length : left) - 1);
}

// Corner points of an arrow between two squares, on a board of 8 x 8 units seen from White or Black.
// A knight's arrow bends, long leg first. It starts at the edge of the piece, not on it.
export function arrowPoints(from, to, color){
    const center = square => {
        const x = "abcdefgh".indexOf(square[0]) + .5;
        const y = 8.5 - square[1];
        return color === "w" ? [x, y] : [8 - x, 8 - y];
    };
    const [start, end] = [center(from), center(to)];
    const [dx, dy] = [Math.abs(end[0] - start[0]), Math.abs(end[1] - start[1])];
    const points = [start, end];
    if(dx * dy === 2) points.splice(1, 0, dx > dy ? [end[0], start[1]] : [start[0], end[1]]);
    points[0] = towards(points[0], points[1], .36);
    return points;
}

// The point at a distance from a, on the way to b.
export function towards(a, b, distance){
    const part = distance / Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];
}

export function scoreText(score){
    if(score.over) return score.over;
    if(score.mate !== undefined) return (score.mate < 0 ? "-M" : "M") + Math.abs(score.mate);
    const pawns = (score.cp / 100).toFixed(1);
    if(Number(pawns) === 0) return "0.0"; // not "-0.0"
    return score.cp > 0 ? "+" + pawns : pawns;
}

// decided: centipawns by which the game was already lost, or is still won.
function mateLabel(decided){
    if(decided > 999) return "Kusurlu (?!)";
    if(decided > 700) return "Hata (?)";
    return "Büyük hata (??)";
}

// Pawns the side to move wins by starting to capture on a square, 0 if it had better not.
export function exchange(position, square){
    if(!position.isAttacked(square, position.turn())) return 0; // cheap, and most pieces aren't
    const takes = position.moves({ verbose: true }).filter(move => move.to === square);
    if(!takes.length) return 0; // pinned
    const cheapest = takes.reduce((a, b) => (VALUES[b.piece] || 100) < (VALUES[a.piece] || 100) ? b : a);
    position.move(cheapest);
    const gain = VALUES[cheapest.captured] - exchange(position, square);
    position.undo();
    return Math.max(0, gain);
}

// The piece (not a pawn) that the opponent can win after the move: { square, type, gain }, or null.
export function hangingPiece(move){
    const position = new Chess(move.after);
    let found = null;
    for(const piece of position.board().flat()){
        if(piece?.color !== move.color || piece.type === "p" || piece.type === "k") continue;
        const gain = exchange(position, piece.square);
        if(gain > (found?.gain ?? 0)) found = { square: piece.square, type: piece.type, gain };
    }
    return found;
}

const sacrifices = new Map(); // asked for on every redraw

// Gives up at least two pawns' worth more than the move takes: a piece for a pawn, a rook for a bishop.
export function isSacrifice(move){
    const key = move.before + move.lan;
    if(!sacrifices.has(key)) sacrifices.set(key, givesUp(move));
    return sacrifices.get(key);
}

function givesUp(move){
    const hung = hangingPiece(move);
    if(!hung || hung.gain - (VALUES[move.captured] ?? 0) < 2) return false;
    if(hung.square === move.to) return true;
    // Already hanging before and left there: an old problem, not a sacrifice.
    const fields = move.before.split(" ").with(1, move.color === "w" ? "b" : "w").with(3, "-");
    const passed = new Chess(fields.join(" "), { skipValidation: true });
    return exchange(passed, hung.square) === 0;
}

// before: { score, best, second } of the position the move was played from; second is the score of the
// engine's second choice. previous: { move, score }, the opponent's move and the score before it.
// "" means nothing worth saying.
export function moveLabel(move, before, after, previous){
    const sign = move.color === "w" ? 1 : -1;
    const chance = score => sign > 0 ? winPercent(score) : 100 - winPercent(score);
    const { second } = before;
    const top = move.lan === before.best;
    // A sound sacrifice, in a game that wasn't won anyway.
    if(second && chance(after) >= 45 && chance(second) < 97 && (top || chance(before.score) - chance(after) < 2) && isSacrifice(move)) return "Muhteşem (!!)";
    const recapture = previous?.move.captured && previous.move.to === move.to;
    // The only move that holds: anything else would have been a mistake. Taking back isn't hard to find.
    if(top && second && !recapture && !after.over && chance(before.score) - chance(second) >= 10) return "Harika (!)";
    const label = judge(move, before, after);
    // The opponent had just given something away; it is gone again, but nothing more.
    if((label === "Hata (?)" || label === "Büyük hata (??)") && previous?.score
        && chance(before.score) - chance(previous.score) >= 10 && chance(after) >= chance(previous.score) - 5) return "Kaçan fırsat";
    return label;
}

const KEY_LABELS = ["Muhteşem (!!)", "Harika (!)", "Kusurlu (?!)", "Hata (?)", "Kaçan fırsat", "Büyük hata (??)"];

// Where "İleri" stops in a review, after the ply shown: at the end of the book, at a move worth a look,
// or at the last one. A move without a label yet isn't skipped. labels[i] belongs to ply i + 1.
export function nextKeyPly(labels, ply, bookMoves){
    const found = labels.findIndex((label, i) => i >= ply && (i + 1 === bookMoves || label === undefined || KEY_LABELS.includes(label)));
    return found < 0 ? labels.length : found + 1;
}

function judge(move, before, after){
    const mated = after.over && after.over !== "1/2-1/2"; // several moves can give mate
    if(mated || move.lan === before.best) return "En iyi";
    const sign = move.color === "w" ? 1 : -1;
    const mateBefore = sign * (before.score.mate ?? 0);
    const mateAfter = sign * (after.mate ?? 0);
    // Win percent hardly moves in a decided game, so mates are judged like on Lichess:
    // walking into one, or losing one, is a smaller mistake if the game stays just as lost or won.
    if(mateAfter < 0 && mateBefore >= 0) return mateLabel(mateBefore > 0 ? 0 : -sign * before.score.cp);
    if(mateBefore > 0 && mateAfter <= 0) return mateLabel(mateAfter < 0 || after.over ? 0 : sign * after.cp);
    if(mateBefore === 1) return "Kusurlu (?!)"; // missed a mate in one
    // Lichess cutoffs: .1/.2/.3 on its -1..1 scale are 5/10/15 here.
    const drop = sign * (winPercent(before.score) - winPercent(after));
    if(drop >= 15) return "Büyük hata (??)";
    if(drop >= 10) return "Hata (?)";
    if(drop >= 5) return "Kusurlu (?!)";
    // In a decided game even losing a rook costs no win percent, so there is no praise for it.
    if(mateBefore || Math.abs(before.score.cp) >= 700) return "";
    return drop >= 2 ? "İyi" : "Çok iyi";
}

// How well color played, 0-100, from White's winning chances in every position.
// Lichess's formula per move and its mean of means, without its extra weight for sharp positions.
// free[i]: move i was the engine's own choice, so it loses nothing even if the next search sees further.
export function accuracy(chances, color, firstTurn = "w", free = []){
    const sign = color === "w" ? 1 : -1;
    const moves = [];
    for(let i = color === firstTurn ? 0 : 1; i + 1 < chances.length; i += 2){
        const drop = free[i] ? 0 : Math.max(0, sign * (chances[i] - chances[i + 1]));
        moves.push(Math.max(1, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 2.1669)));
    }
    if(!moves.length) return null;
    const mean = moves.reduce((sum, value) => sum + value, 0) / moves.length;
    const harmonic = moves.length / moves.reduce((sum, value) => sum + 1 / value, 0);
    return (mean + harmonic) / 2;
}

// 4:05, and tenths in the last ten seconds.
export function clockText(ms){
    if(ms < 10000) return `0:0${(Math.floor(ms / 100) / 10).toFixed(1)}`;
    const seconds = Math.floor(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// Squares a piece can be premoved to: where it moves on an empty board, since anything may change before.
export function premoveTargets({ type, color }, from){
    const files = "abcdefgh";
    const [x, y] = [files.indexOf(from[0]), Number(from[1])];
    const [forward, home] = color === "w" ? [1, 1] : [-1, 8];
    const reaches = {
        p: (dx, dy) => dy === forward && Math.abs(dx) <= 1 || !dx && dy === 2 * forward && y === home + forward,
        n: (dx, dy) => Math.abs(dx * dy) === 2,
        b: (dx, dy) => Math.abs(dx) === Math.abs(dy),
        r: (dx, dy) => !dx || !dy,
        q: (dx, dy) => !dx || !dy || Math.abs(dx) === Math.abs(dy),
        k: (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy)) === 1 || !dy && Math.abs(dx) === 2 && x === 4 && y === home, // castling
    }[type];
    return [...files].flatMap((file, i) => [1, 2, 3, 4, 5, 6, 7, 8]
        .filter(rank => (i !== x || rank !== y) && reaches(i - x, rank - y))
        .map(rank => file + rank));
}

// The position as it will look after the queued premoves: { board, valid }. valid counts the premoves
// that still have their piece; from the first one that doesn't, the rest make no sense.
export function premoveBoard(fen, color, premoves){
    const board = new Chess(fen);
    let valid = 0;
    for(const { from, to } of premoves){
        const piece = board.get(from);
        if(piece?.color !== color || !premoveTargets(piece, from).includes(to)) break;
        board.remove(from);
        board.put({ color, type: piece.type === "p" && /[18]/.test(to[1]) ? "q" : piece.type }, to);
        // Castling takes the rook along, so that it can be premoved from its new square.
        const files = to.charCodeAt(0) - from.charCodeAt(0);
        if(piece.type === "k" && Math.abs(files) === 2){
            const rook = board.remove((files > 0 ? "h" : "a") + to[1]);
            if(rook) board.put(rook, (files > 0 ? "f" : "d") + to[1]);
        }
        valid++;
    }
    return { board, valid };
}

// Plies to undo so that it is color's turn again; 0 = nothing to take back.
export function undoCount(plies, turn, color){
    const count = turn === color ? 2 : 1;
    return count <= plies ? count : 0;
}

const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// White's material minus black's, in pawns.
export function material(position){
    return position.board().flat().reduce((sum, piece) => piece ? sum + (piece.color === "w" ? 1 : -1) * VALUES[piece.type] : sum, 0);
}

// PGN with names, date and result. Names from a pasted PGN are kept.
export function exportPgn(game, color, opponent, result, date = new Date()){
    const copy = new Chess();
    copy.loadPgn(game.pgn());
    const values = {
        White: color === "w" ? "Oyuncu" : opponent,
        Black: color === "w" ? opponent : "Oyuncu",
        Date: date.toLocaleDateString("en-CA").replaceAll("-", "."),
    };
    for(const [name, value] of Object.entries(values)){
        if(/^[?.]*$/.test(copy.getHeaders()[name] ?? "")) copy.setHeader(name, value);
    }
    copy.setHeader("Result", !result || result.reason === "aborted" ? "*" : { w: "1-0", b: "0-1" }[result.winner] ?? "1/2-1/2");
    return copy.pgn();
}

// Loads a pasted FEN or PGN. Throws if it is neither.
export function parseGame(text){
    text = text.trim();
    const game = new Chess();
    if(/^[1-8pnbrqk]+(\/[1-8pnbrqk]+){7}\s/i.test(text)){
        game.load(text);
        // chess.js keeps castling rights without a rook and would then castle with nothing.
        const fields = game.fen().split(" ");
        const real = [...fields[2]].filter(right => {
            const color = right < "a" ? "w" : "b";
            const rank = color === "w" ? 1 : 8;
            const stands = (type, file) => game.get(file + rank)?.type === type && game.get(file + rank).color === color;
            return stands("k", "e") && stands("r", right.toLowerCase() === "k" ? "h" : "a");
        });
        game.load(fields.with(2, real.join("") || "-").join(" "));
    }else{
        try{
            game.loadPgn(text);
        }catch{
            game.loadPgn(text.replace(/\{[^}]*\}/g, " ")); // chess.js stumbles over two comments in a row
        }
        game.removeComments(); // never shown, and some can't be read back
        if(!game.history().length && !game.getHeaders().FEN) throw new Error("empty");
    }
    // chess.js accepts a position where the king can be captured; the engine doesn't.
    const start = new Chess(game.history({ verbose: true })[0]?.before ?? game.fen());
    const waiting = start.turn() === "w" ? "b" : "w";
    if(start.isAttacked(start.findPiece({ type: "k", color: waiting })[0], start.turn())) throw new Error("illegal");
    // Stockfish refuses sides that need more than 8 pawns, counting promoted pieces.
    for(const color of ["w", "b"]){
        const count = type => start.findPiece({ type, color }).length;
        const extra = (type, normal) => Math.max(0, count(type) - normal);
        if(count("p") + extra("n", 2) + extra("b", 2) + extra("r", 2) + extra("q", 1) > 8) throw new Error("too many pieces");
    }
    return game;
}
