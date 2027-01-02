import { parseScore } from "./logic.js";

function movesFromStart(game){
    const moves = game.history({ verbose: true });
    return moves.length ? `${moves[0].before} moves ${moves.map(move => move.lan).join(" ")}` : game.fen();
}

const LIVE_DEPTH = 8; // shallower scores jump around too much to show

// Runs one search at a time on a UCI worker; later calls wait for their turn.
// setFailed(true) is called if the engine doesn't start; a failed .wasm download fires no worker error.
export function createEngine(worker, setFailed = () => {}){
    let queue = Promise.resolve();
    let generation = 0; // searches from before the last clear() are unwanted
    let onLine = () => {};
    let timer = setTimeout(() => setFailed(true), 20000);

    worker.onerror = () => setFailed(true);
    worker.onmessage = ({ data }) => {
        if(timer){
            clearTimeout(timer);
            timer = null;
            setFailed(false); // it was only slow
        }
        onLine(data);
    };
    worker.postMessage("uci"); // always answered, so the timer is only about loading

    // Resolves to null when cleared: a stopped search is too shallow to keep.
    function run({ position, turn, skill, go, fresh, onScore, lines = 1 }, wanted){
        if(!wanted()) return null;
        return new Promise(resolve => {
            let score = null;
            let second = null;
            let line = [];
            onLine = data => {
                const newScore = parseScore(data, turn);
                if(newScore && / multipv 2 /.test(data)) second = newScore;
                else if(newScore){
                    line = data.split(" pv ")[1]?.split(" ").slice(0, 6) ?? line;
                    score = newScore;
                    const depth = Number(/ depth (\d+)/.exec(data)[1]);
                    if(wanted() && (depth >= LIVE_DEPTH || score.mate !== undefined)) onScore?.(score);
                }
                if(data.startsWith("bestmove")) resolve(wanted() ? { score, best: data.split(" ")[1], second, line } : null);
            };
            if(fresh) worker.postMessage("ucinewgame");
            worker.postMessage(`setoption name Skill Level value ${skill}`);
            worker.postMessage(`setoption name MultiPV value ${lines}`);
            worker.postMessage(`position fen ${position}`);
            worker.postMessage(`go ${go}`);
        });
    }

    function search(options){
        const mine = generation;
        return queue = queue.then(() => run(options, () => mine === generation));
    }

    return {
        clear(){
            generation++;
            worker.postMessage("stop");
        },
        // onScore gets the scores on the way, the promise the final one.
        // A node count and an empty hash, not time or depth on a used one: the same position gets the same
        // answer on every device and in any order, so the accuracy doesn't change from one review to the next.
        analyse: (fen, onScore) => search({ position: fen, turn: fen.split(" ")[1], skill: 20, go: "nodes 120000", lines: 2, fresh: true, onScore }),
        // fresh: hash left over from deeper searches would make a weak bot stronger.
        // The bot gets all moves, not just the position, so it knows about repetitions.
        play: (game, { skill, depth }) => search({ position: movesFromStart(game), turn: game.turn(), skill, go: `depth ${depth} movetime 1500`, fresh: true }),
    };
}
