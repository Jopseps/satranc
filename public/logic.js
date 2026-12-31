// Pure game logic, no DOM and no engine, so node --test covers it.
// A score is always from White's view: { cp }, { mate } or { over: "1-0" | "0-1" | "1/2-1/2" }.
import { Chess } from "./vendor/chess.js";

// random: chance of playing any legal move. Stockfish at its weakest still beats beginners.
export const LEVELS = {
    1: { skill: 0, depth: 1, random: .4 },
    2: { skill: 0, depth: 1, random: .2 },
    3: { skill: 0, depth: 2, random: .1 },
    4: { skill: 3, depth: 3, random: 0 },
    5: { skill: 6, depth: 5, random: 0 },
    6: { skill: 9, depth: 7, random: 0 },
    7: { skill: 12, depth: 9, random: 0 },
    8: { skill: 15, depth: 11, random: 0 },
    9: { skill: 18, depth: 14, random: 0 },
    10: { skill: 20, depth: 20, random: 0 },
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

// White's winning chance, 0-100 (Lichess formula).
export function winPercent(score){
    if(score.over) return { "1-0": 100, "0-1": 0, "1/2-1/2": 50 }[score.over];
    if(score.mate !== undefined) return score.mate > 0 ? 100 : 0;
    const cp = Math.max(-1000, Math.min(1000, score.cp));
    return 100 / (1 + Math.exp(-0.00368208 * cp));
}

export function scoreText(score){
    if(score.over) return score.over;
    if(score.mate !== undefined) return (score.mate < 0 ? "-M" : "M") + Math.abs(score.mate);
    const pawns = (score.cp / 100).toFixed(1);
    return score.cp > 0 ? "+" + pawns : pawns;
}

// before.best is the engine's choice in the position the move was played from.
export function moveLabel(move, before, after){
    if(move.lan === before.best) return "En iyi";
    const change = winPercent(after) - winPercent(before.score);
    const drop = move.color === "w" ? -change : change;
    // Lichess cutoffs: .1/.2/.3 on its -1..1 scale are 5/10/15 here.
    if(drop >= 15) return "Büyük hata (??)";
    if(drop >= 10) return "Hata (?)";
    if(drop >= 5) return "Kusurlu (?!)";
    return "İyi";
}

// Plies to undo so that it is color's turn again; 0 = nothing to take back.
export function undoCount(plies, turn, color){
    const count = turn === color ? 2 : 1;
    return count <= plies ? count : 0;
}

// Loads a pasted FEN or PGN. Throws if it is neither.
export function parseGame(text){
    text = text.trim();
    const game = new Chess();
    if(/^[1-8pnbrqk]+(\/[1-8pnbrqk]+){7}\s/i.test(text)){
        game.load(text);
    }else{
        game.loadPgn(text);
        if(!game.history().length && !game.getHeaders().FEN) throw new Error("empty");
    }
    // chess.js accepts a position where the king can be captured; the engine doesn't.
    const start = new Chess(game.history({ verbose: true })[0]?.before ?? game.fen());
    const waiting = start.turn() === "w" ? "b" : "w";
    if(start.isAttacked(start.findPiece({ type: "k", color: waiting })[0], start.turn())) throw new Error("illegal");
    return game;
}
