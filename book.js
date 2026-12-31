// Makes public/book.bin: a hash of every position in Lichess's list of named openings. Run: node book.js
import { writeFileSync } from "node:fs";
import { Chess } from "./public/vendor/chess.js";
import { positionHash } from "./public/logic.js";

const hashes = new Set([positionHash(new Chess().fen())]);
for(const letter of "abcde"){
    const response = await fetch(`https://raw.githubusercontent.com/lichess-org/chess-openings/master/${letter}.tsv`);
    if(!response.ok) throw new Error(`${letter}.tsv: ${response.status}`);
    for(const line of (await response.text()).trim().split("\n").slice(1)){
        const game = new Chess();
        for(const san of line.split("\t")[2].split(" ").filter(word => !word.endsWith("."))){
            game.move(san);
            hashes.add(positionHash(game.fen()));
        }
    }
}
writeFileSync("public/book.bin", new Uint32Array(hashes));
console.log(hashes.size, "positions");
