import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Chess } from "./public/vendor/chess.js";
import { createEngine } from "./public/engine.js";
import { LEVELS, finalScore, moveLabel, parseGame, parseScore, scoreText, undoCount, winPercent } from "./public/logic.js";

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
    assert.equal(scoreText({ mate: 4 }), "M4");
    assert.equal(scoreText({ mate: -4 }), "-M4");
    assert.equal(winPercent({ cp: 0 }), 50);
    assert.equal(winPercent({ mate: -1 }), 0);
    assert.equal(winPercent({ over: "1/2-1/2" }), 50);
});

test("move labels", () => {
    const label = (color, from, to, best = "a1a2") => moveLabel({ color, lan: "e2e4" }, { score: { cp: from }, best }, { cp: to });
    assert.equal(label("w", 0, -300, "e2e4"), "En iyi");
    assert.equal(label("w", 0, -20), "İyi");
    assert.equal(label("w", 0, -70), "Kusurlu (?!)");
    assert.equal(label("w", 0, -130), "Hata (?)");
    assert.equal(label("w", 0, -300), "Büyük hata (??)");
    assert.equal(label("b", 0, 300), "Büyük hata (??)");
    assert.equal(label("b", 0, -300), "İyi");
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
    const fromFen = new Chess("4k3/8/8/8/8/8/4P3/4K3 b - - 0 7");
    fromFen.move("Kd7");
    assert.equal(parseGame(fromFen.pgn()).fen(), fromFen.fen());
    for(const bad of ["", "merhaba", "1. e5", "8/8/8/8/8/8/8/8 w - - 0 1", "4k3/8/8/8/8/8/8/K3R3 w - - 0 1"]){
        assert.throws(() => parseGame(bad), undefined, bad);
    }
});

test("final scores", () => {
    assert.deepEqual(finalScore(parseGame("1. f3 e5 2. g4 Qh4#")), { over: "0-1" });
    assert.deepEqual(finalScore(new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")), { over: "1/2-1/2" });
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
            const { best } = await engine.play(new Chess().fen(), level);
            assert.ok(new Chess().move(best));
        }
    }finally{
        stockfish.terminate();
    }
});
