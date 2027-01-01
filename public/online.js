// Connection to an online game. Reconnects by itself until close() is called.

// Identifies this browser to the server, so a reload or a lost connection doesn't cost the seat.
export function playerToken(){
    try{
        const saved = localStorage.getItem("player");
        if(/^[0-9a-f]{32}$/.test(saved)) return saved;
    }catch{
        // Storage is blocked: the seat is only kept until the page closes.
    }
    const token = [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, "0")).join("");
    try{
        localStorage.setItem("player", token);
    }catch{}
    return token;
}

export async function createGame(options){
    const response = await fetch("/api/games", { method: "POST", body: JSON.stringify(options) });
    if(!response.ok) throw new Error(response.status);
    return (await response.json()).id;
}

const PING = 4000;
const PATIENCE = 6000; // a ping without an answer for this long means the connection is dead

export function connect(id, token, onMessage, onConnected){
    let socket = null;
    let asked = 0; // when the ping was sent that isn't answered yet, or the connection was started
    let tries = 0;
    let timer = null;
    let closed = false;

    function open(){
        clearTimeout(timer);
        const current = socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/games/${id}`);
        asked = Date.now();
        current.onopen = () => current.send(JSON.stringify({ type: "join", token }));
        current.onmessage = ({ data }) => {
            if(current !== socket) return;
            asked = 0;
            tries = 0;
            onConnected(true);
            if(data !== "pong") onMessage(JSON.parse(data));
        };
        current.onclose = () => current === socket && lost();
    }

    function lost(delay = Math.min(500 * 2 ** tries++, 8000)){
        socket.onclose = null;
        socket.close();
        socket = null;
        if(closed) return;
        onConnected(false);
        timer = setTimeout(open, delay);
    }

    // A phone that changes network gets no close event, only silence. What counts is an unanswered ping,
    // not the time since the last message: browsers slow the timers of hidden tabs down to one a minute.
    function check(){
        if(!socket) return;
        if(asked){
            if(Date.now() - asked >= PATIENCE) lost();
        }else if(socket.readyState === WebSocket.OPEN){
            asked = Date.now();
            socket.send("ping");
        }
    }
    const pinging = setInterval(check, PING);
    const onVisible = () => {
        if(document.hidden) return;
        if(socket) check();
        else open();
    };
    const onNetwork = () => socket ? lost(0) : open(); // the old connection belongs to the old network
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onNetwork);
    open();

    return {
        send(message){
            if(socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
        },
        close(){
            closed = true;
            clearInterval(pinging);
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("online", onNetwork);
            if(socket) lost();
        },
    };
}
