import { Chess } from "./vendor/chess.js";
import { createEngine } from "./engine.js";
import { connect, createGame, playerToken } from "./online.js";
import { playSound } from "./sound.js";
import { LEVELS, accuracy, arrowPoints, boardResult, bookLength, canMate, clockText, exportPgn, finalScore, hangingPiece, material, moveLabel, nextKeyPly, parseGame, premoveBoard, premoveTargets, scoreText, towards, undoCount, winPercent } from "./logic.js";

const $ = id => document.getElementById(id);
const PIECES = { p: "piyon", n: "at", b: "fil", r: "kale", q: "vezir", k: "şah" };
const COLORS = { w: "beyaz", b: "siyah" };
// Label -> icon in index.html and colour in style.css.
const ICONS = {
    "Muhteşem (!!)": "brilliant",
    "Harika (!)": "great",
    "En iyi": "best",
    "Çok iyi": "excellent",
    "İyi": "good",
    "Kitap": "book",
    "Kusurlu (?!)": "inaccuracy",
    "Hata (?)": "mistake",
    "Kaçan fırsat": "miss",
    "Büyük hata (??)": "blunder",
};
const BAD = ["Kusurlu (?!)", "Hata (?)", "Kaçan fırsat", "Büyük hata (??)"];
const RARE = ["Muhteşem (!!)", "Harika (!)"]; // in the result table only when somebody played one
// "Nf3 en iyi hamle"
const PHRASES = {
    "Muhteşem (!!)": "muhteşem hamle", "Harika (!)": "harika hamle", "En iyi": "en iyi hamle", "Çok iyi": "çok iyi hamle",
    "İyi": "iyi hamle", "Kitap": "kitap hamlesi", "Kusurlu (?!)": "kusurlu hamle", "Hata (?)": "hata",
    "Kaçan fırsat": "fırsatı kaçırdı", "Büyük hata (??)": "büyük hata",
};
const REASONS = {
    mate: "Mat", stalemate: "Pat", repetition: "Tekrar", material: "Yetersiz taş", fifty: "50 hamle",
    time: "Süre bitti", resign: "Terk", left: "Rakip ayrıldı", agreed: "Anlaşma", aborted: "Hamle yapılmadı",
};
// Minutes + seconds per move, like on Lichess. 0+0 has no clock.
const TIMES = {
    "1+0": "Bullet", "2+1": "Bullet", "3+0": "Yıldırım", "3+2": "Yıldırım", "5+0": "Yıldırım", "5+3": "Yıldırım",
    "10+0": "Hızlı", "10+5": "Hızlı", "15+10": "Hızlı", "30+0": "Klasik", "30+20": "Klasik", "0+0": "Süresiz",
};
const CAPTURED = { p: "♟", n: "♞", b: "♝", r: "♜", q: "♛" };
const FIGURINES = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘" };

let game = new Chess();
let moves = []; // moves, fens and pgn mirror the game; chess.js replays everything to list them
let fens = [game.fen()];
let pgn = "";
let book = new Set(); // hashes of known opening positions, see book.js
let bookMoves = 0; // the first moves of the game that are in it
let color = "w";
let level = 3;
let showEval = false;
const BOARDS = ["gray", "brown", "green", "blue"];
const settings = { board: BOARDS[0], theme: "", volume: .8, badges: true, targets: true, coordinates: true, animation: true, premove: true };
let evals = {}; // FEN -> { score, best, second, line }. Keyed by position, so a late result is never wrong.
const KEPT_EVALS = 2000; // about 400 KB of localStorage
// The clock of a game against the bot, null without one: { minutes, increment, left: { w, b }, flagged }
let timer = null;
let turnStart = 0; // when the side to move started using its time
let mainLine = null; // { pgn, ply, timer }: the game as it was before the user played on from an old position, and where that was
let view = null; // ply being looked at, null = the live position
// In a review, a line shown instead of the game: { fens, moves, at, score, best, explaining }.
let variation = null;
let walk = null; // timer while "İleri" plays its way to the next key move
let selected = null;
let premoves = []; // [{ from, to }]: one is played each time the opponent has moved, if it is legal then
let hint = 0; // 1 shows the piece to move, 2 also its target
let drag = null; // { square, img, x, y (middle of its square), startX, startY, moved }
let drawings = new Set(); // drawn with the right button: "e2e4" is an arrow, "e4e4" a marked square
let drawing = null; // { from, to } while the right button is down
// The game against a person: its id, the connection, and everything the server last said about it (see stateFor in server/rules.js).
let online = null;
let live = {}; // { fen, score } of the analysis that is still running
let listMoves = null; // moves and ply the move list was last drawn for
let listPly = null;

const newEngine = setFailed => createEngine(new Worker("/vendor/stockfish-19-lite-single.js"), setFailed);
// Its own engine for the bot, so evaluations don't wait for it to finish thinking.
let botFailed = false;
const bot = newEngine(failed => {
    botFailed = failed;
    renderPanel();
});
// Several analysts, so a game is reviewed several times faster. A core is left for the page and one for the bot.
const analysts = Array.from({ length: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 2)) }, () => {
    const analyst = { fen: null, failed: false };
    analyst.engine = newEngine(failed => {
        analyst.failed = failed;
        renderPanel();
        evaluateAll(); // the others take over its position
    });
    return analyst;
});
const analysisFailed = () => analysts.every(analyst => analyst.failed);
const BOT_DELAY = 500; // weak levels answer in 3 ms, on top of the user's own move and its label
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// --- state ---

function refresh(){
    moves = game.history({ verbose: true });
    fens = [moves[0]?.before ?? game.fen(), ...moves.map(move => move.after)];
    pgn = game.pgn();
    bookMoves = bookLength(fens, book);
}

function shownPly(){
    return view ?? moves.length;
}

// While true, nothing may help the player: no analysis, no hints.
function isPlayingOnline(){
    return !!online && !online.result;
}

function result(){
    if(online) return online.result ?? null;
    if(!timer?.flagged) return boardResult(game);
    const winner = timer.flagged === "w" ? "b" : "w";
    return { winner: canMate(game, winner) ? winner : null, reason: "time" };
}

// "5+3" -> a full clock, "0+0" -> none.
function newTimer(value){
    const [minutes, increment] = value.split("+").map(Number);
    turnStart = performance.now();
    return minutes ? { minutes, increment, left: { w: minutes * 60000, b: minutes * 60000 }, flagged: null } : null;
}

const timerValue = () => timer ? `${timer.minutes}+${timer.increment}` : "0+0";

// Like online: the clocks start once both sides have moved.
function timerRunning(){
    return !online && !!timer && !timer.flagged && !game.isGameOver() && moves.length >= 2;
}

// Takes the time used so far from the side to move.
function charge(){
    if(timerRunning()) timer.left[game.turn()] = clockOf(game.turn());
    turnStart = performance.now();
}

// Call before a move is made against the bot.
function press(){
    if(online || !timer) return;
    charge();
    if(moves.length >= 2) timer.left[game.turn()] += timer.increment * 1000;
}

// Call before going back. From a finished game it is just practice, without a clock.
function beforeRewind(){
    charge();
    if(!online && result()) timer = null;
}

function flag(){
    timer.left[game.turn()] = 0;
    timer.flagged = game.turn();
    bot.clear();
    selected = null;
    premoves = [];
    if(drag) endDrag();
    save();
    render();
    ended();
}

// The position on the board: the live one, or an old one.
function shownGame(){
    return view === null ? game : new Chess(fens[view]);
}

// While the opponent is to move.
function canPremove(){
    return settings.premove && view === null && !variation && game.turn() !== color && !game.isGameOver() && !result() && (!online || !!online.started);
}

// The pieces as the player sees them, with the queued premoves made.
function ownPosition(){
    return canPremove() ? premoveBoard(game.fen(), color, premoves).board : shownGame();
}

// Plays the first of the queue and keeps the rest. A move that isn't legal any more drops them all.
function playPremove(queue){
    const [next, ...rest] = queue;
    if(!next || !canMove() || !game.moves({ verbose: true, square: next.from }).some(move => move.to === next.to)) return;
    // The piece already stands on its target, so nothing glides; "q" because there is no time to ask.
    tryMove(next.from, next.to, true, "q");
    // Taking back on that square: the opponent's glide would now move our piece.
    premoves = rest;
    render();
    for(const { from, to } of queue){
        for(const square of [from, to]) $("board").querySelector(`[data-square=${square}] img`).getAnimations().forEach(animation => animation.cancel());
    }
}

// Against the bot, an old position can be played on from too.
function canMove(){
    if(variation) return false;
    if(view !== null) return !online && fens[view].split(" ")[1] === color;
    return game.turn() === color && !game.isGameOver() && !result() && (!online || !!online.started);
}

function save(){
    if(online) return; // the server keeps it, and the game against the bot stays saved
    const clock = timer && { ...timer, left: { w: clockOf("w"), b: clockOf("b") } };
    try{
        localStorage.setItem("game", JSON.stringify({ pgn, view, mainLine, color, level, showEval, timer: clock }));
    }catch{
        // Storage is full or blocked: the game still works, it just won't survive a reload.
    }
}

// Apart from the game, so online games, new games and reloads don't lose what was already worked out.
function saveEvals(){
    for(const fen of Object.keys(evals).slice(0, -KEPT_EVALS)) delete evals[fen];
    try{
        localStorage.setItem("evals", JSON.stringify(evals));
    }catch{
        // Full or blocked: they are worked out again after a reload.
    }
}

function restoreSettings(){
    try{
        const saved = JSON.parse(localStorage.getItem("settings")) ?? {};
        for(const [name, value] of Object.entries(settings)){
            if(typeof saved[name] === typeof value) settings[name] = saved[name];
        }
        if(!BOARDS.includes(settings.board)) settings.board = BOARDS[0];
    }catch{
        // Unreadable settings: keep the defaults.
    }
}

function restore(){
    try{
        const saved = JSON.parse(localStorage.getItem("game"));
        if(!saved || !LEVELS[saved.level] || !COLORS[saved.color]) return;
        const loaded = new Chess();
        loaded.loadPgn(saved.pgn);
        game = loaded;
        ({ color, level } = saved);
        mainLine = saved.mainLine?.pgn ? saved.mainLine : null;
        showEval = saved.showEval === true;
        timer = saved.timer?.left ? saved.timer : null;
        turnStart = performance.now(); // the time away doesn't count
        return saved.view; // the move that was being looked at
    }catch{
        // Unreadable save: start a new game.
    }
}

// Is there a game against the bot in the storage that a new one would overwrite?
function hasSavedGame(){
    try{
        const saved = JSON.parse(localStorage.getItem("game"));
        const loaded = new Chess();
        loaded.loadPgn(saved.pgn);
        return !!saved.mainLine || loaded.history().length > 0 && !loaded.isGameOver() && !saved.timer?.flagged;
    }catch{
        return false;
    }
}

// Call after every change to the game.
function changed(){
    clearTimeout(walk);
    view = selected = variation = null;
    premoves = [];
    hint = 0;
    drawings.clear();
    $("message").textContent = "";
    refresh();
    save();
    render();
    botMove();
    evaluateAll();
}

async function botMove(){
    bot.clear();
    if(online || game.turn() === color || game.isGameOver() || timer?.flagged) return;
    const fen = game.fen();
    const thinking = bot.play(game, LEVELS[level]);
    // With Analiz on, the user's move gets its label before the bot answers.
    while(showEval && moves.length && game.fen() === fen && labelAt(moves.length - 1) === undefined && !analysisFailed()) await wait(30);
    await wait(BOT_DELAY);
    const result = await thinking;
    renderClocks(); // the bot can run out of time too
    // Taken back or replaced while the bot was thinking.
    if(!result || game.fen() !== fen || game.turn() === color || timer?.flagged) return;
    const legal = game.moves();
    press();
    const move = game.move(Math.random() < LEVELS[level].random ? legal[Math.floor(Math.random() * legal.length)] : result.best);
    opponentMoved(move);
}

function opponentMoved(move){
    const queue = premoves;
    const held = selected; // picked for the next premove
    premoves = [];
    $("said").textContent = `${move.color === color ? "Sen" : opponentName()}: ${PIECES[move.piece]} ${move.from} ${move.to}`;
    if(view === null){
        changed();
        slide();
    }else{ // looking at an old move: don't pull the user out of it
        refresh();
        save();
        render();
        evaluateAll();
    }
    moved(move);
    playPremove(queue);
    if(held && !drag && (canMove() || canPremove()) && isOwn(held)){
        selected = held;
        render();
    }
}

// Sound and result window, for real moves only, not for loading a finished game.
function moved(move){
    playSound(move.captured ? "capture" : "move", settings.volume);
    if(!online && game.isGameOver()) ended(); // online, the server says when it's over
}

let resultTimer = null;
function ended(){
    playSound("end", settings.volume, .25);
    clearTimeout(resultTimer);
    resultTimer = setTimeout(showResultWhenFree, 900, game.fen()); // first let the user see the final position
}

function showResultWhenFree(fen){
    if(game.fen() !== fen || !result()) return;
    if(document.querySelector("dialog[open]")) resultTimer = setTimeout(showResultWhenFree, 300, fen);
    else showResult();
}

function showResult(){
    clearTimeout(resultTimer); // opened by hand before it came by itself
    $("result").showModal();
    renderResult();
}

// The next position to evaluate: the one on screen first, then newest to oldest.
function nextFen(){
    if(isPlayingOnline()) return undefined;
    const needed = (game.isGameOver() ? fens.slice(0, -1) : fens).filter(fen => !evals[fen] && !analysts.some(analyst => !analyst.failed && analyst.fen === fen));
    // What is on screen first: the position, and the one before it for the label.
    const ply = shownPly();
    return [fens[ply], fens[ply - 1]].find(fen => needed.includes(fen)) ?? needed.at(-1);
}

// Runs even when Analiz is off, so turning it on, hints and the result window don't have to wait.
function evaluateAll(){
    analysts.forEach(evaluate);
}

async function evaluate(analyst){
    if(analyst.fen || analyst.failed) return;
    while(true){
        analyst.fen = null;
        const fen = nextFen();
        if(!fen) return;
        analyst.fen = fen;
        const result = await analyst.engine.analyse(fen, score => {
            live = { fen, score };
            if(fen === fens[shownPly()]) renderScore(score);
        });
        if(!result) continue; // cleared
        evals[fen] = result;
        saveEvals();
        render();
    }
}

// The hinted squares, as many as asked for. Empty while the position is still being evaluated.
function hintSquares(){
    const best = evals[fens[shownPly()]]?.best;
    return hint && best ? [best.slice(0, 2), best.slice(2, 4)].slice(0, hint) : [];
}

function showHint(){
    // A second press before the first hint is visible must not give the move away.
    hint = hintSquares().length ? 2 : 1;
    selected = null;
    render();
}

function takeBack(){
    const undone = moves.slice(moves.length - undoCount(moves.length, game.turn(), color));
    beforeRewind();
    for(const move of undone) game.undo();
    changed();
    for(const move of undone) slide(move, true);
}

function look(ply, animate = true){
    clearTimeout(walk); // going anywhere else stops "İleri"
    if(drag) endDrag(); // the piece belongs to the position that goes away
    const old = shownPly();
    view = ply >= moves.length ? null : Math.max(0, ply);
    selected = variation = null;
    premoves = [];
    hint = 0;
    drawings.clear();
    save(); // a phone may drop the page while the user is in another app
    render();
    evaluateAll();
    if(!animate) return;
    if(shownPly() === old + 1) slide(moves[old]);
    if(shownPly() === old - 1) slide(moves[old - 1], true);
}

function applySettings(){
    const root = document.documentElement;
    root.style.colorScheme = settings.theme;
    root.dataset.board = settings.board;
    $("board").classList.toggle("no-targets", !settings.targets);
    $("board").classList.toggle("no-coordinates", !settings.coordinates);
}

// --- moving ---

async function tryMove(from, to, dragged = false, promoteTo){
    selected = null;
    if(!online) renderClocks(); // notices a time that has just run out
    if(canPremove()){
        const piece = ownPosition().get(from);
        if(piece?.color === color && premoveTargets(piece, from).includes(to)) premoves.push({ from, to });
        return render();
    }
    if(!canMove()) return render();
    const move = shownGame().moves({ verbose: true, square: from }).find(move => move.to === to);
    if(!move) return render();
    const promotion = move.promotion && (promoteTo ?? await choosePromotion());
    if(move.promotion && !promotion || !canMove()) return render(); // the time can run out while choosing
    if(online) sendMove({ type: "move", ply: moves.length, from, to, promotion });
    if(view !== null){
        // The move that was played anyway: just go on through the game.
        if(moves[view].lan === from + to + (promotion || "")) return look(view + 1, !dragged);
        charge();
        mainLine ??= { pgn, ply: view, timer: structuredClone(timer) };
        beforeRewind();
        for(let i = moves.length; i > view; i--) game.undo();
    }
    press();
    const played = game.move({ from, to, promotion });
    changed();
    if(!dragged) slide();
    moved(played);
}

function choosePromotion(){
    const dialog = $("promotion");
    $("promotion-pieces").replaceChildren(...["q", "r", "b", "n"].map(type => {
        const button = document.createElement("button");
        const img = document.createElement("img");
        button.value = type;
        img.src = pieceUrl({ color, type });
        img.alt = PIECES[type];
        button.append(img);
        return button;
    }));
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }));
}

function isOwn(square){
    return ownPosition().get(square)?.color === color;
}

function tap(square){
    const early = canPremove();
    if(!early && !canMove()) return;
    // A premove may go to an own piece, to take back when it gets taken.
    if(selected && selected !== square && (early ? premoveTargets(ownPosition().get(selected), selected).includes(square) : !isOwn(square))) return tryMove(selected, square);
    if(early && !isOwn(square)) premoves = []; // a tap elsewhere takes them back; phones have no right button
    selected = isOwn(square) && selected !== square ? square : null;
    render();
}

function squareAt(event){
    return document.elementFromPoint(event.clientX, event.clientY)?.closest("#board button");
}

function markDrop(button){
    $("board").querySelector(".over")?.classList.remove("over");
    button?.classList.add("over");
}

function endDrag(){
    markDrop(null);
    document.documentElement.classList.remove("grabbing");
    drag.img.classList.remove("dragged");
    drag.img.style.transform = "";
    drag = null;
}

$("board").addEventListener("click", event => {
    const square = event.target.closest("button")?.dataset.square;
    if(square) tap(square);
});
$("board").addEventListener("contextmenu", event => {
    event.preventDefault();
    // A right click while a piece is held lets it go. Not a long press on a phone.
    if(event.button === 2 && drag && canPremove()){
        endDrag();
        selected = null;
        render();
    }
});
$("board").addEventListener("pointerdown", event => {
    const square = event.target.closest("button")?.dataset.square;
    // The right button takes the premoves back; otherwise it draws.
    if(event.button === 2 && (premoves.length || selected && canPremove())){
        premoves = [];
        selected = null;
        return render();
    }
    if(event.button === 2 && square && !drag) drawing = { from: square, to: square };
    if(event.button === 0 && drawings.size){
        drawings.clear();
        renderBoard();
    }
});
document.addEventListener("pointermove", event => {
    if(!drawing) return;
    drawing.to = squareAt(event)?.dataset.square;
    renderArrows();
});
document.addEventListener("pointerup", event => {
    if(!drawing) return;
    const to = squareAt(event)?.dataset.square; // none when let go outside the board
    const drawn = drawing.from + to;
    drawing = null;
    if(to && !drawings.delete(drawn)) drawings.add(drawn); // drawing it again removes it
    renderBoard();
});
document.addEventListener("pointercancel", () => {
    drawing = null;
    renderArrows();
});
$("board").addEventListener("pointerdown", event => {
    const button = event.target.closest("button");
    if(drag || event.button !== 0 || !button || !(canMove() || canPremove()) || !isOwn(button.dataset.square)) return;
    const { left, top, width, height } = button.getBoundingClientRect();
    drag = { square: button.dataset.square, img: button.firstChild, x: left + width / 2, y: top + height / 2, startX: event.clientX, startY: event.clientY, moved: false };
    document.documentElement.classList.add("grabbing");
    drag.img.classList.add("dragged");
    follow(event); // the piece jumps under the pointer as soon as it is held, like on chess.com
});
function follow(event){
    drag.img.style.transform = `translate(${event.clientX - drag.x}px, ${event.clientY - drag.y}px)`;
}
document.addEventListener("pointermove", event => {
    if(!drag) return;
    follow(event);
    if(!drag.moved){
        if(Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
        drag.moved = true;
        selected = drag.square;
        render();
    }
    markDrop(squareAt(event));
});
document.addEventListener("pointerup", event => {
    if(!drag) return;
    const { square, moved } = drag;
    endDrag();
    if(!moved) return; // a tap, the click event handles it
    const target = squareAt(event)?.dataset.square;
    // Dropped where it started: the click event clears the selection.
    if(target !== square) tryMove(square, target, true);
});
document.addEventListener("pointercancel", () => drag && endDrag());

// --- drawing ---

function pieceUrl({ color, type }){
    return `/pieces/${color}${type.toUpperCase()}.svg`;
}

function render(){
    renderBoard();
    renderPanel();
}

// Glides a piece in from its old square, so the bot's move is easy to follow. back: the move was undone.
function slide(move = moves.at(-1), back = false){
    if(!settings.animation || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rank = move.to[1];
    const steps = [[move.from, move.to]];
    if(move.san.startsWith("O-O-O")) steps.push(["a" + rank, "d" + rank]);
    else if(move.san.startsWith("O-O")) steps.push(["h" + rank, "f" + rank]);
    for(const [from, to] of steps) back ? glide(to, from) : glide(from, to);
}

function glide(from, to){
    const [start, end] = [from, to].map(square => $("board").querySelector(`[data-square=${square}]`));
    const x = start.offsetLeft - end.offsetLeft;
    const y = start.offsetTop - end.offsetTop;
    end.firstChild.animate([{ transform: `translate(${x}px, ${y}px)`, zIndex: 2 }, { transform: "none", zIndex: 2 }], { duration: 180, easing: "ease-out" });
}

function scoreAt(ply){
    return ply === moves.length && game.isGameOver() && !isPlayingOnline() ? finalScore(game) : evals[fens[ply]]?.score;
}

const forced = {}; // FEN -> only one legal move
function isForced(fen){
    return forced[fen] ??= new Chess(fen).moves().length === 1;
}

// Label of moves[i]: undefined while the evaluation is not ready, "" if there is nothing to say.
function labelAt(i){
    const before = evals[fens[i]];
    const after = scoreAt(i + 1);
    if(!moves[i] || !before || !after) return undefined;
    const label = isForced(fens[i]) ? "" : moveLabel(moves[i], before, after, i ? { move: moves[i - 1], score: evals[fens[i - 1]]?.score } : undefined);
    // Even named openings contain blunders, those keep their mark.
    return i < bookMoves && label !== "Hata (?)" && label !== "Büyük hata (??)" && label !== "Kaçan fırsat" ? "Kitap" : label;
}

// Fills a <b> with the icon of a label, or empties it.
function setBadge(badge, label = ""){
    if(badge.title === label) return;
    badge.title = label;
    badge.className = label && `badge ${ICONS[label]}`;
    badge.innerHTML = label && `<svg aria-hidden="true"><use href="#${ICONS[label]}"/></svg>`;
}

// Badges for the last two moves, by square. The bot answers fast, so the user's move needs one too.
function badges(shown){
    const found = {};
    if(!showEval || !settings.badges) return found;
    const ply = shownPly();
    for(const i of [ply - 2, ply - 1]){
        const label = labelAt(i);
        if(label && shown.get(moves[i].to)?.color === moves[i].color) found[moves[i].to] = label;
    }
    return found;
}

function renderBoard(){
    const ply = shownPly();
    let shown = new Chess(variation ? variation.fens[variation.at] : fens[ply]);
    const last = variation ? variation.moves[variation.at - 1] ?? moves[ply - 1] : moves[ply - 1];
    const checked = shown.inCheck() && shown.turn();
    if(!canPremove()) premoves = [];
    else{
        const ahead = premoveBoard(shown.fen(), color, premoves); // pieces shown where they are going, like on chess.com
        premoves.length = ahead.valid;
        shown = ahead.board;
    }
    const targets = !selected ? [] : canPremove() ? premoveTargets(shown.get(selected), selected) : shown.moves({ verbose: true, square: selected }).map(move => move.to);
    const hinted = hintSquares();
    const labels = variation ? variation.best && variation.at === 1 ? { [last.to]: "En iyi" } : {} : badges(shown);

    // The buttons stay and only their contents change, so a render can't break a drag or lose focus.
    [...$("board").children].forEach((button, i) => {
        const index = color === "w" ? i : 63 - i;
        const file = index % 8;
        const rank = 8 - Math.floor(index / 8);
        const square = "abcdefgh"[file] + rank;
        const piece = shown.get(square);
        const [img, badge] = button.children;
        const label = labels[square];
        setBadge(badge, label);
        button.dataset.square = square;
        button.dataset.rank = i % 8 === 0 ? rank : "";
        button.dataset.file = i >= 56 ? square[0] : "";
        button.ariaLabel = piece ? `${square} ${COLORS[piece.color]} ${PIECES[piece.type]}${label ? ", " + label : ""}` : square;
        if(targets.includes(square)) button.ariaLabel += ", oynanabilir";
        button.ariaPressed = square === selected ? "true" : null;
        img.hidden = !piece;
        if(piece && img.getAttribute("src") !== pieceUrl(piece)) img.src = pieceUrl(piece);
        const classes = {
            movable: piece?.color === color && (canMove() || canPremove()),
            dark: (file + rank) % 2 === 1,
            last: square === last?.from || square === last?.to,
            check: piece?.type === "k" && piece.color === checked && !premoves.some(premove => premove.to === square),
            premove: premoves.some(premove => premove.from === square || premove.to === square),
            selected: square === selected,
            target: targets.includes(square),
            full: !!piece,
            hint: square === hinted[0], // the arrow shows the target
            marked: drawings.has(square + square),
        };
        for(const [name, on] of Object.entries(classes)) button.classList.toggle(name, on);
    });
    renderArrows();
}

function renderArrows(){
    const hinted = hint ? hintSquares() : betterMove();
    const arrows = [...drawings].map(drawn => [drawn.slice(0, 2), drawn.slice(2)]);
    if(drawing?.to) arrows.push([drawing.from, drawing.to]);
    $("arrows").innerHTML = (hinted[1] ? arrow(...hinted, "hint") : "") + arrows.filter(([from, to]) => from !== to).map(([from, to]) => arrow(from, to)).join("");
}

function arrow(from, to, name = ""){
    const points = arrowPoints(from, to, color);
    const tip = points.pop();
    const neck = towards(tip, points.at(-1), .36);
    const [x, y] = [(tip[0] - neck[0]) * .72, (tip[1] - neck[1]) * .72]; // half the width of the head
    const head = [tip, [neck[0] - y, neck[1] + x], [neck[0] + y, neck[1] - x]];
    return `<g class="${name}"><polyline points="${[...points, neck]}" fill="none" stroke-width=".22"/><polygon points="${head}" stroke="none"/></g>`;
}

function ending(){
    const { winner, reason } = result();
    const title = winner ? (winner === color ? "Kazandın!" : "Kaybettin") : reason === "aborted" ? "İptal edildi" : "Berabere";
    return [title, REASONS[reason]];
}

function opponentName(){
    return online ? "Rakip" : "Stockfish";
}

// White's winning chance in every position of the game, undefined where the analysis isn't ready.
function chances(){
    return fens.map((fen, ply) => scoreAt(ply)).map(score => score && winPercent(score));
}

function renderResult(){
    if(!$("result").open || !result()) return;
    const labels = moves.map((move, i) => labelAt(i));
    const done = labels.filter(label => label !== undefined).length;
    const sides = [color, color === "w" ? "b" : "w"];
    [$("result-title").textContent, $("result-reason").textContent] = ending();
    $("result-opponent").textContent = opponentName();
    $("result-again").textContent = online ? rematchText() : "Tekrar oyna";
    $("result-again").disabled = !!online && !canRematch();
    $("result-review").disabled = !moves.length || done < moves.length && !analysisFailed();
    $("result-progress").hidden = done === moves.length;
    $("result-progress").textContent = analysisFailed() ? "Motor yüklenemedi, hamleler incelenemedi." : `Hamleler inceleniyor… ${done}/${moves.length}`;
    $("result-table").hidden = done < moves.length || !moves.length;
    $("result-graph").toggleAttribute("hidden", $("result-table").hidden);
    if($("result-table").hidden) return;
    drawGraph($("result-graph"));
    const addRow = (head, cells) => {
        const row = document.createElement("tr");
        const th = document.createElement("th");
        th.scope = "row";
        th.append(...head);
        row.append(th);
        for(const cell of cells) row.insertCell().append(cell);
        $("result-rows").append(row);
    };
    $("result-rows").replaceChildren();
    addRow(["İsabet"], sides.map(side => {
        const value = accuracy(chances(), side, moves[0].color, moves.map((move, i) => evals[fens[i]]?.best === move.lan));
        return value === null ? "-" : `%${Math.round(value)}`;
    }));
    for(const label of Object.keys(ICONS)){
        if(RARE.includes(label) && !labels.includes(label)) continue;
        const b = document.createElement("b");
        setBadge(b, label);
        addRow([b, label.replace(/ \(.*/, "")], sides.map(side => {
            const found = moves.findIndex((move, i) => labels[i] === label && move.color === side);
            if(found < 0) return "0";
            // A click goes to the first such move.
            const button = document.createElement("button");
            button.textContent = labels.filter((l, i) => l === label && moves[i].color === side).length;
            button.ariaLabel = `${button.textContent}, ilkine git`;
            button.onclick = () => review(found + 1);
            return button;
        }));
    }
}

// --- review ---

// Opens the analysis of a finished game at a move.
function review(ply){
    $("result").close();
    showEval = true;
    save();
    listPly = null; // the list gets smaller, so the move has to be scrolled to again
    look(ply);
    $("graph-ply").focus({ preventScroll: true }); // the arrow keys go through the game from here
}

function sanOf(fen, lan){
    return figurines(new Chess(fen).move(lan).san);
}

function figurines(san){
    return san.replace(/[KQRBN]/g, letter => FIGURINES[letter]);
}

// In a review, an arrow shows what should have been played instead of the mistake on the board.
function betterMove(){
    const i = shownPly() - 1;
    if(variation || !showEval || !result() || !BAD.includes(labelAt(i))) return [];
    const best = evals[fens[i]].best;
    return [best.slice(0, 2), best.slice(2, 4)];
}

// What the comment box says: { label, title, text, score }.
function comment(){
    if(variation) return lineComment();
    const i = shownPly() - 1;
    if(i < 0) return { title: result() ? "Başlangıç konumu" : "", text: result() ? "İleri ile hamle hamle incele." : "" };
    const label = labelAt(i);
    const san = figurines(moves[i].san);
    const score = scoreAt(i + 1);
    if(label === undefined) return { title: san, text: analysisFailed() ? "Motor yüklenemedi." : "Hesaplanıyor…" };
    if(!label) return { title: san, text: isForced(fens[i]) ? "Tek hamle." : "", score };
    const mine = moves[i].color === color;
    const best = evals[fens[i]].best;
    const text = [];
    const chance = `${mine ? "Kazanma şansın" : "Rakibin kazanma şansı"} ${chanceText(i, scoreAt(i))} → ${chanceText(i, score)}.`;
    if(label === "Muhteşem (!!)") text.push(mine ? "Taş feda ettin ve konumun sağlam." : "Rakip taş feda etti ve konumu sağlam.");
    if(label === "Harika (!)") text.push(`Tek iyi hamle: ikinci seçenekte kazanma şansı ${chanceText(i, evals[fens[i]].second)} olurdu.`);
    if(label === "Kitap") text.push("Bilinen bir açılış hamlesi.");
    if(label === "Kaçan fırsat") text.push(mine ? "Rakibin hatasından yararlanamadın." : "Rakip hatandan yararlanamadı.");
    if(BAD.includes(label)){
        text.push(chance);
        // Only after the game, or it would be a hint.
        const hung = result() && hangingPiece(moves[i]);
        if(hung) text.push(`${PIECES[hung.type].replace(/^./, letter => letter.toLocaleUpperCase("tr"))} (${hung.square}) açıkta.`);
    }
    if(!["Muhteşem (!!)", "Harika (!)", "En iyi", "Kitap"].includes(label) && best !== moves[i].lan) text.push(`En iyisi ${sanOf(fens[i], best)}.`);
    const reply = evals[fens[i + 1]]?.best;
    if(result() && BAD.includes(label) && reply && reply !== "(none)") text.push(mine ? `Rakip ${sanOf(fens[i + 1], reply)} oynar.` : `Sen ${sanOf(fens[i + 1], reply)} oynayabilirsin.`);
    const last = label === "Kitap" && i + 1 === bookMoves && bookMoves < moves.length;
    return { label, title: `${san} ${last ? "son " : ""}${PHRASES[label]}`, text: text.join(" "), score };
}

// Winning chance of the player of moves[i] under a score.
function chanceText(i, score){
    const white = winPercent(score);
    return `%${Math.round(moves[i].color === "w" ? white : 100 - white)}`;
}

function lineComment(){
    const { at, best, explaining, score } = variation;
    const san = figurines(variation.moves[explaining ? at - 1 : 0]?.san ?? "Başlangıç");
    if(!explaining) return { label: "En iyi", title: `${san} en iyi hamle`, text: "Motorun burada oynayacağı hamle.", score };
    const position = new Chess(variation.fens[at]);
    const swing = material(position) - material(new Chess(variation.fens[0]));
    const balance = position.isCheckmate() ? "Mat." : swing ? `Şu ana kadar ${swing > 0 ? "beyaz" : "siyah"} ${Math.abs(swing)} puan kazandı.` : "Taş dengesi aynı.";
    return { title: `Açıklama: ${san}`, text: `${at}/${variation.moves.length}. ${balance}`, score };
}

// A line of engine moves from a position, as far as they are legal.
function playLine(fen, lans){
    const position = new Chess(fen);
    const line = { fens: [fen], moves: [] };
    for(const lan of lans){
        try{
            line.moves.push(position.move(lan));
        }catch{
            break;
        }
        line.fens.push(position.fen());
    }
    return line;
}

// The engine's move instead of the one played (best), or a few moves further (explaining).
// Plays the moves one after the other up to a ply, so nothing is jumped over.
function walkTo(target){
    look(shownPly() + 1);
    sound(moves[shownPly() - 1]);
    if(shownPly() < target) walk = setTimeout(walkTo, 250, target);
}

function showLine(explaining){
    clearTimeout(walk);
    const i = shownPly() - 1;
    const best = variation?.best ?? false;
    const fromBest = best || !explaining;
    const lans = fromBest ? evals[fens[i]].line.slice(0, explaining ? undefined : 1) : [moves[i].lan, ...evals[fens[i + 1]]?.line ?? []].slice(0, 6);
    const score = fromBest ? evals[fens[i]].score : scoreAt(i + 1);
    variation = { ...playLine(fens[i], lans), at: 1, score, best: fromBest, explaining };
    selected = null;
    hint = 0;
    drawings.clear();
    render();
    sound(variation.moves[0]);
    slide(variation.moves[0]);
}

function stepLine(by){
    const old = variation.at;
    variation.at = Math.max(0, Math.min(variation.moves.length, old + by));
    if(variation.at === old) return;
    render();
    const move = variation.moves[Math.max(old, variation.at) - 1];
    if(by > 0) sound(move);
    slide(move, by < 0);
}

function sound(move){
    playSound(move.captured ? "capture" : "move", settings.volume);
}

function mistakes(){
    return moves.flatMap((move, i) => move.color === color && BAD.includes(labelAt(i)) ? [i + 1] : []);
}

// Winning chances over the game, with a dot on the moves worth a look. ply draws the line of the current one.
function drawGraph(svg, ply){
    const white = chances();
    const y = value => (100 - (value ?? 50)).toFixed(1);
    const points = white.map((value, i) => `${i},${y(value)}`);
    const dots = moves.map((move, i) => [...RARE, ...BAD].includes(labelAt(i)) ? `<path class="dot-${ICONS[labelAt(i)]}" d="M${i + 1} ${y(white[i + 1])}h0"/>` : "");
    const now = ply === undefined ? "" : `<path class="now" d="M${ply} 0V100"/>`;
    svg.setAttribute("viewBox", `0 0 ${moves.length} 100`);
    svg.innerHTML = `<polygon points="0,100 ${points.join(" ")} ${moves.length},100"/><path class="middle" d="M0 50H${moves.length}"/>${now}${dots.join("")}`;
}

function renderReview(){
    $("review").hidden = !showEval;
    if(!showEval) return;
    const { label, title, text, score } = comment();
    setBadge($("comment-badge"), label);
    $("comment-title").textContent = title;
    $("comment-text").textContent = text;
    $("comment-score").hidden = !score || !title;
    if(score) $("comment-score").textContent = scoreText(score);
    const over = !!result() && !!moves.length;
    $("graph-box").hidden = $("review-buttons").hidden = !over;
    if(!over) return;
    const ply = shownPly();
    const played = moves[ply - 1];
    const known = !!played && labelAt(ply - 1) !== undefined;
    const explaining = !!variation?.explaining;
    $("explain").hidden = explaining || !known;
    $("show-best").hidden = !!variation || !known || ["En iyi", "Harika (!)", "Muhteşem (!!)", "Kitap"].includes(labelAt(ply - 1)) || evals[fens[ply - 1]].best === played.lan;
    $("line-back").hidden = $("line-next").hidden = !explaining;
    $("resume-review").hidden = !variation;
    $("resume-review").textContent = explaining ? "Anladım" : "Devam";
    $("next-move").hidden = !!variation;
    $("next-move").textContent = view === null ? "Özet" : "İleri";
    if(explaining){
        $("line-back").disabled = variation.at === 0;
        $("line-next").disabled = variation.at === variation.moves.length;
    }
    drawGraph($("graph"), ply);
    $("graph-ply").max = moves.length;
    $("graph-ply").value = ply;
    $("graph-ply").setAttribute("aria-valuetext", ply ? $("comment").textContent : "Başlangıç");
}

// --- online ---

function joinGame(id){
    online?.connection.close();
    mainLine = null;
    const token = playerToken();
    bot.clear();
    analysts.forEach(analyst => analyst.engine.clear());
    showEval = false;
    game = new Chess();
    online = { id, connected: false, pending: null };
    online.connection = connect(id, token, receive, connected => {
        if(!online || online.connected === connected) return;
        online.connected = connected;
        renderPanel();
    });
    history.replaceState(null, "", `/?oyun=${id}`);
    changed();
}

// Back to the game against the bot.
function leaveGame(){
    online.connection.close();
    online = null;
    showEval = false;
    game = new Chess();
    history.replaceState(null, "", "/");
    timer = null;
    restore();
    changed();
}

function receive(message){
    if(message.type === "invite") return showInvited("Oyun daveti", `${timeText(message)}, ${COLORS[message.color]} taşlarla oynayacaksın.`, true);
    if(message.type !== "state"){
        forgetGame();
        leaveGame();
        return showInvited(message.type === "full" ? "Bu oyun dolu" : "Oyun bulunamadı", message.type === "full" ? "İki oyuncu da oyuna girmiş." : "Link yanlış ya da süresi dolmuş.", false);
    }
    const fresh = online.game !== message.game; // just joined, or a rematch
    const finished = !fresh && message.result && !online.result;
    Object.assign(online, message, { at: performance.now() });
    if(message.result) forgetGame();
    else if(message.started) rememberGame(online.id);
    if(fresh){
        color = message.color;
        showEval = false;
        online.pending = online.offeredAt = online.flagged = null;
        $("result").close();
        $("setup").close();
    }
    if(message.started){
        $("waiting").close();
        $("invited").close();
    }else if(!$("waiting").open) showWaiting();

    const { pending } = online;
    if(pending && !message.result && message.moves.length === pending.ply && !message.refused){
        if(message.joined) online.connection.send(pending); // it got lost with the old connection
        return renderPanel();
    }
    online.pending = null;
    const known = moves.map(move => move.lan).join(" ");
    const next = message.moves.at(-1);
    if(!fresh && next && known === message.moves.slice(0, -1).join(" ")) opponentMoved(game.move(next));
    else if(fresh || known !== message.moves.join(" ")){
        const queue = fresh || message.refused ? [] : premoves; // more than one move arrived, e.g. after reconnecting
        game = new Chess();
        for(const move of message.moves) game.move(move);
        changed();
        playPremove(queue);
    }else render();
    if(finished) ended();
    if(message.result) evaluateAll();
}

// The running game, so that opening the site without its link leads back to it.
function rememberGame(id){
    try{
        localStorage.setItem("online", id);
    }catch{
        // Only the link leads back then.
    }
}

function forgetGame(){
    try{
        localStorage.removeItem("online");
    }catch{}
}

function canRematch(){
    return online.connected && online.rematch !== color;
}

// Can the win be claimed because the opponent is gone?
function canClaim(){
    return online.connected && typeof online.claimIn === "number" && performance.now() - online.at >= online.claimIn;
}

function sendMove(message){
    online.clocks[color] = clockOf(color) + (online.running ? online.increment * 1000 : 0);
    online.at = performance.now();
    online.running = online.minutes > 0 && moves.length >= 1;
    online.pending = message;
    online.connection.send(message);
}

// Milliseconds left; counts on between two messages from the server.
function clockOf(side){
    if(!online) return Math.max(0, timer.left[side] - (timerRunning() && game.turn() === side ? performance.now() - turnStart : 0));
    const ticking = online.running && !online.result && game.turn() === side;
    return Math.max(0, online.clocks[side] - (ticking ? performance.now() - online.at : 0));
}

function renderClocks(){
    for(const [id, side] of [["you-clock", color], ["bot-clock", color === "w" ? "b" : "w"]]){
        const clock = $(id);
        clock.hidden = online ? !online.clocks || !online.minutes : !timer;
        if(clock.hidden) continue;
        const left = clockOf(side);
        const text = clockText(left);
        if(clock.textContent !== text) clock.textContent = text;
        const running = online ? online.running && !online.result : timerRunning();
        clock.classList.toggle("active", running && game.turn() === side);
        clock.classList.toggle("low", left < 20000);
        if(!online){
            if(left === 0 && running && game.turn() === side) return flag();
        }else if(left === 0 && !online.result && online.flagged !== moves.length){
            // The server ends the game by itself; asking makes sure it does so right away.
            online.flagged = moves.length;
            online.connection.send({ type: "flag" });
        }
    }
    if(online && isPlayingOnline()) $("claim").hidden = !canClaim();
}

function timeText({ minutes, increment }){
    return minutes ? `${minutes}+${increment} ${TIMES[`${minutes}+${increment}`] ?? ""}`.trim() : "Süresiz";
}

function rematchText(){
    if(!online.rematch) return "Rövanş";
    return online.rematch === color ? "Rövanş istendi" : "Rövanşı kabul et";
}

// On a computer a copied link is more useful than a share window.
const canShare = !!navigator.share && matchMedia("(pointer: coarse)").matches;

function showWaiting(){
    $("waiting-text").textContent = `${timeText(online)}, sen ${COLORS[online.color]}. Linki arkadaşına gönder, açınca oyun başlar.`;
    $("link").value = location.href;
    $("share").textContent = canShare ? "Linki paylaş" : "Linki kopyala";
    $("waiting").showModal();
}

function showInvited(title, text, playable, onAccept = () => online?.connection.send({ type: "accept" })){
    $("accept").onclick = onAccept;
    $("invited-title").textContent = title;
    $("invited-text").textContent = text;
    $("accept").hidden = !playable;
    $("invited-cancel").textContent = playable ? "Vazgeç" : "Tamam";
    if(!$("invited").open) $("invited").showModal();
}

function onlineStatus(){
    if(!online.connected) return online.clocks ? "Bağlantı koptu" : "Bağlanılıyor…";
    if(!online.started) return "Rakip bekleniyor";
    if(online.draw) return online.draw === color ? "Beraberlik teklif edildi" : "Beraberlik teklifi var";
    return game.turn() === color ? "Sıra sende" : "Sıra rakipte";
}

// --- panel ---

function statusText(){
    if((botFailed || analysisFailed()) && !isPlayingOnline()) return "Motor yüklenemedi, sayfayı yenile";
    if(online && !online.connected && !result()) return onlineStatus();
    if(variation) return "Motorun hattı";
    if(view !== null && !hint) return canMove() ? "Buradan oyna" : "Eski konum";
    if(result() && view === null) return ending().join(" · ");
    if(online) return onlineStatus();
    if(hint) return hintSquares().length ? `İpucu: ${hintSquares().join(" → ")}` : "İpucu hesaplanıyor…";
    return game.turn() === color ? "Sıra sende" : "Stockfish düşünüyor…";
}

function renderCaptures(){
    const ply = shownPly();
    const lead = material(new Chess(fens[ply]));
    for(const [id, side] of [["you", color], ["bot", color === "w" ? "b" : "w"]]){
        const taken = moves.slice(0, ply).filter(move => move.captured && move.color === side).map(move => move.captured);
        const ahead = side === "w" ? lead : -lead;
        // \uFE0E: text style, some phones draw the pawn as an emoji otherwise.
        $(id + "-taken").textContent = Object.keys(CAPTURED).flatMap(type => taken.filter(t => t === type)).map(type => CAPTURED[type] + "\uFE0E").join("");
        $(id + "-lead").textContent = ahead > 0 ? `+${ahead}` : "";
    }
}

function renderPanel(){
    const ply = shownPly();
    $("status").textContent = statusText();
    $("status").classList.toggle("bad", !!online && !online.connected && !result());
    $("you").classList.toggle("old", view !== null);
    $("jump").hidden = view === null && !result();
    $("jump").textContent = view === null ? "Sonuç" : "Sona dön";
    $("main-line").hidden = !mainLine || !!online || view !== null;
    $("bot-name").textContent = opponentName();
    $("bot-level").textContent = !online ? `seviye ${level} · ${LEVELS[level].name}` : online.started && !online.present[color === "w" ? "b" : "w"] ? "bağlı değil" : "";
    renderTools();
    renderClocks();
    renderReview();
    renderResult();
    renderCaptures();
    document.title = isPlayingOnline() && online.started && game.turn() === color ? "Sıra sende · Satranç" : "Satranç";
    $("undo").disabled = view !== null || !undoCount(moves.length, game.turn(), color);
    $("hint").disabled = !canMove();
    $("first").disabled = !variation && ply === 0;
    $("back").disabled = variation ? variation.at === 0 : ply === 0;
    $("last").disabled = !variation && view === null;
    $("forward").disabled = variation ? variation.at === variation.moves.length : view === null;
    $("bar").hidden = !showEval;
    $("bar").classList.toggle("flipped", color === "b");
    $("show-eval").ariaPressed = showEval;
    renderScore(variation?.score ?? scoreAt(ply) ?? (live.fen === fens[ply] ? live.score : undefined));
    renderMoves();
}

// Which buttons there are depends on the opponent and on whether the game is over.
function renderTools(){
    const playing = isPlayingOnline();
    const offered = playing && online.draw && online.draw !== color;
    // A review has its own buttons, and the analysis is what it is about.
    const reviewing = showEval && !!result() && moves.length > 0;
    $("undo").hidden = $("hint").hidden = !!online || reviewing;
    $("show-eval").hidden = playing || reviewing;
    $("tools").hidden = !online && reviewing; // online, "Rövanş" stays
    // No way out of a normal game, but nobody may get stuck in one that can't go on.
    $("new").hidden = playing && online.connected && !!online.started && online.minutes > 0 && online.present[color === "w" ? "b" : "w"];
    if(!playing) $("claim").hidden = true;
    $("resign").hidden = $("draw").hidden = !playing;
    $("decline").hidden = !offered;
    $("rematch").hidden = !online || playing;
    if(!online) return;
    const connected = online.connected && !!online.started;
    $("resign").disabled = $("resign-yes").disabled = $("decline").disabled = !connected;
    $("resign").lastChild.textContent = moves.length < 2 ? "İptal et" : "Pes et";
    $("draw").disabled = !connected || online.draw === color || (!offered && online.offeredAt === moves.length);
    $("draw").lastChild.textContent = offered ? "Kabul et" : online.draw === color ? "Teklif edildi" : "Beraberlik";
    $("draw").classList.toggle("offered", !!offered);
    $("rematch").lastChild.textContent = rematchText();
    $("rematch").disabled = !canRematch();
    $("rematch").classList.toggle("offered", !!online.rematch && online.rematch !== color);
}

// Without a score yet, the previous one stays, dimmed.
function renderScore(score){
    const output = $("score");
    output.classList.toggle("stale", !score);
    if(!score) return;
    const white = winPercent(score);
    $("bar").style.setProperty("--white", white + "%");
    // At the end of whoever is ahead, so the sign isn't needed.
    output.title = scoreText(score);
    output.textContent = score.over === "1/2-1/2" ? "½" : output.title.replace(/^[+-]/, "");
    output.classList.toggle("black", white < 50);
}

function renderMoves(){
    const ply = shownPly();
    const list = $("moves");
    const rebuild = moves !== listMoves;
    if(rebuild){
        listMoves = moves;
        list.replaceChildren(...moveRows());
    }
    // Marks change in place: evaluations arrive while the user is scrolling and clicking here.
    let widened = false;
    list.querySelectorAll("button").forEach((button, i) => {
        const label = showEval ? labelAt(i) : undefined;
        if(button.lastChild.title !== (label ?? "")) widened = true;
        button.title = label ?? "";
        button.dataset.label = ICONS[label] ?? "";
        setBadge(button.lastChild, label);
        button.ariaCurrent = i + 1 === ply ? "true" : null;
    });
    if(!rebuild && ply === listPly && !widened) return;
    const moved = rebuild || ply !== listPly;
    listPly = ply;
    // Scrolls the list only; scrollIntoView would move the whole page on phones.
    const current = list.querySelector("[aria-current]");
    if(!current) return list.scrollTop = list.scrollLeft = 0;
    const box = list.getBoundingClientRect();
    const { top, bottom } = current.getBoundingClientRect();
    if(moved && top < box.top) list.scrollTop -= box.top - top;
    if(moved && bottom > box.bottom) list.scrollTop += bottom - box.bottom;
    // On phones the list is one line: the move goes to the middle.
    const { left, right } = current.getBoundingClientRect();
    list.scrollLeft += (left + right - box.left - box.right) / 2;
}

function moveRows(){
    const rows = [];
    moves.forEach((move, i) => {
        if(move.color === "w" || i === 0){
            const li = document.createElement("li");
            li.value = Number(move.before.split(" ")[5]);
            const number = document.createElement("span");
            number.textContent = li.value + ".";
            li.append(number);
            if(move.color === "b") li.append(document.createElement("i")); // keeps black in its column
            rows.push(li);
        }
        const button = document.createElement("button");
        button.dataset.ply = i + 1;
        button.append(figurines(move.san), document.createElement("b"));
        rows.at(-1).append(button);
    });
    return rows;
}

// --- controls ---

async function copy(text){
    try{
        await navigator.clipboard.writeText(text);
        $("message").textContent = "Kopyalandı.";
    }catch{
        $("message").textContent = "Kopyalanamadı.";
    }
}

$("undo").onclick = takeBack;
$("hint").onclick = showHint;
$("first").onclick = () => look(0);
$("last").onclick = () => look(moves.length);
// While a line of the engine is shown, the arrows go through it.
$("back").onclick = () => variation ? stepLine(-1) : look(shownPly() - 1);
$("forward").onclick = () => variation ? stepLine(1) : look(shownPly() + 1);
$("moves").onclick = event => {
    const button = event.target.closest("button");
    if(button) look(Number(button.dataset.ply));
};
document.addEventListener("keydown", event => {
    if(document.querySelector("dialog[open]") || event.target === $("graph-ply")) return;
    if(event.key === "ArrowLeft") $("back").click();
    if(event.key === "ArrowRight") $("forward").click();
    if(event.key === "Home") $("first").click();
    if(event.key === "End") $("last").click();
});
// Keeps the current move visible when the list changes size, e.g. when a phone is turned.
window.addEventListener("resize", () => {
    listPly = null;
    renderMoves();
});
$("main-line").onclick = () => {
    game = new Chess();
    const { pgn: original, ply } = mainLine;
    game.loadPgn(original);
    timer = mainLine.timer ?? null;
    turnStart = performance.now();
    mainLine = null;
    changed();
    look(ply); // back to where the user left it
};
// Scrolling goes through the moves: down is forward. Touchpads send many small steps, a wheel sends big ones.
let scrolled = 0;
for(const id of ["play", "graph-box"]){
    $(id).addEventListener("wheel", event => {
        if(event.ctrlKey || !event.deltaY) return; // ctrl zooms the page
        event.preventDefault();
        if(scrolled * event.deltaY < 0) scrolled = 0;
        scrolled += event.deltaMode ? Math.sign(event.deltaY) * 100 : event.deltaY;
        if(Math.abs(scrolled) < 80) return;
        $(scrolled > 0 ? "forward" : "back").click();
        scrolled = 0;
    }, { passive: false });
}
$("jump").onclick = () => view === null ? showResult() : look(moves.length);
$("show-eval").onclick = () => {
    showEval = !showEval;
    listPly = variation = null;
    save();
    render();
};
$("new").onclick = () => {
    const { elements } = $("setup-form");
    elements.opponent.value = online ? "friend" : "bot";
    elements.color.value = online ? "random" : botColor();
    elements.clock.value = online ? "0+0" : timerValue();
    $("bot-time").open = false;
    elements.level.value = level;
    elements.time.value = online ? `${online.minutes}+${online.increment}` : "5+3";
    $("text").value = "";
    $("paste").open = false;
    $("setup-error").textContent = "";
    renderSetup();
    $("setup").showModal();
};
// The fields that fit the chosen opponent.
function renderSetup(){
    const friend = $("setup-form").elements.opponent.value === "friend";
    $("levels").hidden = $("paste").hidden = $("bot-time").hidden = friend;
    const time = $("setup-form").elements.clock.value;
    $("bot-time").firstElementChild.textContent = time === "0+0" ? "Süreli oyna" : `Süreli oyna · ${time}`;
    $("times").hidden = !friend;
    $("start").textContent = friend ? "Link oluştur" : "Başla";
    // A game against a friend leaves the saved one alone.
    $("setup-warning").hidden = friend || !(online ? hasSavedGame() : mainLine || moves.length && !game.isGameOver());
    $("resume").hidden = !online || !hasSavedGame();
}
// "Rastgele" stays chosen until it is changed.
function botColor(){
    try{
        if(localStorage.getItem("randomColor")) return "random";
    }catch{}
    return color;
}
$("setup-form").onchange = event => {
    if(event.target.name === "clock") return renderSetup();
    if(event.target.name !== "opponent") return;
    $("setup-error").textContent = "";
    $("setup-form").elements.color.value = event.target.value === "friend" ? "random" : botColor();
    renderSetup();
};
$("result-again").onclick = () => {
    if(online) return askRematch();
    $("result").close();
    if(mainLine) return $("new").click(); // asks first: the original game would be gone
    game = new Chess();
    timer = newTimer(timerValue());
    changed();
};
$("result-new").onclick = () => {
    $("result").close();
    $("new").click();
};
$("result-review").onclick = () => review(1);
$("graph-ply").oninput = event => look(Number(event.target.value));
$("next-move").onclick = () => view === null ? showResult() : walkTo(nextKeyPly(moves.map((move, i) => labelAt(i)), view, bookMoves));
$("show-best").onclick = () => showLine(false);
$("explain").onclick = () => showLine(true);
$("line-back").onclick = () => stepLine(-1);
$("line-next").onclick = () => stepLine(1);
$("resume-review").onclick = () => {
    variation = null;
    render();
};
function askRematch(){
    online.connection.send({ type: "rematch" });
}
$("rematch").onclick = askRematch;
$("resume").onclick = () => {
    $("setup").close();
    leaveGame();
};
$("claim").onclick = () => online.connection.send({ type: "claim" });
$("resign").onclick = () => moves.length < 2 ? online.connection.send({ type: "abort" }) : $("confirm").showModal();
$("resign-yes").onclick = () => online?.connection.send({ type: "resign" });
$("draw").onclick = () => {
    online.offeredAt = moves.length;
    online.connection.send({ type: "draw" });
};
$("decline").onclick = () => online.connection.send({ type: "decline" });
$("link").onfocus = () => $("link").select();
$("share").onclick = async () => {
    try{
        if(canShare) await navigator.share({ title: "Satranç", text: "Satranç oynayalım", url: $("link").value });
        else{
            await navigator.clipboard.writeText($("link").value);
            $("share").textContent = "Kopyalandı";
        }
    }catch{
        if(!canShare) $("share").textContent = "Kopyalanamadı";
        $("link").focus(); // not allowed, or closed: the link can still be copied by hand
    }
};
$("waiting-cancel").onclick = $("waiting").oncancel = () => {
    $("waiting").close();
    online.connection.send({ type: "cancel" }); // or a friend could still join a game without anyone in it
    leaveGame();
};
$("invited-cancel").onclick = $("invited").oncancel = () => {
    $("invited").close();
    if(online) leaveGame();
    else forgetGame();
};
$("menu").onclick = () => {
    const { elements } = $("settings-form");
    for(const [name, value] of Object.entries(settings)){
        if(typeof value === "boolean") elements[name].checked = value;
        else elements[name].value = value;
    }
    $("message").textContent = "";
    $("settings").showModal();
};
$("settings-form").onchange = event => {
    const { elements } = $("settings-form");
    for(const [name, value] of Object.entries(settings)){
        settings[name] = typeof value === "boolean" ? elements[name].checked : elements[name].value;
    }
    settings.volume = Number(settings.volume);
    if(event.target.name === "volume") playSound("move", settings.volume);
    applySettings();
    render();
    try{
        localStorage.setItem("settings", JSON.stringify(settings));
    }catch{
        // Not saved, still applied.
    }
};
$("cancel").onclick = () => $("setup").close();
$("setup-form").onsubmit = async event => {
    event.preventDefault();
    const { elements } = $("setup-form");
    const text = $("text").value;
    if(elements.opponent.value === "friend"){
        const [minutes, increment] = elements.time.value.split("+").map(Number);
        $("start").disabled = true;
        $("setup-error").textContent = "";
        try{
            const id = await createGame({ minutes, increment, color: elements.color.value, token: playerToken() });
            if($("setup").open) joinGame(id); // else cancelled meanwhile
            $("setup").close();
        }catch(error){
            $("setup-error").textContent = error.message === "429" ? "Çok fazla oyun açtın, bir dakika bekle." : "Oyun açılamadı, internetini kontrol et.";
        }
        $("start").disabled = false;
        return;
    }
    let started;
    try{
        started = text.trim() ? parseGame(text) : new Chess();
    }catch{
        $("setup-error").textContent = "Bu geçerli bir PGN ya da FEN değil.";
        return;
    }
    if(online) leaveGame();
    game = started;
    mainLine = null;
    color = elements.color.value === "random" ? (Math.random() < .5 ? "w" : "b") : elements.color.value;
    level = Number(elements.level.value);
    timer = newTimer(elements.clock.value);
    try{
        localStorage.setItem("randomColor", elements.color.value === "random" ? "1" : "");
    }catch{}
    $("text").value = "";
    $("setup").close();
    changed();
};
$("copy-pgn").onclick = () => copy(exportPgn(game, color, online ? "Rakip" : `Stockfish 19 (seviye ${level})`, result()));
$("copy-fen").onclick = () => copy(fens[shownPly()]);

for(let i = 0; i < 64; i++){
    const button = document.createElement("button");
    const img = document.createElement("img");
    img.alt = "";
    button.append(img, document.createElement("b"));
    $("board").append(button);
}
for(const n of Object.keys(LEVELS)){
    const label = document.createElement("label");
    const input = document.createElement("input");
    Object.assign(input, { type: "radio", name: "level", value: n });
    const name = document.createElement("small");
    name.textContent = LEVELS[n].name;
    label.append(input, n, name);
    $("levels").append(label);
}
for(const [list, field] of [["times", "time"], ["clocks", "clock"]]) for(const [time, name] of Object.entries(TIMES)){
    const label = document.createElement("label");
    const input = document.createElement("input");
    Object.assign(input, { type: "radio", name: field, value: time });
    const small = document.createElement("small");
    small.textContent = name;
    label.append(input, ...(time === "0+0" ? ["∞"] : [time]), small);
    $(list).append(label);
}
setInterval(renderClocks, 100);
document.addEventListener("visibilitychange", () => save()); // a closed page pauses the clock
restoreSettings();
applySettings();
const invitation = new URLSearchParams(location.search).get("oyun");
const isGameId = id => /^[a-z0-9]{10}$/.test(id);
try{
    evals = JSON.parse(localStorage.getItem("evals")) ?? {};
}catch{
    // Unreadable: evaluate again.
}
const lookedAt = restore();
if(isGameId(invitation)) joinGame(invitation);
else{
    changed();
    if(Number.isInteger(lookedAt)) look(lookedAt, false);
    let running = null;
    try{
        running = localStorage.getItem("online");
    }catch{}
    if(isGameId(running)) showInvited("Devam eden oyunun var", "Arkadaşınla başladığın oyun bitmedi.", true, () => {
        $("invited").close();
        joinGame(running);
    });
}

// Without the book the page still works, opening moves just get the usual labels.
fetch("/book.bin").then(response => response.ok ? response.arrayBuffer() : Promise.reject()).then(data => {
    book = new Set(new Uint32Array(data));
    bookMoves = bookLength(fens, book);
    render();
}).catch(() => {});
