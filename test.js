import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Chess } from "./public/vendor/chess.js";
import { createEngine } from "./public/engine.js";
import { readFileSync } from "node:fs";
import { LEVELS, arrowPoints, bookLength, exportPgn, finalScore, material, moveLabel, parseGame, parseScore, scoreText, undoCount, winPercent } from "./public/logic.js";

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
    const pgn = exportPgn(parseGame("1. f3 e5 2. g4 Qh4#"), "b", 3, new Date(2026, 11, 31));
    assert.match(pgn, /\[White "Stockfish 19 \(seviye 3\)"\]/);
    assert.match(pgn, /\[Black "Oyuncu"\]/);
    assert.match(pgn, /\[Date "2026.12.31"\]/);
    assert.match(pgn, /\[Result "0-1"\][^]*Qh4# 0-1$/);
    assert.match(exportPgn(parseGame('[White "Ali"]\n\n1. e4 *'), "w", 3), /\[White "Ali"\]/);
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
        assert.deepEqual(mate, { score: { mate: 1 }, best: "e1e8" });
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
