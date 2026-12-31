import { parseScore } from "./logic.js";

// Runs one search at a time on a UCI worker; later calls wait for their turn.
export function createEngine(worker){
    let queue = Promise.resolve();

    function run({ fen, skill, go, fresh }){
        return new Promise(resolve => {
            const turn = fen.split(" ")[1];
            let score = null;
            worker.onmessage = ({ data }) => {
                score = parseScore(data, turn) ?? score;
                if(data.startsWith("bestmove")) resolve({ score, best: data.split(" ")[1] });
            };
            if(fresh) worker.postMessage("ucinewgame");
            worker.postMessage(`setoption name Skill Level value ${skill}`);
            worker.postMessage(`position fen ${fen}`);
            worker.postMessage(`go ${go}`);
        });
    }

    function search(options){
        return queue = queue.then(() => run(options));
    }

    return {
        analyse: fen => search({ fen, skill: 20, go: "depth 14" }),
        // fresh: hash left over from the analysis would make a weak bot stronger.
        // shortcut: the bot sees no earlier positions, so it can walk into a threefold; send the moves if that matters.
        play: (fen, { skill, depth }) => search({ fen, skill, go: `depth ${depth} movetime 1500`, fresh: true }),
    };
}
