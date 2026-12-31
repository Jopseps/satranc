import { Chess } from "./vendor/chess.js";
import { createEngine } from "./engine.js";
import { playSound } from "./sound.js";
import { LEVELS, arrowPoints, bookLength, exportPgn, finalScore, material, moveLabel, parseGame, scoreText, towards, undoCount, winPercent } from "./logic.js";

const $ = id => document.getElementById(id);
const PIECES = { p: "piyon", n: "at", b: "fil", r: "kale", q: "vezir", k: "şah" };
const COLORS = { w: "beyaz", b: "siyah" };
// Label -> icon in index.html and colour in style.css.
const ICONS = {
    "En iyi": "best",
    "Çok iyi": "excellent",
    "İyi": "good",
    "Kitap": "book",
    "Kusurlu (?!)": "inaccuracy",
    "Hata (?)": "mistake",
    "Büyük hata (??)": "blunder",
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
const settings = { board: BOARDS[0], theme: "", volume: .8, badges: true, targets: true, coordinates: true, animation: true };
let evals = {}; // FEN -> { score, best }. Keyed by position, so a late result is never wrong.
let view = null; // ply being looked at, null = the live position
let selected = null;
let hint = 0; // 1 shows the piece to move, 2 also its target
let drag = null; // { square, img, x, y, moved }
let drawings = new Set(); // drawn with the right button: "e2e4" is an arrow, "e4e4" a marked square
let drawing = null; // { from, to } while the right button is down
let analysing = null; // FEN the analyst is working on
const failedEngines = new Set();
let live = {}; // { fen, score } of the analysis that is still running
let listMoves = null; // moves and ply the move list was last drawn for
let listPly = null;

// Two engines, so evaluations don't wait for the bot to finish thinking.
const [bot, analyst] = ["bot", "analyst"].map(name => createEngine(new Worker("/vendor/stockfish-19-lite-single.js"), failed => {
    if(failed) failedEngines.add(name);
    else failedEngines.delete(name);
    renderPanel();
}));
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

function canMove(){
    return view === null && game.turn() === color && !game.isGameOver();
}

function save(){
    const kept = {};
    for(const fen of fens){
        if(evals[fen]) kept[fen] = evals[fen];
    }
    try{
        localStorage.setItem("game", JSON.stringify({ pgn, color, level, showEval, evals: kept }));
    }catch{
        // Storage is full or blocked: the game still works, it just won't survive a reload.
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
        showEval = saved.showEval === true;
        evals = saved.evals ?? {};
    }catch{
        // Unreadable save: start a new game.
    }
}

// Call after every change to the game.
function changed(){
    view = selected = null;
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
    if(game.turn() === color || game.isGameOver()) return;
    const fen = game.fen();
    const thinking = bot.play(game, LEVELS[level]);
    // With Analiz on, the user's move gets its label before the bot answers.
    while(showEval && moves.length && game.fen() === fen && labelAt(moves.length - 1) === undefined && !failedEngines.has("analyst")) await wait(30);
    await wait(BOT_DELAY);
    const result = await thinking;
    // Taken back or replaced while the bot was thinking.
    if(!result || game.fen() !== fen || game.turn() === color) return;
    const legal = game.moves();
    const move = game.move(Math.random() < LEVELS[level].random ? legal[Math.floor(Math.random() * legal.length)] : result.best);
    $("said").textContent = `Stockfish: ${PIECES[move.piece]} ${move.from} ${move.to}`;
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
}

// Sound and result window, for real moves only, not for loading a finished game.
function moved(move){
    const over = game.isGameOver();
    playSound(move.captured ? "capture" : "move", settings.volume);
    if(over) playSound("end", settings.volume, .25);
    if(!over) return;
    setTimeout(showResultWhenFree, 900, game.fen()); // first let the user see the final position
}

function showResultWhenFree(fen){
    if(game.fen() !== fen) return;
    if(document.querySelector("dialog[open]")) setTimeout(showResultWhenFree, 300, fen);
    else showResult();
}

function showResult(){
    $("result").showModal();
    renderResult();
}

// The next position to evaluate: the one on screen first, then newest to oldest.
function nextFen(){
    const needed = (game.isGameOver() ? fens.slice(0, -1) : fens).filter(fen => !evals[fen]);
    const shown = fens[shownPly()];
    return needed.includes(shown) ? shown : needed.at(-1);
}

// Runs even when Analiz is off, so turning it on, hints and the result window don't have to wait.
async function evaluateAll(){
    if(analysing){
        // The position on screen shouldn't wait for an older one, which gets its turn again later.
        if(nextFen() === fens[shownPly()] && nextFen() !== analysing) analyst.clear();
        return;
    }
    while(analysing = nextFen()){
        const fen = analysing;
        const result = await analyst.analyse(fen, score => {
            live = { fen, score };
            if(fen === fens[shownPly()]) renderScore(score);
        });
        if(!result) continue; // cleared
        evals[fen] = result;
        save();
        render();
    }
}

// The hinted squares, as many as asked for. Empty while the position is still being evaluated.
function hintSquares(){
    const best = evals[game.fen()]?.best;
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
    for(const move of undone) game.undo();
    changed();
    for(const move of undone) slide(move, true);
}

function look(ply){
    const old = shownPly();
    view = ply >= moves.length ? null : Math.max(0, ply);
    selected = null;
    hint = 0;
    drawings.clear();
    render();
    evaluateAll();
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

async function tryMove(from, to, dragged = false){
    selected = null;
    if(!canMove()) return render(); // went back to an old move during a drag
    const move = game.moves({ verbose: true, square: from }).find(move => move.to === to);
    if(!move) return render();
    const promotion = move.promotion && await choosePromotion();
    if(move.promotion && !promotion) return render();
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
    return game.get(square)?.color === color;
}

function tap(square){
    if(!canMove()) return;
    if(selected && selected !== square && !isOwn(square)) return tryMove(selected, square);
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
    drag.img.classList.remove("dragged");
    drag.img.style.transform = "";
    drag = null;
}

$("board").addEventListener("click", event => {
    const square = event.target.closest("button")?.dataset.square;
    if(square) tap(square);
});
$("board").addEventListener("contextmenu", event => event.preventDefault());
$("board").addEventListener("pointerdown", event => {
    const square = event.target.closest("button")?.dataset.square;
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
    if(drag || event.button !== 0 || !button || !canMove() || !isOwn(button.dataset.square)) return;
    drag = { square: button.dataset.square, img: button.firstChild, x: event.clientX, y: event.clientY, moved: false };
});
document.addEventListener("pointermove", event => {
    if(!drag) return;
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if(!drag.moved){
        if(Math.hypot(x, y) < 5) return;
        drag.moved = true;
        drag.img.classList.add("dragged");
        selected = drag.square;
        render();
    }
    drag.img.style.transform = `translate(${x}px, ${y}px)`;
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
    return ply === moves.length && game.isGameOver() ? finalScore(game) : evals[fens[ply]]?.score;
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
    const label = isForced(fens[i]) ? "" : moveLabel(moves[i], before, after);
    // Even named openings contain blunders, those keep their mark.
    return i < bookMoves && label !== "Hata (?)" && label !== "Büyük hata (??)" ? "Kitap" : label;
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
    const shown = new Chess(fens[ply]);
    const last = moves[ply - 1];
    const targets = selected ? game.moves({ verbose: true, square: selected }).map(move => move.to) : [];
    const hinted = hintSquares();
    const labels = badges(shown);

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
            dark: (file + rank) % 2 === 1,
            last: square === last?.from || square === last?.to,
            check: piece?.type === "k" && piece.color === shown.turn() && shown.inCheck(),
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
    const hinted = hintSquares();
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
    if(game.isCheckmate()) return [game.turn() === color ? "Kaybettin" : "Kazandın!", "Mat"];
    if(game.isStalemate()) return ["Berabere", "Pat"];
    if(game.isThreefoldRepetition()) return ["Berabere", "Tekrar"];
    if(game.isInsufficientMaterial()) return ["Berabere", "Yetersiz taş"];
    return ["Berabere", "50 hamle"];
}

function renderResult(){
    if(!$("result").open) return;
    const labels = moves.map((move, i) => labelAt(i));
    const done = labels.filter(label => label !== undefined).length;
    [$("result-title").textContent, $("result-reason").textContent] = ending();
    $("result-progress").hidden = done === moves.length;
    $("result-progress").textContent = failedEngines.size ? "Motor yüklenemedi, hamleler incelenemedi." : `Hamleler inceleniyor… ${done}/${moves.length}`;
    $("result-table").hidden = done < moves.length;
    $("result-rows").replaceChildren(...Object.keys(ICONS).map(label => {
        const row = document.createElement("tr");
        const count = side => labels.filter((l, i) => l === label && (moves[i].color === color) === side).length;
        const head = document.createElement("th");
        head.scope = "row";
        const b = document.createElement("b");
        setBadge(b, label);
        head.append(b, label.replace(/ \(.*/, ""));
        row.append(head);
        row.insertCell().textContent = count(true);
        row.insertCell().textContent = count(false);
        return row;
    }));
}

function statusText(){
    if(failedEngines.size) return "Motor yüklenemedi, sayfayı yenile";
    if(view !== null) return "Eski konum";
    if(game.isGameOver()) return ending().join(" · ");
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
    $("you").classList.toggle("old", view !== null);
    $("jump").hidden = view === null && !game.isGameOver();
    $("jump").textContent = view === null ? "Sonuç" : "Sona dön";
    $("bot-level").textContent = `seviye ${level} · ${LEVELS[level].name}`;
    renderResult();
    renderCaptures();
    $("undo").disabled = view !== null || !undoCount(moves.length, game.turn(), color);
    $("hint").disabled = !canMove();
    $("first").disabled = $("back").disabled = ply === 0;
    $("last").disabled = $("forward").disabled = view === null;
    $("bar").hidden = !showEval;
    $("bar").classList.toggle("flipped", color === "b");
    $("show-eval").ariaPressed = showEval;
    renderScore(scoreAt(ply) ?? (live.fen === fens[ply] ? live.score : undefined));
    renderMoves();
}

// Without a score yet, the previous one stays, dimmed.
function renderScore(score){
    const output = $("score");
    output.classList.toggle("stale", !score);
    if(!score) return;
    const white = winPercent(score);
    $("fill").style.height = white + "%";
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
    list.querySelectorAll("button").forEach((button, i) => {
        const label = showEval ? labelAt(i) : undefined;
        button.title = label ?? "";
        setBadge(button.lastChild, label);
        button.ariaCurrent = i + 1 === ply ? "true" : null;
    });
    if(!rebuild && ply === listPly) return;
    listPly = ply;
    // Scrolls the list only; scrollIntoView would move the whole page on phones.
    const current = list.querySelector("[aria-current]");
    if(!current) return list.scrollTop = 0;
    const box = list.getBoundingClientRect();
    const { top, bottom } = current.getBoundingClientRect();
    if(top < box.top) list.scrollTop -= box.top - top;
    if(bottom > box.bottom) list.scrollTop += bottom - box.bottom;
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
        button.append(move.san.replace(/[KQRBN]/g, letter => FIGURINES[letter]), document.createElement("b"));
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
$("back").onclick = () => look(shownPly() - 1);
$("forward").onclick = () => look(shownPly() + 1);
$("moves").onclick = event => {
    const button = event.target.closest("button");
    if(button) look(Number(button.dataset.ply));
};
document.addEventListener("keydown", event => {
    if(document.querySelector("dialog[open]")) return;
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
$("jump").onclick = () => view === null ? showResult() : look(moves.length);
$("show-eval").onclick = () => {
    showEval = !showEval;
    save();
    render();
};
$("new").onclick = () => {
    const { elements } = $("setup-form");
    elements.color.value = color;
    elements.level.value = level;
    $("text").value = "";
    $("paste").open = false;
    $("setup-error").textContent = "";
    $("setup-warning").hidden = !moves.length || game.isGameOver();
    $("setup").showModal();
};
$("result-again").onclick = () => {
    $("result").close();
    game = new Chess();
    changed();
};
$("result-new").onclick = () => {
    $("result").close();
    $("new").click();
};
$("result-review").onclick = () => {
    $("result").close();
    if(!showEval) $("show-eval").click();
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
$("setup-form").onsubmit = event => {
    event.preventDefault();
    const { elements } = $("setup-form");
    const text = $("text").value;
    try{
        game = text.trim() ? parseGame(text) : new Chess();
    }catch{
        $("setup-error").textContent = "Bu geçerli bir PGN ya da FEN değil.";
        return;
    }
    color = elements.color.value;
    level = Number(elements.level.value);
    $("text").value = "";
    $("setup").close();
    changed();
};
$("copy-pgn").onclick = () => copy(exportPgn(game, color, level));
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
restoreSettings();
restore();
applySettings();
changed();

// Without the book the page still works, opening moves just get the usual labels.
fetch("/book.bin").then(response => response.ok ? response.arrayBuffer() : Promise.reject()).then(data => {
    book = new Set(new Uint32Array(data));
    bookMoves = bookLength(fens, book);
    render();
}).catch(() => {});
