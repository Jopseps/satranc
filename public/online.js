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

const PING = 8000;

export function connect(id, token, onMessage, onConnected){
    let socket = null;
    let heard = 0; // when the server last sent anything
    let tries = 0;
    let timer = null;
    let closed = false;

    function open(){
        clearTimeout(timer);
        const current = socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/games/${id}`);
        heard = Date.now();
        current.onopen = () => current.send(JSON.stringify({ type: "join", token }));
        current.onmessage = ({ data }) => {
            if(current !== socket) return;
            heard = Date.now();
            tries = 0;
            onConnected(true);
            if(data !== "pong") onMessage(JSON.parse(data));
        };
        current.onclose = () => current === socket && lost();
    }

    function lost(){
        socket.onclose = null;
        socket.close();
        socket = null;
        if(closed) return;
        onConnected(false);
        timer = setTimeout(open, Math.min(500 * 2 ** tries++, 8000));
    }

    // A phone that changes network gets no close event, only silence.
    const pinging = setInterval(() => {
        if(!socket) return;
        if(Date.now() - heard > PING * 2) lost();
        else if(socket.readyState === WebSocket.OPEN) socket.send("ping");
    }, PING);
    const wake = () => {
        if(document.hidden || closed) return;
        if(!socket) open();
        else if(Date.now() - heard > PING * 2) lost();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    open();

    return {
        send(message){
            if(socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
        },
        close(){
            closed = true;
            clearInterval(pinging);
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", wake);
            window.removeEventListener("online", wake);
            if(socket) lost();
        },
    };
}
