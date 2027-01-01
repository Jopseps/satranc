// The rules of one online game, as functions on a plain object that can be stored. No network here, so node --test covers it.
import { Chess } from "../public/vendor/chess.js";
import { boardResult } from "../public/logic.js";

export const other = color => color === "w" ? "b" : "w";

// Options come from the browser: returns them checked, or null.
export function readOptions({ minutes, increment, color } = {}){
    const number = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
    if(!number(minutes, 180) || !number(increment, 60) || !["w", "b", "random"].includes(color)) return null;
    return { minutes, increment, color };
}

// minutes 0 = no clock. seats hold the secret of each player's browser.
export function newRoom({ minutes, increment, color }, token){
    const room = { minutes, increment, game: 1, seats: { w: null, b: null }, away: { w: 0, b: 0 } };
    room.seats[color === "random" ? (Math.random() < .5 ? "w" : "b") : color] = token;
    return reset(room);
}

function reset(room){
    return Object.assign(room, {
        moves: [],
        clocks: { w: room.minutes * 60000, b: room.minutes * 60000 },
        turnAt: 0,
        result: null, // { winner: "w" | "b" | null, reason }
        draw: null, // who offers a draw
        drawAt: {}, // color -> ply of the last offer, so it can't be spammed
        rematch: null,
    });
}

export function seatOf(room, token){
    return ["w", "b"].find(color => room.seats[color] === token);
}

export function openSeat(room){
    return ["w", "b"].find(color => !room.seats[color]);
}

const boards = new WeakMap(); // replaying the whole game for every move would be slow
function boardOf(room){
    let board = boards.get(room);
    if(board?.history().length !== room.moves.length){
        board = new Chess();
        for(const move of room.moves) board.move(move);
        boards.set(room, board);
    }
    return board;
}

const turnOf = room => room.moves.length % 2 ? "b" : "w";

// Like on Lichess, the clocks start once both sides have moved.
export function isRunning(room){
    return room.minutes > 0 && !room.result && room.moves.length >= 2;
}

export function clockOf(room, color, now){
    return Math.max(0, room.clocks[color] - (isRunning(room) && turnOf(room) === color ? now - room.turnAt : 0));
}

// A lone king, bishop or knight can't win on time.
export function canMate(board, color){
    const pieces = board.board().flat().filter(piece => piece?.color === color && piece.type !== "k");
    return pieces.length > 1 || (pieces.length === 1 && !"bn".includes(pieces[0].type));
}

// Ends the game if the side to move has run out of time. True if it did.
export function checkTime(room, now){
    const color = turnOf(room);
    if(!isRunning(room) || clockOf(room, color, now) > 0) return false;
    finish(room, canMate(boardOf(room), other(color)) ? other(color) : null, "time", now);
    return true;
}

function finish(room, winner, reason, now){
    const color = turnOf(room);
    room.clocks[color] = clockOf(room, color, now); // stops where it is
    room.result = { winner, reason };
    room.draw = null;
}

const AWAY = 60000; // how long a player may be gone before the other can claim the win
const MAX_GAMES = 100; // in one room, so nobody can write to the storage forever

// Carries out a player's message if it is allowed. True if the game changed.
export function act(room, color, message, now){
    if(checkTime(room, now)) return true;
    if(message.type === "rematch"){
        if(!room.result || room.rematch === color || room.game >= MAX_GAMES) return false;
        if(!room.rematch){
            room.rematch = color;
            return true;
        }
        room.seats = { w: room.seats.b, b: room.seats.w };
        room.away = { w: room.away.b, b: room.away.w };
        room.game++;
        reset(room);
        return true;
    }
    if(room.result || openSeat(room)) return false;
    if(message.type === "move") return move(room, color, message, now);
    // Not the same as resigning: a move may have arrived while the player pressed the button.
    if(message.type === "abort"){
        if(room.moves.length >= 2) return false;
        finish(room, null, "aborted", now);
        return true;
    }
    if(message.type === "resign"){
        finish(room, other(color), "resign", now);
        return true;
    }
    if(message.type === "claim"){
        const since = room.away[other(color)];
        // Without a clock, coming back tomorrow is normal.
        if(!isRunning(room) || !since || now - since < AWAY) return false;
        finish(room, color, "left", now);
        return true;
    }
    if(message.type === "draw"){
        if(room.draw === other(color)) finish(room, null, "agreed", now);
        else if(room.draw || room.drawAt[color] === room.moves.length) return false;
        else{
            room.draw = color;
            room.drawAt[color] = room.moves.length;
        }
        return true;
    }
    if(message.type === "decline" && room.draw === other(color)){
        room.draw = null;
        return true;
    }
    return false;
}

// ply: a move that is sent again after a lost connection must not count twice.
function move(room, color, { ply, from, to, promotion }, now){
    if(turnOf(room) !== color || ply !== room.moves.length) return false;
    const board = boardOf(room);
    let played;
    try{
        played = board.move({ from: String(from), to: String(to), promotion: promotion ? String(promotion) : undefined });
    }catch{
        return false; // not a legal move
    }
    // shortcut: the time a move spends on the network is charged to the player, add lag compensation if bullet feels unfair
    if(isRunning(room)) room.clocks[color] = clockOf(room, color, now) + room.increment * 1000;
    room.moves.push(played.lan);
    room.turnAt = now;
    if(room.draw === other(color)) room.draw = null; // playing on declines the offer
    const result = boardResult(board);
    if(result) finish(room, result.winner, result.reason, now);
    return true;
}

// What a player gets to see. Never the seats: they are the players' secrets.
export function stateFor(room, color, now){
    const { minutes, increment, game, moves, result, draw, rematch } = room;
    return {
        type: "state", color, minutes, increment, game, moves, result, draw, rematch,
        started: !openSeat(room),
        running: isRunning(room),
        // Milliseconds until the win can be claimed because the other player is gone, or null.
        claimIn: isRunning(room) && room.away[other(color)] ? Math.max(0, room.away[other(color)] + AWAY - now) : null,
        clocks: { w: clockOf(room, "w", now), b: clockOf(room, "b", now) },
    };
}
