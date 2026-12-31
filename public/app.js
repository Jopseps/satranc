import { Chess } from "./vendor/chess.js";
import { createEngine } from "./engine.js";
import { LEVELS, finalScore, moveLabel, parseGame, scoreText, undoCount, winPercent } from "./logic.js";

const $ = id => document.getElementById(id);
const PIECES = { p: "piyon", n: "at", b: "fil", r: "kale", q: "vezir", k: "şah" };
const COLORS = { w: "beyaz", b: "siyah" };
const FIGURINES = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘" };

let game = new Chess();
let color = "w";
let level = 3;
let evals = {}; // FEN -> { score, best }. Keyed by position, so a late result is never wrong.
let view = null; // ply being looked at, null = the live position
let selected = null;
let hint = null; // { best, step }
let drag = null; // { square, img, x, y, moved }
let evaluating = false;

const worker = new Worker("/vendor/stockfish-19-lite-single.js");
worker.onerror = () => $("message").textContent = "Satranç motoru çalışmadı, sayfayı yenile.";
const engine = createEngine(worker);

// --- state ---

function positions(moves){
    return [moves[0]?.before ?? game.fen(), ...moves.map(move => move.after)];
}

function canMove(){
    return view === null && game.turn() === color && !game.isGameOver();
}

function save(){
    const kept = {};
    for(const fen of positions(game.history({ verbose: true }))){
        if(evals[fen]) kept[fen] = evals[fen];
    }
    try{
        localStorage.setItem("game", JSON.stringify({ pgn: game.pgn(), color, level, showEval: $("show-eval").checked, evals: kept }));
    }catch{
        // Storage is full or blocked: the game still works, it just won't survive a reload.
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
        evals = saved.evals ?? {};
        $("show-eval").checked = saved.showEval;
    }catch{
        // Unreadable save: start a new game.
    }
}

// Call after every change to the game.
function changed(){
    view = selected = hint = null;
    $("message").textContent = "";
    save();
    render();
    botMove();
    evaluateAll();
}

function start(newGame){
    if(game.history().length && !game.isGameOver() && !confirm("Şu anki oyun silinsin mi?")) return false;
    game = newGame;
    color = $("color").value;
    level = Number($("level").value);
    changed();
    return true;
}

async function botMove(){
    if(game.turn() === color || game.isGameOver()) return;
    const fen = game.fen();
    const { best } = await engine.play(fen, LEVELS[level]);
    // Taken back or replaced while the bot was thinking.
    if(game.fen() !== fen || game.turn() === color) return;
    const legal = game.moves();
    game.move(Math.random() < LEVELS[level].random ? legal[Math.floor(Math.random() * legal.length)] : best);
    changed();
}

async function evaluate(fen){
    return evals[fen] ??= await engine.analyse(fen);
}

// Fills in missing evaluations, the position on screen first, then newest to oldest.
async function evaluateAll(){
    if(evaluating) return;
    evaluating = true;
    while($("show-eval").checked){
        const fens = positions(game.history({ verbose: true }));
        const shown = fens[view ?? fens.length - 1];
        if(game.isGameOver()) fens.pop();
        const fen = [shown, ...fens.toReversed()].find(fen => fens.includes(fen) && !evals[fen]);
        if(!fen) break;
        await evaluate(fen);
        save();
        renderPanel();
    }
    evaluating = false;
}

async function showHint(){
    const fen = game.fen();
    const { best } = await evaluate(fen);
    if(game.fen() !== fen || !canMove()) return;
    hint = { best, step: hint ? 2 : 1 };
    selected = null;
    render();
}

function takeBack(){
    for(let i = undoCount(game.history().length, game.turn(), color); i > 0; i--) game.undo();
    changed();
}

function look(ply){
    const last = game.history().length;
    view = ply >= last ? null : Math.max(0, ply);
    selected = hint = null;
    render();
    evaluateAll();
}

// --- moving ---

async function tryMove(from, to){
    selected = null;
    const move = game.moves({ verbose: true, square: from }).find(move => move.to === to);
    if(!move) return render();
    const promotion = move.promotion && await choosePromotion();
    if(move.promotion && !promotion) return render();
    game.move({ from, to, promotion });
    changed();
}

function choosePromotion(){
    const dialog = $("promotion");
    dialog.querySelector("form").replaceChildren(...["q", "r", "b", "n"].map(type => {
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

function endDrag(){
    drag.img.classList.remove("dragged");
    drag.img.style.transform = "";
    drag = null;
}

$("board").addEventListener("click", event => {
    const square = event.target.closest("button")?.dataset.square;
    if(square) tap(square);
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
});
document.addEventListener("pointerup", event => {
    if(!drag) return;
    const { square, moved } = drag;
    endDrag();
    if(!moved) return; // a tap, the click event handles it
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("#board button")?.dataset.square;
    // Dropped where it started: the click event clears the selection.
    if(target !== square) tryMove(square, target);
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

function renderBoard(){
    const moves = game.history({ verbose: true });
    const ply = view ?? moves.length;
    const shown = new Chess(positions(moves)[ply]);
    const last = moves[ply - 1];
    const targets = selected ? game.moves({ verbose: true, square: selected }).map(move => move.to) : [];
    const hinted = hint ? [hint.best.slice(0, 2), hint.best.slice(2, 4)].slice(0, hint.step) : [];

    // The buttons stay and only their contents change, so a render can't break a drag or lose focus.
    [...$("board").children].forEach((button, i) => {
        const index = color === "w" ? i : 63 - i;
        const file = index % 8;
        const rank = 8 - Math.floor(index / 8);
        const square = "abcdefgh"[file] + rank;
        const piece = shown.get(square);
        const img = button.firstChild;
        button.dataset.square = square;
        button.ariaLabel = piece ? `${square} ${COLORS[piece.color]} ${PIECES[piece.type]}` : square;
        img.hidden = !piece;
        if(piece && img.getAttribute("src") !== pieceUrl(piece)) img.src = pieceUrl(piece);
        const classes = {
            dark: (file + rank) % 2 === 1,
            last: square === last?.from || square === last?.to,
            check: piece?.type === "k" && piece.color === shown.turn() && shown.inCheck(),
            selected: square === selected,
            target: targets.includes(square),
            full: !!piece,
            hint: hinted.includes(square),
        };
        for(const [name, on] of Object.entries(classes)) button.classList.toggle(name, on);
    });
}

function statusText(){
    if(view !== null) return "Eski bir konuma bakıyorsun, devam etmek için ▶ ile sona dön.";
    if(game.isCheckmate()) return game.turn() === color ? "Mat, kaybettin." : "Mat, kazandın!";
    if(game.isStalemate()) return "Pat, berabere.";
    if(game.isThreefoldRepetition()) return "Üç kez aynı konum, berabere.";
    if(game.isInsufficientMaterial()) return "Yetersiz taş, berabere.";
    if(game.isDraw()) return "50 hamle kuralı, berabere.";
    if(hint) return hint.step === 1 ? `İpucu: ${hint.best.slice(0, 2)} karesindeki taş` : `İpucu: ${hint.best.slice(0, 2)} → ${hint.best.slice(2, 4)}`;
    return (game.turn() === color ? "Sıra sende" : "Stockfish düşünüyor…") + ` (seviye ${level})`;
}

function renderPanel(){
    const moves = game.history({ verbose: true });
    const fens = positions(moves);
    const ply = view ?? moves.length;
    const showEval = $("show-eval").checked;
    const scoreAt = i => i === moves.length && game.isGameOver() ? finalScore(game) : evals[fens[i]]?.score;

    $("status").textContent = statusText();
    $("undo").disabled = !undoCount(moves.length, game.turn(), color);
    $("hint").disabled = !canMove();
    $("back").disabled = ply === 0;
    $("forward").disabled = view === null;

    const score = scoreAt(ply);
    $("bar").hidden = !showEval;
    $("bar").classList.toggle("flipped", color === "b");
    if(score) $("fill").style.height = winPercent(score) + "%";
    $("score").textContent = showEval ? (score ? scoreText(score) : "…") : "";

    const items = [];
    moves.forEach((move, i) => {
        if(move.color === "w" || i === 0){
            const li = document.createElement("li");
            li.value = Number(move.before.split(" ")[5]);
            if(move.color === "b") li.append("… ");
            items.push(li);
        }
        const button = document.createElement("button");
        button.textContent = move.san.replace(/[KQRBN]/g, letter => FIGURINES[letter]);
        button.dataset.ply = i + 1;
        if(i + 1 === ply) button.ariaCurrent = "true";
        const before = evals[fens[i]];
        const after = scoreAt(i + 1);
        if(showEval && before && after){
            const small = document.createElement("small");
            small.textContent = " " + moveLabel(move, before, after);
            button.append(small);
        }
        items.at(-1).append(button);
    });
    const list = $("moves");
    list.replaceChildren(...items);
    // Scrolls the list only; scrollIntoView would move the whole page on phones.
    const current = list.querySelector("[aria-current]");
    if(current) list.scrollTop += current.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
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
$("back").onclick = () => look((view ?? game.history().length) - 1);
$("forward").onclick = () => look((view ?? game.history().length) + 1);
$("moves").onclick = event => {
    const button = event.target.closest("button");
    if(button) look(Number(button.dataset.ply));
};
document.addEventListener("keydown", event => {
    if(event.target.matches("textarea, select, input") || $("promotion").open) return;
    if(event.key === "ArrowLeft") $("back").click();
    if(event.key === "ArrowRight") $("forward").click();
});
$("show-eval").onchange = () => {
    save();
    renderPanel();
    evaluateAll();
};
$("new").onsubmit = event => {
    event.preventDefault();
    start(new Chess());
};
$("load").onsubmit = event => {
    event.preventDefault();
    let loaded;
    try{
        loaded = parseGame($("text").value);
    }catch{
        $("message").textContent = "Bu geçerli bir PGN ya da FEN değil.";
        return;
    }
    if(start(loaded)) $("text").value = "";
};
$("copy-pgn").onclick = () => copy(game.pgn());
$("copy-fen").onclick = () => {
    const fens = positions(game.history({ verbose: true }));
    copy(fens[view ?? fens.length - 1]);
};

for(let i = 0; i < 64; i++){
    const button = document.createElement("button");
    const img = document.createElement("img");
    img.alt = "";
    button.append(img);
    $("board").append(button);
}
$("level").append(...Object.keys(LEVELS).map(n => new Option(n, n)));
restore();
$("color").value = color;
$("level").value = level;
changed();
