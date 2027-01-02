import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Chess } from "./public/vendor/chess.js";
import { createEngine } from "./public/engine.js";
import { readFileSync } from "node:fs";
import { act, canMate, checkTime, clockOf, newRoom, readOptions, seatOf, stateFor } from "./server/rules.js";
import { LEVELS, accuracy, arrowPoints, boardResult, bookLength, clockText, exportPgn, finalScore, hangingPiece, isSacrifice, material, moveLabel, nextKeyPly, parseGame, parseScore, premoveBoard, premoveTargets, scoreText, undoCount, winPercent } from "./public/logic.js";

test("scores are read from White's view", () => {
    assert.deepEqual(parseScore("info depth 3 score cp 34 nodes 9 pv e2e4", "w"), { cp: 34 });
    assert.deepEqual(parseScore("info depth 3 score cp 34 nodes 9 pv e7e5", "b"), { cp: -34 });
    assert.deepEqual(parseScore("info depth 3 score mate -2 nodes 9", "b"), { mate: 2 });
    assert.equal(parseScore("info depth 3 score cp 34 lowerbound nodes 9", "w"), null);
    assert.equal(parseScore("info depth 3 score cp -134 upperbound nodes 9", "w"), null);
    assert.equal(parseScore("bestmove e2e4", "w"), null);
});

test("score text and win percent", () => {
    assert.equal(scoreText({ cp: 130 }), "+1.3");
    assert.equal(scoreText({ cp: -50 }), "-0.5");
    assert.equal(scoreText({ cp: 0 }), "0.0");
    assert.equal(scoreText({ cp: -3 }), "0.0");
    assert.equal(scoreText({ mate: 4 }), "M4");
    assert.equal(scoreText({ mate: -4 }), "-M4");
    assert.equal(winPercent({ cp: 0 }), 50);
    assert.equal(winPercent({ mate: -1 }), 0);
    assert.equal(winPercent({ over: "1/2-1/2" }), 50);
});

test("move labels", () => {
    const label = (color, from, to, best = "a1a2") => moveLabel({ color, lan: "e2e4" }, { score: { cp: from }, best }, { cp: to });
    assert.equal(label("w", 0, -300, "e2e4"), "En iyi");
    assert.equal(label("w", 0, -20), "Çok iyi");
    assert.equal(label("w", 0, -40), "İyi");
    assert.equal(label("w", 0, -70), "Kusurlu (?!)");
    assert.equal(label("w", 0, -130), "Hata (?)");
    assert.equal(label("w", 0, -300), "Büyük hata (??)");
    assert.equal(label("b", 0, 300), "Büyük hata (??)");
    assert.equal(label("b", 0, -300), "Çok iyi");
    const mates = (color, before, after) => moveLabel({ color, lan: "e2e4" }, { score: before, best: "a1a2" }, after);
    assert.equal(mates("b", { cp: 1200 }, { mate: 1 }), "Kusurlu (?!)"); // already lost, now mated
    assert.equal(mates("b", { cp: 800 }, { mate: 1 }), "Hata (?)");
    assert.equal(mates("b", { cp: 100 }, { mate: 3 }), "Büyük hata (??)");
    assert.equal(mates("w", { mate: 2 }, { cp: 1500 }), "Kusurlu (?!)"); // lost the mate, still winning
    assert.equal(mates("w", { mate: 2 }, { over: "1/2-1/2" }), "Büyük hata (??)");
    assert.equal(mates("w", { mate: 2 }, { mate: -3 }), "Büyük hata (??)");
    assert.equal(mates("w", { mate: 1 }, { mate: 3 }), "Kusurlu (?!)"); // missed mate in one
    // No praise once the game is decided.
    assert.equal(mates("w", { mate: 2 }, { mate: 5 }), "");
    assert.equal(mates("b", { mate: 5 }, { mate: 2 }), "");
    assert.equal(mates("w", { cp: -1160 }, { cp: -2180 }), "");
    assert.equal(mates("w", { cp: -810 }, { cp: -860 }), "");
    assert.equal(moveLabel({ color: "w", lan: "e2e4" }, { score: { mate: 1 }, best: "a1a2" }, { over: "1-0" }), "En iyi");
});

test("take-back returns to the user's turn", () => {
    assert.equal(undoCount(2, "w", "w"), 2);
    assert.equal(undoCount(1, "b", "w"), 1); // bot still thinking, or the user mated
    assert.equal(undoCount(0, "w", "w"), 0);
    assert.equal(undoCount(1, "b", "b"), 0); // only the bot's first move exists
});

test("paste box", () => {
    assert.deepEqual(parseGame("1. e4 {[%eval 0.2]} e5 (1... c5) 2. Nf3 *").history(), ["e4", "e5", "Nf3"]);
    assert.equal(parseGame(" 4k3/8/8/8/8/8/4P3/4K3 w - - ").fen(), "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
    assert.equal(parseGame("4k3/8/8/8/8/8/8/4K2R w KQkq - 0 1").fen(), "4k3/8/8/8/8/8/8/4K2R w K - 0 1");
    assert.equal(parseGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1").fen(), "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    const fromFen = new Chess("4k3/8/8/8/8/8/4P3/4K3 b - - 0 7");
    fromFen.move("Kd7");
    assert.equal(parseGame(fromFen.pgn()).fen(), fromFen.fen());
    for(const bad of ["", "merhaba", "1. e5", "8/8/8/8/8/8/8/8 w - - 0 1", "4k3/8/8/8/8/8/8/K3R3 w - - 0 1", "4k3/8/8/PPPPPPPP/8/8/PPPPPPPP/4K3 b - - 0 1"]){
        assert.throws(() => parseGame(bad), undefined, bad);
    }
});

test("final scores", () => {
    assert.deepEqual(finalScore(parseGame("1. f3 e5 2. g4 Qh4#")), { over: "0-1" });
    assert.deepEqual(finalScore(new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")), { over: "1/2-1/2" });
});

test("material and PGN export", () => {
    assert.equal(material(new Chess()), 0);
    assert.equal(material(new Chess("4k3/8/8/8/8/8/4P3/4K2q w - - 0 1")), -8);
    const pgn = exportPgn(parseGame("1. f3 e5 2. g4 Qh4#"), "b", "Stockfish 19 (seviye 3)", { winner: "b", reason: "mate" }, new Date(2026, 11, 31));
    assert.match(pgn, /\[White "Stockfish 19 \(seviye 3\)"\]/);
    assert.match(pgn, /\[Black "Oyuncu"\]/);
    assert.match(pgn, /\[Date "2026.12.31"\]/);
    assert.match(pgn, /\[Result "0-1"\][^]*Qh4# 0-1$/);
    assert.match(exportPgn(parseGame('[White "Ali"]\n\n1. e4 *'), "w", "Rakip", null), /\[White "Ali"\]/);
});

test("an engine that never starts is reported, a slow one recovers", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const worker = { postMessage(){} };
    const states = [];
    createEngine(worker, failed => states.push(failed));
    t.mock.timers.tick(20000);
    worker.onmessage({ data: "uciok" });
    assert.deepEqual(states, [true, false]);
});

test("real engine: analysis, queueing and every level", async () => {
    const path = "node_modules/stockfish/bin/stockfish-19-lite-single.js";
    const worker = {};
    const stockfish = await createRequire(import.meta.url)("stockfish")(path, data => worker.onmessage?.({ data }));
    worker.postMessage = command => stockfish.processCommand(command);
    try{
        const engine = createEngine(worker);
        const mateIn1 = "6k1/5ppp/8/8/8/8/8/K3R3 w - - 0 1";
        const [mate, start] = await Promise.all([engine.analyse(mateIn1), engine.analyse(new Chess().fen())]);
        assert.deepEqual([mate.score, mate.best, mate.line[0]], [{ mate: 1 }, "e1e8", "e1e8"]);
        assert.ok(mate.second && mate.second.mate !== 1); // the second choice, for "Harika"
        assert.ok(Math.abs(start.score.cp) < 100);
        for(const level of Object.values(LEVELS)){
            const { best } = await engine.play(new Chess(), level);
            assert.ok(new Chess().move(best));
        }
        // Cleared searches stop early and give nothing, the next one is not affected.
        const cleared = [engine.play(new Chess(), LEVELS[10]), engine.play(new Chess(), LEVELS[10])];
        setTimeout(engine.clear, 100);
        const started = performance.now();
        assert.deepEqual(await Promise.all(cleared), [null, null]);
        assert.ok(performance.now() - started < 1000);
        assert.deepEqual((await engine.analyse(mateIn1)).best, "e1e8");
        // The bot plays on from the moves, not from the start position.
        const game = parseGame("1. e4 e5");
        assert.ok(game.move((await engine.play(game, LEVELS[4])).best));
    }finally{
        stockfish.terminate();
    }
});

const moveIn = (pgn, ply) => parseGame(pgn).history({ verbose: true })[ply - 1];
const LEGAL = "1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5#";

test("sacrifices and hanging pieces", () => {
    assert.equal(isSacrifice(moveIn(LEGAL, 9)), true); // the queen is left to be taken
    assert.equal(isSacrifice(moveIn(LEGAL, 11)), false);
    assert.equal(isSacrifice(moveIn("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6", 6)), false); // only a pawn's worth
    assert.equal(isSacrifice(moveIn("1. e4 d5 2. exd5 Qxd5", 4)), false); // an even trade
    assert.deepEqual(hangingPiece(moveIn("1. e4 e5 2. Nf3 Nc6 3. Ng5 Nf6 4. Nxf7", 7)), { square: "f7", type: "n", gain: 3 });
    // A knight that was already hanging and stays there is a blunder to fix, not a sacrifice.
    assert.equal(isSacrifice(moveIn("1. e4 d6 2. Nf3 e5 3. Ng5 Qxg5 4. a3", 7)), false);
});

test("brilliant, great and missed chances", () => {
    const quiet = moveIn("1. e4 e5", 2);
    const sac = moveIn(LEGAL, 9);
    const level = { cp: 30 };
    const before = (move, second, best = move.lan) => ({ score: level, best, second });
    assert.equal(moveLabel(sac, before(sac, { cp: -50 }), level), "Muhteşem (!!)");
    assert.equal(moveLabel(sac, before(sac, { cp: 2000 }), { cp: 2100 }), "En iyi"); // won anyway
    assert.equal(moveLabel(quiet, before(quiet, { cp: 300 }), level), "Harika (!)"); // black's only move
    assert.equal(moveLabel(quiet, before(quiet, { cp: 60 }), level), "En iyi");
    assert.equal(moveLabel(quiet, before(quiet, undefined), level), "En iyi"); // only one move, or an old save
    const taken = moveIn("1. e4 d5 2. exd5 Qxd5", 4);
    const previous = { move: moveIn("1. e4 d5 2. exd5", 3), score: level };
    assert.equal(moveLabel(taken, before(taken, { cp: 900 }), level, previous), "En iyi"); // taking back is easy
    // White had just blundered to -4 for black, who lets it slip back to level.
    const gift = { move: moveIn("1. e4", 1), score: { cp: 0 } };
    assert.equal(moveLabel(quiet, { score: { cp: -400 }, best: "a7a6" }, { cp: 0 }, gift), "Kaçan fırsat");
    assert.equal(moveLabel(quiet, { score: { cp: -400 }, best: "a7a6" }, { cp: 500 }, gift), "Büyük hata (??)");
});

test("İleri stops only at the moves worth a look", () => {
    const labels = ["Kitap", "Kitap", "En iyi", "Büyük hata (??)", "Harika (!)", "İyi", "Kusurlu (?!)", ""];
    const stops = [];
    for(let ply = 1; ply < labels.length;) stops.push(ply = nextKeyPly(labels, ply, 2));
    assert.deepEqual(stops, [2, 4, 5, 7, 8]);
    assert.equal(nextKeyPly(["En iyi", undefined, ""], 1, 0), 2); // still being analysed
});

test("premove squares", () => {
    const targets = (type, from, color = "w") => premoveTargets({ type, color }, from).sort().join(" ");
    assert.equal(targets("p", "e2"), "d3 e3 e4 f3");
    assert.equal(targets("p", "a7", "b"), "a5 a6 b6");
    assert.equal(targets("n", "a1"), "b3 c2");
    assert.equal(targets("k", "e1"), "c1 d1 d2 e2 f1 f2 g1");
    assert.equal(targets("k", "e4").split(" ").length, 8);
    assert.equal(premoveTargets({ type: "q", color: "w" }, "d4").length, 27);
});

test("queued premoves", () => {
    const start = new Chess().fen();
    const queue = (...list) => list.map(move => ({ from: move.slice(0, 2), to: move.slice(2) }));
    const { board, valid } = premoveBoard(start, "w", queue("e2e4", "f1c4", "g1f3", "e1g1", "f1e1"));
    assert.equal(valid, 5);
    assert.deepEqual([board.get("c4").type, board.get("g1").type, board.get("e1").type, board.get("f1")], ["b", "k", "r", undefined]);
    assert.equal(premoveBoard(start, "w", queue("e2e4", "e4e5", "e2e3", "g1f3")).valid, 2); // nothing left on e2
    assert.equal(premoveBoard("4k3/P7/8/8/8/8/8/4K3 b - - 0 1", "w", queue("a7a8", "a8h1")).valid, 2); // it is a queen by then
});

test("arrows", () => {
    assert.deepEqual(arrowPoints("e2", "e4", "w"), [[4.5, 6.14], [4.5, 4.5]]);
    assert.deepEqual(arrowPoints("e2", "e4", "b"), [[3.5, 1.8599999999999999], [3.5, 3.5]]);
    assert.deepEqual(arrowPoints("g1", "f3", "w").slice(1), [[6.5, 5.5], [5.5, 5.5]]); // knight: long leg first
    assert.deepEqual(arrowPoints("b1", "d2", "w").slice(1), [[3.5, 7.5], [3.5, 6.5]]);
});

test("opening book", () => {
    const { buffer } = new Uint8Array(readFileSync("public/book.bin"));
    const book = new Set(new Uint32Array(buffer));
    const known = pgn => {
        const game = new Chess();
        game.loadPgn(pgn);
        const moves = game.history({ verbose: true });
        return bookLength([moves[0].before, ...moves.map(move => move.after)], book);
    };
    assert.equal(known("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6"), 6);
    assert.equal(known("1. Nf3 Nc6 2. e4 e5 3. Bb5 a6"), 6); // another move order
    assert.equal(known("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bf1 h5 5. a3"), 6);
    assert.equal(bookLength(["7k/R7/1R6/8/8/8/8/K7 w - - 0 1"], book), 0);
});

test("accuracy and clock text", () => {
    assert.equal(accuracy([50, 50, 50], "w"), 100);
    assert.equal(accuracy([50], "b"), null);
    assert.ok(accuracy([50, 20, 20], "w") < 40); // threw the game away
    assert.equal(accuracy([50, 20, 20], "b"), 100);
    assert.equal(accuracy([50, 80], "b", "b") < 40, true); // a game that starts with black
    assert.deepEqual([600000, 65999, 10000, 9950, 0].map(clockText), ["10:00", "1:05", "0:10", "0:09.9", "0:00.0"]);
});

test("how a game ends on the board", () => {
    const result = fen => boardResult(new Chess(fen));
    assert.equal(result(undefined), null);
    assert.deepEqual(boardResult(parseGame("1. f3 e5 2. g4 Qh4#")), { winner: "b", reason: "mate" });
    assert.equal(result("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1").reason, "stalemate");
    assert.equal(result("7k/8/6K1/8/8/8/8/8 b - - 0 1").reason, "material");
    assert.equal(result("7k/8/6K1/8/8/8/8/R7 b - - 100 90").reason, "fifty");
    assert.equal(boardResult(parseGame("1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8")).reason, "repetition");
});

function startRoom(minutes = 1, increment = 2){
    const room = newRoom({ minutes, increment, color: "w" }, "W");
    room.seats.b = "B";
    const play = (lan, now = 0) => act(room, room.moves.length % 2 ? "b" : "w", { type: "move", ply: room.moves.length, from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] }, now);
    return { room, play };
}

test("online: only legal moves of the right player count", () => {
    const { room, play } = startRoom();
    const move = { type: "move", ply: 0, from: "e2", to: "e4" };
    assert.equal(act(room, "b", move, 0), false); // not black's turn
    assert.equal(act(room, "w", { ...move, to: "e5" }, 0), false);
    assert.equal(act(room, "w", { ...move, from: {}, to: null }, 0), false);
    assert.equal(act(room, "w", move, 0), true);
    assert.equal(act(room, "w", move, 0), false); // sent twice
    assert.equal(play("e7e5"), true);
    assert.deepEqual(room.moves, ["e2e4", "e7e5"]);
    const alone = newRoom({ minutes: 1, increment: 0, color: "w" }, "W");
    assert.equal(act(alone, "w", move, 0), false); // nobody to play against yet
    assert.doesNotMatch(JSON.stringify(stateFor(room, "w", 0)), /seats/);
});

test("online: clocks", () => {
    const { room, play } = startRoom();
    play("e2e4", 0);
    play("e7e5", 30000);
    assert.equal(clockOf(room, "b", 30000), 60000); // not running before both have moved
    play("g1f3", 40000);
    assert.equal(clockOf(room, "w", 99000), 52000); // 60 - 10 + 2
    assert.equal(clockOf(room, "b", 50000), 50000);
    assert.equal(checkTime(room, 99999), false);
    assert.equal(act(room, "b", { type: "move", ply: 3, from: "b8", to: "c6" }, 100000), true); // too late
    assert.deepEqual(room.result, { winner: "w", reason: "time" });
    assert.equal(room.moves.length, 3);

    const untimed = startRoom(0, 0);
    for(const move of ["e2e4", "e7e5", "g1f3"]) untimed.play(move, 0);
    assert.equal(checkTime(untimed.room, 1e12), false);
});

test("online: a lone king can't win on time", () => {
    const can = (pieces, color) => canMate(new Chess(`4k3/8/8/8/8/8/8/${pieces} w - - 0 1`), color);
    assert.deepEqual([can("4K3", "w"), can("4KN2", "w"), can("4KB2", "w"), can("4KR2", "w"), can("3NKB2", "w"), can("4KR2", "b")], [false, false, false, true, true, false]);
});

test("online: mate, resigning, draws, rematch", () => {
    let { room, play } = startRoom();
    for(const move of ["f2f3", "e7e5", "g2g4", "d8h4"]) play(move);
    assert.deepEqual(room.result, { winner: "b", reason: "mate" });
    assert.equal(act(room, "w", { type: "resign" }, 0), false);
    assert.equal(act(room, "w", { type: "rematch" }, 0), true);
    assert.equal(act(room, "w", { type: "rematch" }, 0), false); // can't accept one's own
    assert.equal(room.game, 1);
    assert.equal(act(room, "b", { type: "rematch" }, 0), true);
    assert.deepEqual([room.game, room.moves.length, room.result, seatOf(room, "W")], [2, 0, null, "b"]);

    ({ room, play } = startRoom());
    act(room, "b", { type: "abort" }, 0);
    assert.deepEqual(room.result, { winner: null, reason: "aborted" }); // nothing played yet

    ({ room, play } = startRoom());
    play("e2e4");
    play("e7e5");
    assert.equal(act(room, "w", { type: "draw" }, 0), true);
    assert.equal(act(room, "w", { type: "draw" }, 0), false);
    assert.equal(act(room, "b", { type: "decline" }, 0), true);
    assert.equal(act(room, "w", { type: "draw" }, 0), false); // once per position
    play("g1f3");
    assert.equal(act(room, "w", { type: "draw" }, 0), true);
    play("b8c6");
    assert.equal(room.draw, null); // played on
    act(room, "b", { type: "draw" }, 0);
    act(room, "w", { type: "draw" }, 0);
    assert.deepEqual(room.result, { winner: null, reason: "agreed" });
});

test("online: aborting, leaving, and a stopped clock", () => {
    let { room, play } = startRoom();
    play("e2e4", 0);
    play("e7e5", 0);
    assert.equal(act(room, "w", { type: "abort" }, 0), false); // too late, and not a loss either
    assert.equal(act(room, "w", { type: "claim" }, 1000), false); // the other one is there
    room.away.b = 1000;
    assert.equal(stateFor(room, "w", 21000).claimIn, 40000);
    assert.equal(act(room, "w", { type: "claim" }, 50000), false);
    play("g1f3", 50000);
    assert.equal(act(room, "b", { type: "claim" }, 70000), false);
    assert.equal(act(room, "w", { type: "claim" }, 70000), true);
    assert.deepEqual(room.result, { winner: "w", reason: "left" });
    assert.equal(clockOf(room, "b", 99000), 40000); // 20 seconds used, stopped at the end

    ({ room, play } = startRoom(0, 0));
    for(const move of ["e2e4", "e7e5"]) play(move);
    room.away.b = 1;
    assert.equal(act(room, "w", { type: "claim" }, 1e9), false); // no clock: take your time
});

test("pasted PGNs with comments", () => {
    assert.equal(parseGame("1. e4 { a } { [%eval 2.1] } e5 2. Nf3 *").history().length, 3);
    assert.doesNotMatch(parseGame("1. e4 { good } e5 *").pgn(), /good/);
});

test("online: options from a stranger's browser", () => {
    const good = { minutes: 5, increment: 3, color: "random" };
    assert.deepEqual(readOptions({ ...good, extra: 1 }), good);
    for(const bad of [undefined, {}, { ...good, minutes: -1 }, { ...good, minutes: "5" }, { ...good, increment: 1e9 }, { ...good, color: "x" }]) assert.equal(readOptions(bad), null);
});

test("the engine's own choice costs no accuracy", () => {
    // The next search saw further and called White's best move a drop.
    assert.ok(accuracy([50, 40, 40], "w") < 80);
    assert.ok(accuracy([50, 40, 40], "w", "w", [true]) > 99);
});
